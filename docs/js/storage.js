// Device-local storage only. This module has no network operations or memory fallback.
const DATABASE_VERSION = 1;
const STATE_STORE = 'state';
const DRAFT_STORE = 'drafts';

export class StorageError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'StorageError';
    this.code = code;
  }
}

export class RevisionConflictError extends StorageError {
  constructor(expectedRevision, actualRevision) {
    super('REVISION_CONFLICT', 'Данные уже изменены в другой вкладке. Сохранение отменено. Обновите данные перед повторным сохранением.');
    this.name = 'RevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

function nextRevision(current, expectedRevision) {
  const actualRevision = current === null ? 0 : current?.revision;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0
    || !Number.isSafeInteger(actualRevision) || actualRevision < (current === null ? 0 : 1)
    || actualRevision >= Number.MAX_SAFE_INTEGER) {
    throw new StorageError('INVALID_REVISION', 'Некорректная версия локальных данных. Сохранение отменено.');
  }
  if (actualRevision !== expectedRevision) throw new RevisionConflictError(expectedRevision, actualRevision);
  return actualRevision + 1;
}

// These transitions are also used inside the IndexedDB read/write transaction.
export function createSavedRecord(current, { catalog, cards }, expectedRevision) {
  return { revision: nextRevision(current, expectedRevision), catalog, cards };
}

export function createRestoredRecord(current, backup, expectedRevision) {
  const revision = nextRevision(current, expectedRevision);
  if (backup === null) throw new StorageError('NO_BACKUP', 'Предыдущая сохранённая версия пока отсутствует.');
  return { revision, catalog: backup.catalog, cards: backup.cards };
}

function storageFailure(cause) {
  if (cause instanceof StorageError) return cause;
  const message = cause?.name === 'QuotaExceededError'
    ? 'Недостаточно места в локальном хранилище. Изменения не сохранены. Экспортируйте резервную копию.'
    : 'Не удалось прочитать или сохранить локальные данные. Изменения не сохранены.';
  return new StorageError('STORAGE_FAILED', message, cause);
}

export async function openRepository({ name = 'faustova-clinic-v1', indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB || typeof indexedDB.open !== 'function') {
    throw new StorageError('STORAGE_UNAVAILABLE', 'Локальное хранилище IndexedDB недоступно. Работа с данными отключена.');
  }

  const database = await new Promise((resolve, reject) => {
    let request;
    let rejected = false;
    const fail = error => { rejected = true; reject(error); };
    try { request = indexedDB.open(name, DATABASE_VERSION); }
    catch (cause) {
      fail(new StorageError('STORAGE_OPEN_FAILED', 'Браузер запретил открытие локального хранилища.', cause));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE);
      if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE);
    };
    request.onblocked = () => fail(new StorageError('STORAGE_BLOCKED', 'Обновление локального хранилища заблокировано другой вкладкой. Закройте другие вкладки приложения и повторите.'));
    request.onerror = () => fail(new StorageError('STORAGE_OPEN_FAILED', 'Не удалось открыть локальное хранилище браузера.', request.error));
    request.onsuccess = () => {
      if (rejected) request.result.close();
      else resolve(request.result);
    };
  });

  let closed = false;
  const close = () => { closed = true; database.close(); };
  database.onversionchange = close;
  database.onclose = () => { closed = true; };

  // All reads, revision checks, backup rotation and writes run in one native
  // transaction. No await occurs while that transaction is issuing requests.
  const transaction = (storeName, mode, action) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new StorageError('STORAGE_CLOSED', 'Соединение с локальным хранилищем закрыто. Перезагрузите приложение.'));
      return;
    }
    let tx;
    try { tx = database.transaction(storeName, mode); }
    catch (cause) { reject(storageFailure(cause)); return; }
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => { failure ??= tx.error; };
    tx.onabort = () => reject(storageFailure(failure ?? tx.error));
    const abort = cause => {
      failure = cause;
      try { tx.abort(); }
      catch { reject(storageFailure(cause)); }
    };
    const useRequest = (request, handler) => {
      request.onsuccess = () => {
        try { handler(request.result); }
        catch (cause) { abort(cause); }
      };
    };
    try { action(tx.objectStore(storeName), value => { result = value; }, useRequest); }
    catch (cause) { abort(cause); }
  });

  const readState = key => transaction(STATE_STORE, 'readonly', (store, done, read) => {
    read(store.get(key), value => done(value ?? null));
  });

  return {
    load: () => readState('current'),
    backup: () => readState('backup'),
    save: async (snapshot, expectedRevision) => {
      let submitted;
      try { submitted = structuredClone(snapshot); }
      catch (cause) { throw storageFailure(cause); }
      return transaction(STATE_STORE, 'readwrite', (store, done, read) => {
        read(store.get('current'), value => {
          const current = value ?? null;
          const next = createSavedRecord(current, submitted, expectedRevision);
          if (current !== null) store.put(current, 'backup');
          else store.delete('backup');
          store.put(next, 'current');
          done(next);
        });
      });
    },
    restore: expectedRevision => transaction(STATE_STORE, 'readwrite', (store, done, read) => {
      read(store.get('current'), value => {
        const current = value ?? null;
        read(store.get('backup'), previous => {
          const next = createRestoredRecord(current, previous ?? null, expectedRevision);
          if (current !== null) store.put(current, 'backup');
          else store.delete('backup');
          store.put(next, 'current');
          done(next);
        });
      });
    }),
    saveDraft: (key, value) => transaction(DRAFT_STORE, 'readwrite', store => { store.put(value, key); }),
    loadDraft: key => transaction(DRAFT_STORE, 'readonly', (store, done, read) => {
      read(store.get(key), value => done(value ?? null));
    }),
    listDrafts: (prefix = '') => transaction(DRAFT_STORE, 'readonly', (store, done, read) => {
      if (typeof prefix !== 'string') throw new StorageError('INVALID_DRAFT_PREFIX', 'Некорректный префикс черновиков.');
      const entries = [];
      read(store.openCursor(), cursor => {
        if (!cursor) { done(entries); return; }
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          entries.push({ key: cursor.key, value: cursor.value });
        }
        cursor.continue();
      });
    }),
    deleteDraft: key => transaction(DRAFT_STORE, 'readwrite', store => { store.delete(key); }),
    close,
  };
}
