import { createBackup, parseBackup } from './domain.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_COUNT = 7;
const PREFIX = 'daily-backup:';
const META_KEY = 'daily-backup-meta';
const OWN_FILE = /^faustova-daily-\d{4}-\d{2}-\d{2}T00-00-00-000Z\.json$/;
const pendingRuns = new WeakMap();

function identity(at) {
  const bucket = new Date(Math.floor(new Date(at).getTime() / DAY_MS) * DAY_MS).toISOString();
  return { key: `${PREFIX}${bucket}`, filename: `faustova-daily-${bucket.replace(/[:.]/g, '-')}.json` };
}

function validDate(value) {
  const date = new Date(value);
  return typeof value === 'string' && Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function invalidBackup(key, cause) {
  const error = new Error(`Повреждена автоматическая резервная копия (${key}). Она не предложена для восстановления; исходные данные не изменены.`, { cause });
  error.code = 'INVALID_DAILY_BACKUP';
  return error;
}

export async function listDailyBackups(repo) {
  const entries = await repo.listDrafts(PREFIX);
  return entries.map(({ key, value }) => {
    try {
      if (!value || !validDate(value.at) || !['opfs', 'indexeddb'].includes(value.location)
        || value.backup?.format !== 'faustova-backup' || value.backup?.exportedAt !== value.at) throw new Error('Invalid metadata');
      const expected = identity(value.at);
      if (expected.key !== key || expected.filename !== value.filename) throw new Error('Invalid backup identity');
      const parsed = parseBackup(value.backup);
      if (!parsed.catalog || !Array.isArray(parsed.cards)) throw new Error('Incomplete backup');
      return {
        key, at: value.at, filename: value.filename, location: value.location, backup: value.backup,
        ...(typeof value.error === 'string' && value.error ? { error: value.error } : {}),
      };
    } catch (cause) { throw invalidBackup(key, cause); }
  }).sort((left, right) => right.at.localeCompare(left.at));
}

function status(entry, created) {
  return {
    created, at: entry.at, filename: entry.filename, location: entry.location,
    ...(entry.error ? { error: entry.error } : {}),
  };
}

async function writeFile(storage, filename, backup) {
  if (typeof storage?.getDirectory !== 'function') {
    return { error: 'Внутренняя файловая папка OPFS недоступна в этом браузере. Копия сохранена в IndexedDB.' };
  }
  let directory;
  let writable;
  try {
    const root = await storage.getDirectory();
    const app = await root.getDirectoryHandle('Faustova', { create: true });
    directory = await app.getDirectoryHandle('Backups', { create: true });
    const handle = await directory.getFileHandle(filename, { create: true });
    if (typeof handle.createWritable !== 'function') throw new Error('createWritable недоступен');
    writable = await handle.createWritable();
    await writable.write(JSON.stringify(backup, null, 2));
    await writable.close();
    return { directory };
  } catch (cause) {
    if (writable && typeof writable.abort === 'function') {
      try { await writable.abort(); } catch { /* The original file-write failure is reported below. */ }
    }
    return {
      directory,
      error: `Не удалось записать файл во внутреннюю папку приложения. Копия сохранена в IndexedDB. ${cause?.message || cause?.name || 'Ошибка OPFS.'}`,
    };
  }
}

async function pruneOldCopies(repo, directory) {
  const backups = await listDailyBackups(repo);
  const retained = backups.slice(0, KEEP_COUNT);
  const errors = [];
  for (const old of backups.slice(KEEP_COUNT)) {
    try { await repo.deleteDraft(old.key); }
    catch { errors.push('Не удалось удалить старую автоматическую копию из IndexedDB.'); }
  }
  if (directory && retained.length === KEEP_COUNT && typeof directory.entries === 'function') {
    // Enumerate only our folder, and delete only our older generated filenames.
    // This also retries removal of an old file whose earlier deletion failed.
    const oldestRetainedFile = retained.map(entry => entry.filename).sort()[0];
    try {
      for await (const [filename, handle] of directory.entries()) {
        if (handle.kind !== 'file' || !OWN_FILE.test(filename) || filename >= oldestRetainedFile) continue;
        try { await directory.removeEntry(filename); }
        catch (cause) {
          if (cause?.name !== 'NotFoundError') errors.push('Не удалось удалить старый файл резервной копии из внутренней папки.');
        }
      }
    } catch { errors.push('Не удалось проверить старые файлы во внутренней папке резервных копий.'); }
  }
  return [...new Set(errors)].join(' ');
}

async function backupIfDue(repo, now, storage) {
  // The actual backup entries are authoritative if a prior metadata write failed.
  const entries = await listDailyBackups(repo);
  const meta = await repo.loadDraft(META_KEY);
  const latest = entries[0] ?? null;
  const previous = latest && meta?.key === latest.key && meta.at === latest.at
    ? { ...latest, at: meta.at } : latest;
  if (previous && now.getTime() - new Date(previous.at).getTime() < DAY_MS) return status(previous, false);

  // Never reuse a tab's stale application state; read the committed transaction.
  const current = await repo.load();
  if (current === null) return { created: false, at: null, filename: null, location: 'indexeddb' };
  const at = now.toISOString();
  const { key, filename } = identity(at);
  const backup = createBackup(current.catalog, current.cards);
  backup.exportedAt = at;
  parseBackup(backup);

  let entry = { at, filename, location: 'indexeddb', backup };
  // Persist the usable copy before attempting optional filesystem work or pruning.
  // A failure here leaves the metadata and the previous snapshots untouched.
  await repo.saveDraft(key, entry);
  const file = await writeFile(storage, filename, backup);
  entry = { ...entry, location: file.error ? 'indexeddb' : 'opfs', ...(file.error ? { error: file.error } : {}) };
  await repo.saveDraft(key, entry);
  const cleanupError = await pruneOldCopies(repo, file.directory);
  if (cleanupError) {
    entry.error = [entry.error, cleanupError].filter(Boolean).join(' ');
    await repo.saveDraft(key, entry);
  }
  const { backup: _backup, ...metadata } = entry;
  await repo.saveDraft(META_KEY, { key, ...metadata });
  return status(entry, true);
}

/** Local backups run only when the caller schedules this in an open application. */
export async function runDailyBackup(repo, {
  now = new Date(), storage = globalThis.navigator?.storage, locks = globalThis.navigator?.locks,
} = {}) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) {
    const error = new Error('Некорректная дата автоматической резервной копии.');
    error.code = 'INVALID_BACKUP_TIME';
    throw error;
  }
  const previous = pendingRuns.get(repo) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => {
    const operation = () => backupIfDue(repo, date, storage);
    return typeof locks?.request === 'function'
      ? locks.request('faustova-daily-backup', { mode: 'exclusive' }, operation) : operation();
  });
  pendingRuns.set(repo, run);
  try { return await run; }
  finally { if (pendingRuns.get(repo) === run) pendingRuns.delete(repo); }
}
