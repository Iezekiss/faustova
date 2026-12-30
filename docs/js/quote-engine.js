// Text matching and billing rules ported from App/QuoteEngine.swift. Prices stay
// in integer kopecks throughout; dose/volume and payable quantity are distinct.

const aliases = [
  ['белатера беленс', 'belotero balance'], ['белотеро беленс', 'belotero balance'],
  ['белотеро баланс', 'belotero balance'], ['белотеро интенс', 'belotero intense'],
  ['belotero intence', 'belotero intense'], ['белотеро софт', 'belotero soft'],
  ['белотеро вольюм', 'belotero volume'], ['белотеро волюм', 'belotero volume'],
  ['белотеро липс', 'belotero lips'], ['белотеро', 'belotero'],
  ['диспорт', 'dysport'], ['ксеомин', 'xeomin'], ['релатокс', 'relatox'],
  ['новакутан бта', 'novacutan'], ['новокутан бта', 'novacutan'],
  ['новокутан', 'novacutan'], ['новакутан', 'novacutan'], ['миатокс', 'miotox'],
  ['ботулинотерапия', 'bta'], ['ботулинотерапию', 'bta'], ['бта', 'bta'],
  ['профайло', 'profhilo'], ['профило', 'profhilo'], ['плинест', 'plinest'],
  ['джениус', 'genius'], ['джиниус', 'genius'], ['гениус', 'genius'],
  ['би би эл', 'bbl'], ['ббл', 'bbl'], ['фотона', 'fotona'],
  ['дерма ви', 'dermav'], ['дермави', 'dermav'], ['оли́джио', 'oligio'],
  ['олиджио', 'oligio'], ['индиба', 'indiba'], ['алиаксин', 'aliaxin'],
  ['стилаж', 'stylage'], ['вискодерм', 'viscoderm'], ['нития', 'nithya'],
  ['лаз мд', 'lase md'], ['лейз мд', 'lase md'], ['теслаформер', 'teslaformer'],
  ['межбровка', 'межбровье'], ['единичек', 'единиц'], ['единички', 'единицы'],
  ['базоваякомплексная', 'базовая комплексная'],
];
const toxins = ['dysport', 'xeomin', 'relatox', 'novacutan', 'miotox'];
const brands = [...toxins, 'belotero balance', 'belotero intense', 'belotero soft', 'belotero volume', 'belotero lips',
  'profhilo', 'plinest fast', 'plinest', 'genius', 'bbl', 'fotona', 'dermav', 'oligio', 'indiba',
  'aliaxin', 'stylage', 'viscoderm', 'nithya', 'lase md', 'teslaformer', 'ультраформер',
  'skin elly', 'сферогель', 'nctf135ha', 'skinko', 'jalupro', 'skinasil', 'radiesse'];

// JavaScript's \b and \w are ASCII-only even with /u. Swift's ICU patterns
// treat Russian letters as word characters, so expand these two constructs.
const wordCharacter = String.raw`[\p{L}\p{M}\p{N}\p{Pc}\u200C\u200D]`;
const wordBoundary = `(?:(?<!${wordCharacter})(?=${wordCharacter})|(?<=${wordCharacter})(?!${wordCharacter}))`;
function regex(pattern, flags = '') {
  return new RegExp(pattern.replaceAll('\\w', wordCharacter).replaceAll('\\b', wordBoundary), `${flags}u`);
}
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const aliasPatterns = aliases.map(([from, to]) => [regex(`\\b${escapeRegex(from)}\\b`, 'g'), to]);

const numerals = {
  ноль: 0, нуль: 0, один: 1, одна: 1, одну: 1, одной: 1, два: 2, две: 2,
  три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9,
  десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14,
  пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19,
  двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60,
  семьдесят: 70, восемьдесят: 80, девяносто: 90, сто: 100, двести: 200,
  триста: 300, четыреста: 400, пятьсот: 500, шестьсот: 600, семьсот: 700,
  восемьсот: 800, девятьсот: 900, тысяча: 1000, тысячи: 1000, тысяч: 1000,
};
const numeralWord = `(?:${Object.keys(numerals).sort().join('|')})`;
const numberPattern = regex(`\\b${numeralWord}(?:\\s+${numeralWord})*\\b`, 'g');
function numberWords(text) {
  return text.replace(numberPattern, (match) => {
    let total = 0;
    let group = 0;
    for (const word of match.split(/\s+/u)) {
      const value = numerals[word] ?? 0;
      if (value === 1000) {
        total += Math.max(group, 1) * 1000;
        group = 0;
      } else {
        group += value;
      }
    }
    return String(total + group);
  });
}

function normalize(input) {
  let text = input.toLowerCase().replaceAll('ё', 'е')
    .replace(/([а-я])([a-z])/gu, '$1 $2').replace(/([a-z])([а-я])/gu, '$1 $2');
  for (const [pattern, replacement] of aliasPatterns) text = text.replace(pattern, replacement);
  return numberWords(text).replace(/\s+/gu, ' ').trim();
}

const quantityPattern = String.raw`(\d+(?:[.,]\d+)?)\s*(шприц\w*|ед(?:иниц\w*)?|лини[яийю]+|вспыш\w*|штук\w*|шт|процедур\w*|сеанс\w*|раз(?:а)?|мл|ml)\b`;
const quantities = regex(quantityPattern, 'g');
const hasQuantity = regex(quantityPattern);
const volumes = regex(String.raw`(\d+(?:[.,]\d+)?)\s*(?:мл|ml)\b`, 'g');
const zonePatterns = [
  ['glabella', String.raw`межбров\w*`], ['forehead', String.raw`\b(лоб|лба|лбу)\b`],
  ['eyes', String.raw`\b(глаз\w*|периорбит\w*)`], ['lips', String.raw`\bгуб\w*`],
  ['cheeks', String.raw`\bскул\w*`], ['nose', String.raw`\b(нос|носа|носу)\b`],
  ['chin', String.raw`подбород\w*`], ['neck', String.raw`\b(шея|шеи|шею|шее)\b`],
  ['face', String.raw`\b(лицо|лица|лице)\b`], ['decollete', 'декольте'],
  ['masseter', String.raw`жевательн\w*`], ['platysma', String.raw`платизм\w*`], ['trapezius', String.raw`трапец\w*`],
  ['scalp', String.raw`волосист\w*|кож[аи] голов\w*`], ['knees', String.raw`колен\w*`],
  ['hands', String.raw`кист[ьи]\w*`], ['arms', String.raw`\bрук[иау]\w*`], ['stomach', String.raw`живот\w*`],
  ['thighs', String.raw`бедр\w*`], ['buttocks', String.raw`ягодич\w*`], ['back', String.raw`\bспин[аыуе]\b`],
].map(([key, pattern]) => ({ key, match: regex(pattern), remove: regex(pattern, 'g') }));

const ignored = new Set(['на', 'в', 'и', 'с', 'по', 'за', 'для', 'из', 'до', 'мл', 'ед', 'единиц', 'единицы',
  'шприц', 'шприца', 'шприцев', 'зона', 'зоны', 'область', 'области', 'препарат', 'препаратом',
  'добавить', 'добавь', 'далее', 'делаем', 'нужно', 'назначаю', 'пожалуйста', 'посчитай', 'стоимость', 'одну', 'процедуру']);
function tokens(text) {
  return new Set(text.split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((token) => [...token].length > 2 && !ignored.has(token) && !/^\d+$/u.test(token))
    .map((token) => [...token].slice(0, 7).join('')));
}
function semanticTokens(input) {
  let text = input.replace(quantities, ' ');
  for (const zone of zonePatterns) text = text.replace(zone.remove, ' ');
  return tokens(text);
}
const zones = (text) => new Set(zonePatterns.filter((zone) => zone.match.test(text)).map((zone) => zone.key));
const sameSet = (left, right) => left.size === right.size && [...left].every((item) => right.has(item));
const difference = (left, right) => new Set([...left].filter((item) => !right.has(item)));
function brandsIn(text) {
  const found = brands.filter((brand) => text.includes(brand));
  return found.filter((short) => !found.some((long) => long !== short && long.includes(short)));
}
const reviewPattern = regex(String.raw`\b(не|нет|без|отмена|отменить|отмени|замени\w*|вместо|или|возможно|потом|обсудим|минус)\b|[-−]\s*\d`);
const needsReview = (text) => reviewPattern.test(text);
const anchorNames = ['bta', 'belotero', ...brands].sort((a, b) => b.length - a.length);
const anchorPattern = `\\b(?:${anchorNames.map(escapeRegex).join('|')})\\b`;
const anchors = regex(anchorPattern, 'g');
const firstAnchor = regex(anchorPattern);
const trimPunctuation = (text) => text.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
const trimClause = (text) => text.replace(/[,\s]+(?:и\s*)?$/u, '').trim();

function splitPrescriptions(sentence) {
  const text = normalize(sentence);
  if (needsReview(text)) return [sentence];
  const boundaries = [0];
  let previous;
  for (const match of text.matchAll(anchors)) {
    if (previous) {
      const between = text.slice(previous.index + previous[0].length, match.index);
      const sameToxin = (previous[0] === 'bta' && toxins.includes(match[0])) ||
        (toxins.includes(previous[0]) && match[0] === 'bta');
      if (!(sameToxin && trimPunctuation(between) === '')) boundaries.push(match.index);
    }
    previous = match;
  }
  boundaries.push(text.length);
  return boundaries.slice(0, -1).map((start, index) => trimClause(text.slice(start, boundaries[index + 1]))).filter(Boolean);
}

function splitConjunctions(sentence) {
  const text = normalize(sentence);
  if (needsReview(text)) return [sentence];
  const result = [];
  for (const part of text.split(' и ')) {
    const previous = result.at(-1);
    if (previous === undefined) {
      result.push(part);
      continue;
    }
    const canBePrescription = brandsIn(previous).length > 0 || zones(previous).size > 0 ||
      /массаж|консультац|пилинг|чистк|плазмолифтинг/u.test(previous);
    if (canBePrescription && semanticTokens(part).size > 0) result.push(part);
    else result[result.length - 1] = `${previous} и ${part}`;
  }
  return result;
}

function compatibleQuantity(text, brand) {
  const matches = [...text.matchAll(quantities)];
  if (matches.length > 1) return false;
  if (!matches.length) return true;
  const unit = matches[0][2];
  return (toxins.includes(brand) && unit.startsWith('ед')) ||
    (brand.startsWith('belotero') && unit.startsWith('шприц')) || unit === 'мл' || unit === 'ml';
}
function canAppendDetail(detail, previous) {
  const previousBrands = brandsIn(previous);
  if (needsReview(previous) || needsReview(detail) || previousBrands.length !== 1 ||
      brandsIn(detail).length > 0 || semanticTokens(detail).size > 0) return false;
  const brand = previousBrands[0];
  if (difference(semanticTokens(previous), tokens(`${brand} bta`)).size > 0 ||
      !compatibleQuantity(previous, brand) || !compatibleQuantity(detail, brand)) return false;
  const previousZones = zones(previous);
  const newZones = zones(detail);
  const previousQuantity = hasQuantity.test(previous);
  const newQuantity = hasQuantity.test(detail);
  return (newZones.size > 0 || newQuantity) &&
    (previousZones.size === 0 || newZones.size === 0) && !(previousQuantity && newQuantity);
}
function joinPausedFragments(fragments) {
  const result = [];
  for (const raw of fragments) {
    let fragment = normalize(raw);
    if (!fragment) continue;
    const previous = result.at(-1);
    if (previous !== undefined) {
      const firstBrand = firstAnchor.exec(fragment);
      const detailEnd = firstBrand?.index ?? fragment.length;
      const detail = trimPunctuation(fragment.slice(0, detailEnd));
      if (canAppendDetail(detail, previous)) {
        result[result.length - 1] = `${previous} ${detail}`;
        fragment = fragment.slice(detailEnd).trim();
      }
    }
    if (fragment) result.push(fragment);
  }
  return result;
}

const abbreviationPattern = regex(String.raw`\b(ед|мл|шт)\.`, 'gi');
const dosePattern = regex(String.raw`\d+\s*(?:ед(?:иниц\w*)?)\b`, 'g');
const volumeValues = (text) => new Set([...text.matchAll(volumes)].map((match) => Number(match[1].replace(',', '.'))));
function moscowDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export class QuoteEngine {
  #today;
  #index;
  #titles;

  constructor(catalog, today = null) {
    this.catalog = catalog;
    this.#today = today ?? moscowDate();
    this.#index = new Map(catalog.map((service) => [service.id,
      normalize(`${service.title} ${service.product} ${service.category} ${(service.synonyms ?? []).join(' ')}`)]));
    this.#titles = new Map(catalog.map((service) => [service.id, normalize(service.title)]));
  }

  isAvailable(service) {
    const archived = service.archived ?? (service.issue === 'Архивная позиция');
    return !archived && (service.validTo == null || service.validTo >= this.#today) &&
      (service.validFrom == null || service.validFrom <= this.#today);
  }

  #ranked(text) {
    const normalized = normalize(text);
    const wantedBrands = brandsIn(normalized);
    const wantedZones = zones(normalized);
    const toxin = normalized.includes('bta') || wantedBrands.some((brand) => toxins.includes(brand));
    const wantedTokens = tokens(normalized);
    if (!wantedTokens.size) return [];
    const ranked = [];
    for (const service of this.catalog) {
      if (!this.isAvailable(service)) continue;
      const haystack = this.#index.get(service.id) ?? '';
      const title = this.#titles.get(service.id) ?? '';
      if (toxin && !title.includes('bta')) continue;
      if (!wantedBrands.every((brand) => haystack.includes(brand))) continue;
      const serviceZones = zones(title);
      if (wantedZones.size && serviceZones.size && !sameSet(serviceZones, wantedZones)) continue;
      const haystackTokens = tokens(haystack);
      const matched = [...wantedTokens].filter((token) => haystackTokens.has(token)).length;
      if (!matched) continue;
      let score = matched * 5 + wantedBrands.length * 30;
      if (wantedZones.size && sameSet(wantedZones, serviceZones)) score += 45;
      if (!wantedZones.size && serviceZones.size) score -= 4;
      if (title.includes(normalized) || normalized.includes(title)) score += 50;
      if ((service.synonyms ?? []).some((synonym) => normalize(synonym) === normalized)) score += 50;
      if (service.issue != null) score -= 10;
      for (const qualifier of ['бланширован', 'инт', 'в сочетании', 'fast', 'forever', 'hero', 'курсов', 'коррекция']) {
        if (title.includes(qualifier) && !normalized.includes(qualifier)) score -= 12;
        if (normalized.includes(qualifier) && !title.includes(qualifier)) score -= 24;
      }
      ranked.push({ service, score });
    }
    return ranked.sort((left, right) => right.score - left.score || left.service.sourceRow - right.service.sourceRow);
  }

  search(text) {
    if (!text.trim()) return this.catalog.filter((service) => this.isAvailable(service) && (service.priceKopecks ?? 0) > 0);
    return this.#ranked(text).map(({ service }) => service);
  }

  #match(phrase, context) {
    const normalized = normalize(`${context} ${phrase}`);
    const line = { id: globalThis.crypto.randomUUID(), phrase, candidates: [], selected: null, count: 1, note: '', needsQuantity: false };
    const ranked = this.#ranked(normalized);
    line.candidates = ranked.slice(0, 8).map(({ service }) => service);
    if (needsReview(normalized)) {
      line.note = 'В речи есть отмена, замена или вариант. Выберите услугу вручную либо удалите эту строку.';
      return line;
    }
    if (!semanticTokens(normalized).size && zones(normalized).size) {
      line.note = 'Указана зона, но не названа процедура или препарат. Уточните назначение.';
      return line;
    }
    const best = ranked[0];
    if (!best) {
      line.note = 'Совпадение в действующем прайсе не найдено. Уточните текст или выберите услугу.';
      return line;
    }
    const wantedBrands = brandsIn(normalized);
    const wantedZones = zones(normalized);
    const isToxin = normalized.includes('bta') || wantedBrands.some((brand) => toxins.includes(brand)) ||
      (this.#titles.get(best.service.id) ?? '').includes('bta');
    if (isToxin && !wantedBrands.some((brand) => toxins.includes(brand))) {
      line.note = 'Уточните препарат: в прайсе для этой зоны указаны разные препараты.';
      return line;
    }
    const margin = best.score - (ranked[1]?.score ?? 0);
    const exactTitle = normalize(best.service.title) === normalized.trim();
    const clear = best.score >= 35 && margin >= 12;
    if (!(clear || exactTitle) || (!wantedZones.size && wantedBrands.some((brand) => brand.startsWith('belotero')))) {
      line.note = 'Подходят несколько услуг. Выберите нужную позицию из прайса.';
      return line;
    }
    if (wantedZones.size && !sameSet(zones(normalize(best.service.title)), wantedZones)) {
      line.note = 'Зона не указана в названии найденной услуги. Подтвердите подходящий тариф.';
      return line;
    }
    if (best.service.issue != null) {
      line.note = best.service.issue;
      return line;
    }
    if (difference(semanticTokens(normalized), tokens(this.#index.get(best.service.id) ?? '')).size) {
      line.note = 'Часть назначения не сопоставлена с этой услугой. Разделите назначения или уточните текст перед выбором.';
      return line;
    }
    line.selected = best.service;
    line.note = isToxin
      ? 'Цена за услугу. Продиктованные единицы препарата сохранены в тексте и не умножают тариф.'
      : 'Цена из прайса за 1 услугу.';
    let hasBillingQuantity = false;
    for (const match of normalized.matchAll(quantities)) {
      const raw = match[1].replace(',', '.');
      const numeric = Number(raw);
      const unit = match[2];
      if (!(numeric > 0)) {
        line.needsQuantity = true;
        line.note = 'Продиктовано нулевое количество. Уточните назначение или удалите строку.';
        continue;
      }
      if (isToxin && unit.startsWith('ед')) continue;
      if (unit === 'мл' || unit === 'ml') continue;
      if (numeric >= 10_000 || !Number.isInteger(numeric)) {
        line.needsQuantity = true;
        line.note = `Уточните количество оплачиваемых услуг: продиктовано ${raw}.`;
        continue;
      }
      if (unit.startsWith('шприц') && numeric > 1) {
        line.needsQuantity = true;
        line.note = `Продиктовано ${numeric} шприца. Цена указана за услугу: подтвердите, сколько услуг включить в расчёт.`;
      } else if ((unit.startsWith('лини') && best.service.billingUnit === 'line') ||
          (unit.startsWith('вспыш') && best.service.billingUnit === 'flash') ||
          (unit.startsWith('шт') && best.service.billingUnit === 'piece') ||
          unit.startsWith('процедур') || unit.startsWith('сеанс') || unit.startsWith('раз')) {
        hasBillingQuantity = true;
        line.count = numeric;
      }
    }
    const requestedVolumes = volumeValues(normalized);
    const tariffVolumes = volumeValues(normalize(`${best.service.title} ${best.service.product}`));
    if (requestedVolumes.size && (requestedVolumes.has(0) || !sameSet(requestedVolumes, tariffVolumes))) {
      line.needsQuantity = true;
      line.note = 'Объём из диктовки не совпадает с указанным в прайсе либо в прайсе он не указан. Подтвердите количество оплачиваемых услуг.';
    }
    if (best.service.billingUnit !== 'service' && !hasBillingQuantity) {
      line.needsQuantity = true;
      line.note = 'Укажите количество для поштучного тарифа.';
    }
    return line;
  }

  analyze(text) {
    if (!text.trim()) return { lines: [] };
    const source = text.replace(abbreviationPattern, '$1').replace(/[;\n]+/gu, '\n')
      .replace(/\s+(?:далее|затем|плюс)\s+/giu, '\n');
    const sentences = source.split('\n')
      .flatMap((paragraph) => joinPausedFragments(paragraph.replace(/(?<!\d)\.|\.(?!\d)/gu, '\n').split('\n')))
      .flatMap(splitConjunctions).flatMap(splitPrescriptions);
    const lines = [];
    for (const sentence of sentences) {
      if (!sentence.trim()) continue;
      const normalized = normalize(sentence);
      const toxinBrands = brandsIn(normalized).filter((brand) => toxins.includes(brand));
      const toxin = normalized.includes('bta') || toxinBrands.length > 0;
      const doses = [...normalized.matchAll(dosePattern)];
      let clauses = [sentence];
      if (toxin && doses.length > 1 && !needsReview(normalized)) {
        const starts = [0, ...doses.slice(1).map((dose) => dose.index), normalized.length];
        clauses = starts.slice(0, -1).map((start, index) => trimClause(normalized.slice(start, starts[index + 1])));
      }
      let context = '';
      for (const clause of clauses) {
        const ownBrands = brandsIn(normalize(clause)).filter((brand) => toxins.includes(brand));
        if (ownBrands.length) context = `bta ${ownBrands.join(' ')}`;
        lines.push(this.#match(clause, context));
      }
    }
    return { lines };
  }
}

export function amount(line) {
  const price = line.selected?.priceKopecks;
  if (line.needsQuantity || !Number.isSafeInteger(line.count) || line.count <= 0 ||
      !Number.isSafeInteger(price) || price <= 0) return null;
  const result = price * line.count;
  return Number.isSafeInteger(result) ? result : null;
}

export function summarize(lines) {
  let exactSubtotal = 0n;
  let unresolved = 0;
  for (const line of lines) {
    const value = amount(line);
    if (value === null) unresolved += 1;
    else exactSubtotal += BigInt(value);
  }
  const subtotal = exactSubtotal <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(exactSubtotal) : null;
  return { subtotal, unresolved, total: lines.length > 0 && unresolved === 0 ? subtotal : null };
}

export function chooseService(line, service) {
  const needsQuantity = line.needsQuantity || line.selected == null || service.billingUnit !== 'service';
  const label = { line: 'линий', flash: 'вспышек', piece: 'шт.' }[service.billingUnit] ?? 'услуг';
  return {
    ...line, selected: service, needsQuantity,
    note: needsQuantity ? `Укажите и подтвердите количество: ${label}.` : 'Выбрано врачом. Проверьте количество услуг.',
  };
}

export function refreshQuote(lines, engine) {
  const current = new Map(engine.catalog.map((service) => [service.id, service]));
  return lines.map((original) => {
    const line = { ...original, candidates: original.candidates.map((candidate) => current.get(candidate.id))
      .filter((candidate) => candidate && engine.isAvailable(candidate)) };
    const selected = original.selected;
    if (!selected) return line;
    const replacement = current.get(selected.id);
    if (!replacement || !engine.isAvailable(replacement)) {
      line.selected = null;
      line.note = 'Услуга удалена, находится в архиве или тариф недействителен. Выберите актуальную позицию.';
    } else if (replacement.issue != null && replacement.issue !== selected.issue) {
      line.selected = null;
      line.candidates = [replacement, ...line.candidates.filter((candidate) => candidate.id !== replacement.id)];
      line.note = `Данные услуги изменились: ${replacement.issue}. Проверьте и выберите услугу заново.`;
    } else {
      line.selected = replacement;
      if (replacement.billingUnit !== selected.billingUnit) line.needsQuantity = true;
      line.note = 'Прайс обновлён. Проверьте стоимость и количество.';
    }
    return line;
  });
}
