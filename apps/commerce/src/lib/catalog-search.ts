// Automated high-precision automotive search engine:
// exact articles, per-token layout recovery, Russian morphology/stemming, compound split/merge,
// keyboard-weighted Damerau-Levenshtein, phonetic + consonant skeletons, BM25-style IDF ranking and live facets.

export type SearchProduct = { id: string; title: string; brand: string; article: string; category: string; price: number | null; search_aliases?: string[]; vehicle_makes?: string[]; vehicle_models?: string[] };
export type MatchKind = 'exact' | 'alias' | 'layout' | 'fuzzy' | 'related';
export type SearchInput = { q?: string; category?: string; brand?: string[]; price?: string[]; sort?: string; limit?: number; offset?: number; vehicle_make?: string; vehicle_model?: string };
export type PriceBucket = { id: string; label: string; min: number | null; max: number | null };
export type AutoIntent = { brand: string | null; category: string | null; article_like: boolean };

export const PRICE_BUCKETS: PriceBucket[] = [
  { id: '0-5000', label: 'до 5 000 ₸', min: 1, max: 5000 },
  { id: '5000-15000', label: '5 000 – 15 000 ₸', min: 5000, max: 15000 },
  { id: '15000-50000', label: '15 000 – 50 000 ₸', min: 15000, max: 50000 },
  { id: '50000+', label: 'более 50 000 ₸', min: 50000, max: null },
  { id: 'on_request', label: 'Цена по запросу', min: null, max: null },
];
const bucketMap = new Map(PRICE_BUCKETS.map(b => [b.id, b]));

/** Test whether a nullable product price falls inside one selected price bucket. */
function matchesPriceBucket(price: number | null, bucketId: string) {
  const bucket = bucketMap.get(bucketId);
  if (!bucket) return false;
  if (bucket.id === 'on_request') return price === null;
  if (price === null) return false;
  if (bucket.min !== null && price < bucket.min) return false;
  if (bucket.max !== null && price > bucket.max) return false;
  return true;
}

const ru = 'йцукенгшщзхъфывапролджэячсмитьбю';
const en = 'qwertyuiop[]asdfghjkl;\'zxcvbnm,.';

// Physical keyboard row/col coordinates for weighted substitution costs (RU ЙЦУКЕН + EN QWERTY).
const KEY_POS = new Map<string, [number, number]>();
for (const rows of [
  ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'],
  ['qwertyuiop[]', 'asdfghjkl;\'', 'zxcvbnm,.'],
]) {
  rows.forEach((row, r) => [...row].forEach((ch, c) => KEY_POS.set(ch, [r, c])));
}
// Cross-layout key homophones on the same physical key (e.g. EN 'a' sits on RU 'ф', EN 'p' on RU 'з').
const SAME_PHYSICAL_KEY = new Map<string, string>();
for (let i = 0; i < ru.length; i++) {
  SAME_PHYSICAL_KEY.set(ru[i], en[i]);
  SAME_PHYSICAL_KEY.set(en[i], ru[i]);
}
const RU_VOWEL_TO_EN_KEY: Record<string, string> = { а: 'ф', ф: 'а', с: 'с', о: 'щ', р: 'з', е: 'у', к: 'л', м: 'ь' };

const families: [RegExp, string[]][] = [
  [/амортиз|стойк/i, ['аморт', 'аморты', 'стойка', 'стойки', 'амортизатор', 'амортизаторы', 'shock', 'absorber', 'подвеска']],
  [/колодк/i, ['колодка', 'колодки', 'накладки', 'brake', 'pads', 'тормозилки']],
  [/диск.*тормоз|тормоз.*диск/i, ['блин', 'блины', 'диски', 'тормозной', 'brake', 'disc', 'disk']],
  [/фильтр.*масл|масл.*фильтр/i, ['маслофильтр', 'масляник', 'масляный', 'фильтр', 'oil', 'filter']],
  [/фильтр.*возд|возд.*фильтр/i, ['воздушник', 'воздухан', 'воздушный', 'фильтр', 'air', 'filter']],
  [/свеч/i, ['свечи', 'свечка', 'свечки', 'зажигание', 'зажигания', 'spark', 'plug', 'двигатель']],
  [/шрус|шарнир.*равн/i, ['граната', 'гранаты', 'шрус', 'cv', 'joint']],
  [/сайлентблок/i, ['сайлент', 'сайленты', 'сайлентблоки', 'silentblock']],
  [/опор.*шаров|шаров.*опор/i, ['шаровая', 'шаровые', 'ball', 'joint']],
  [/насос.*вод|вод.*насос|помп/i, ['помпа', 'помпы', 'water', 'pump']],
  [/стеклоочист|щетк.*очист|дворник/i, ['дворники', 'щетки', 'wiper', 'wipers']],
  [/подшипник.*ступ|ступ.*подшипник/i, ['ступичный', 'ступичник', 'подшипник', 'bearing', 'hub']],
  [/ремень.*грм/i, ['грм', 'ремень', 'timing', 'belt']],
];

const brandAliases: Record<string, string[]> = {
  kyb: ['каяба', 'кайаба', 'kayaba'],
  brembo: ['брембо'],
  bosch: ['бош', 'босх'],
  mannfilter: ['манн', 'ман', 'mann', 'манфильтр'],
  denso: ['денсо', 'дэнсо'],
  ngk: ['нгк', 'энжэкэ'],
  trw: ['трв'],
  ate: ['ате'],
  sachs: ['сакс', 'захс'],
  lemforder: ['лемфердер', 'лемфёрдер'],
  febi: ['феби'],
  mahle: ['мале', 'махле'],
  toyota: ['тойота', 'таета'],
  hyundai: ['хендай', 'хюндай', 'хундай'],
  kia: ['киа'],
};

const RU_ENDINGS = [
  'ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ою', 'ею', 'ов', 'ев', 'ей',
  'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ой', 'ий', 'ый', 'ое', 'ее', 'ые', 'ие', 'ая', 'яя', 'ую', 'юю',
  'ок', 'ек', 'ки', 'ы', 'и', 'а', 'я', 'у', 'ю', 'е', 'о',
];

const STOP_WORDS = new Set(['для', 'на', 'и', 'в', 'по', 'от', 'с', 'к', 'for', 'the', 'of', 'and', 'to']);

/** Normalize identifiers without stemming or rounding article numbers. */
export function normalizeSearch(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]/gu, '');
}

/** Bound query complexity and split ordinary words independently from compact article matching. */
function words(value: string) {
  return (value.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu)?.slice(0, 32).map(normalizeSearch) || [])
    .filter(term => term && !STOP_WORDS.has(term));
}

/** Deterministic lightweight Russian stemmer for plural & grammatical case tolerance (min stem 4 chars). */
export function ruStem(term: string) {
  if (term.length < 5 || !/[а-я]/.test(term) || /\d/.test(term)) return term;
  for (const suffix of RU_ENDINGS) {
    if (term.endsWith(suffix) && term.length - suffix.length >= 4) {
      return term.slice(0, -suffix.length);
    }
  }
  return term;
}

/** Index ordinary Russian names in a deterministic Latin transliteration for users typing from another keyboard. */
function transliterate(value: string) {
  const alphabet = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
  const latin = ['a', 'b', 'v', 'g', 'd', 'e', 'e', 'zh', 'z', 'i', 'y', 'k', 'l', 'm', 'n', 'o', 'p', 'r', 's', 't', 'u', 'f', 'kh', 'ts', 'ch', 'sh', 'shch', '', 'y', '', 'e', 'yu', 'ya'];
  return [...value].map(char => { const at = alphabet.indexOf(char); return at < 0 ? char : latin[at]; }).join('');
}

/** Convert physical keyboard positions in both directions, preserving mixed-language characters. */
export function switchLayout(value: string, direction: 'ru-en' | 'en-ru') {
  const [from, to] = direction === 'ru-en' ? [ru, en] : [en, ru];
  return [...value.toLowerCase()].map(char => { const index = from.indexOf(char); return index < 0 ? char : to[index]; }).join('');
}

/** Fold Russian unstressed vowels, voiced/unvoiced consonant pairs, soft/hard signs and doubled letters. */
export function phoneticKey(value: string) {
  return normalizeSearch(value)
    .replace(/[ьъ]/g, '')
    .replace(/о/g, 'а')
    .replace(/[иыяэ]/g, 'е')
    .replace(/ю/g, 'у')
    .replace(/й/g, 'е')
    .replace(/д/g, 'т')
    .replace(/з/g, 'с')
    .replace(/б/g, 'п')
    .replace(/г/g, 'к')
    .replace(/в/g, 'ф')
    .replace(/ж/g, 'ш')
    .replace(/щ/g, 'ш')
    .replace(/(.)\1+/g, '$1');
}

/** Extract a deduplicated phonetic consonant skeleton for tolerant Russian spelling recovery. */
export function consonantKey(value: string) {
  return phoneticKey(value).replace(/[аеуaeiouy]/g, '').replace(/(.)\1+/g, '$1');
}

/** Produce character trigrams used to limit expensive spelling comparisons to a small candidate set. */
function grams(value: string) {
  return [...new Set(Array.from({ length: Math.max(0, value.length - 2) }, (_, n) => value.slice(n, n + 3)))];
}

/** Produce character bigrams for overlap verification on severe misspellings. */
function bigrams(value: string) {
  return [...new Set(Array.from({ length: Math.max(0, value.length - 1) }, (_, n) => value.slice(n, n + 2)))];
}

/** Count fraction of shared n-grams between two strings (Dice coefficient). */
function dice(a: string[], b: string[]) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const g of a) if (setB.has(g)) shared++;
  return (2 * shared) / (a.length + b.length);
}

/** Calculate substitution cost weighted by keyboard proximity and common RU/EN layout key slips. */
function charSubstitutionCost(a: string, b: string) {
  if (a === b) return 0;
  if (RU_VOWEL_TO_EN_KEY[a] === b) return 0.5;
  const pA = KEY_POS.get(a);
  const pB = KEY_POS.get(b);
  if (pA && pB) {
    const dist = Math.hypot(pA[0] - pB[0], pA[1] - pB[1]);
    if (dist <= 1.5) return 0.55;
  }
  if (SAME_PHYSICAL_KEY.get(a) === b) return 0.5;
  return 1;
}

/** Calculate bounded optimal-string-alignment distance, including adjacent keyboard transpositions. */
export function typoDistance(a: string, b: string, bound = 2) {
  if (Math.abs(a.length - b.length) > bound) return bound + 1;
  const matrix = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = bound + 1;
    for (let j = 1; j <= b.length; j++) {
      matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + 1);
      }
      if (matrix[i][j] < rowMin) rowMin = matrix[i][j];
    }
    if (rowMin > bound) return bound + 1;
  }
  return matrix[a.length][b.length];
}

/** Weighted keyboard-aware Damerau-Levenshtein distance for ranking real-world Russian/Latin typos. */
export function keyboardTypoDistance(a: string, b: string, bound = 3.5) {
  if (Math.abs(a.length - b.length) > Math.ceil(bound) + 1) return bound + 1;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array<number>(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    let rowMin = bound + 1;
    for (let j = 1; j <= n; j++) {
      const sub = charSubstitutionCost(a[i - 1], b[j - 1]);
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + sub);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 0.65);
      }
      dp[i][j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > bound) return bound + 1;
  }
  return dp[m][n];
}

/** Detect numeric/article-like tokens that must never match loosely by phonetics. */
function isArticleLike(term: string) {
  const digits = (term.match(/\d/g) || []).length;
  return digits >= 2 || (digits >= 1 && term.length <= 5);
}

/** Keep reusable token postings, IDF weights, stems and spelling indexes separate from per-request ranking state. */
export class CatalogIndex<T extends SearchProduct> {
  private tokens = new Map<string, Map<number, boolean>>();
  private stems = new Map<string, Set<string>>();
  private triples = new Map<string, Set<string>>();
  private phoneticTriples = new Map<string, Set<string>>();
  private phoneticIndex = new Map<string, Set<string>>();
  private consonantIndex = new Map<string, Set<string>>();
  private tokenMeta = new Map<string, { phon: string; cons: string; phonBigrams: string[]; idf: number; canonical: boolean }>();
  private articles = new Map<string, number[]>();
  private prefixes = new Map<string, Set<string>>();
  private brandLookup = new Map<string, string>();
  private categoryHints = new Map<string, string>();
  readonly brands: string[];

  /** Prepare searchable words, stems, phonetic keys, IDF weights and brand/category intents once per catalog version. */
  constructor(readonly products: T[]) {
    this.brands = [...new Set(products.map(p => p.brand).filter(Boolean))].sort();
    for (const brand of this.brands) {
      const norm = normalizeSearch(brand);
      this.brandLookup.set(norm, brand);
      for (const alias of brandAliases[norm] || []) this.brandLookup.set(normalizeSearch(alias), brand);
    }

    products.forEach((product, id) => {
      const article = normalizeSearch(product.article);
      if (article) this.articles.set(article, [...(this.articles.get(article) || []), id]);
      const direct = new Set([...words(product.title), ...words(product.brand), article, normalizeSearch(product.brand)]);
      const aliases = [
        ...(brandAliases[normalizeSearch(product.brand)] || []),
        ...(product.search_aliases || []).slice(0, 20),
        ...families.filter(([pattern]) => pattern.test(product.title)).flatMap(([, values]) => values),
        ...[...direct].map(transliterate),
      ];
      if (product.category === 'brakes') aliases.push('тормоза', 'тормозная');
      for (const w of words(product.title)) {
        if (w.length >= 5 && !this.categoryHints.has(w)) this.categoryHints.set(w, product.category);
      }

      const pairs: [string, boolean][] = [
        ...[...direct].map(t => [t, false] as [string, boolean]),
        ...aliases.flatMap(value => words(value)).map(t => [t, true] as [string, boolean]),
      ];

      for (const [term, alias] of pairs) {
        if (!term || term.length > 40) continue;
        const posting = this.tokens.get(term) || new Map<number, boolean>();
        posting.set(id, posting.get(id) === false ? false : alias);
        this.tokens.set(term, posting);
      }
    });

    const totalDocs = Math.max(1, products.length);
    for (const [term, posting] of this.tokens.entries()) {
      const idf = Math.log(1 + totalDocs / posting.size) + 0.5;
      const canonical = [...posting.values()].some(isAlias => !isAlias);
      for (const gram of grams(term)) {
        const values = this.triples.get(gram) || new Set<string>();
        values.add(term);
        this.triples.set(gram, values);
      }
      for (let n = 2; n <= Math.min(term.length, 12); n++) {
        const prefix = term.slice(0, n);
        const values = this.prefixes.get(prefix) || new Set<string>();
        values.add(term);
        this.prefixes.set(prefix, values);
      }
      if (isArticleLike(term)) continue;

      const stem = ruStem(term);
      if (stem !== term && stem.length >= 4) {
        const stemSet = this.stems.get(stem) || new Set<string>();
        stemSet.add(term);
        this.stems.set(stem, stemSet);
      }

      const phon = phoneticKey(term);
      const cons = consonantKey(term);
      this.tokenMeta.set(term, { phon, cons, phonBigrams: bigrams(phon), idf, canonical });
      if (phon.length >= 3) {
        const set = this.phoneticIndex.get(phon) || new Set<string>();
        set.add(term);
        this.phoneticIndex.set(phon, set);
        for (const gram of grams(phon)) {
          const values = this.phoneticTriples.get(gram) || new Set<string>();
          values.add(term);
          this.phoneticTriples.set(gram, values);
        }
      }
      if (cons.length >= 3) {
        const set = this.consonantIndex.get(cons) || new Set<string>();
        set.add(term);
        this.consonantIndex.set(cons, set);
      }
    }
  }

  /** Automatically split accidentally glued words (e.g. "тормознойдиск", "kyb334838") into known tokens. */
  private splitCompound(term: string): string[] {
    if (term.length < 7 || term.length > 36 || this.tokens.has(term) || this.articles.has(term)) return [term];
    // 1) Letter-digit boundary (e.g. "kyb334838" -> ["kyb", "334838"], "brembo09b34511").
    const boundary = term.match(/^([a-zа-я]{2,15})([0-9][a-z0-9]{3,20})$/i);
    if (boundary && (this.tokens.has(boundary[1]) || this.articles.has(boundary[2]) || this.prefixes.has(boundary[2]))) {
      return [boundary[1], boundary[2]];
    }
    // 2) Two known dictionary words or stems fused without space (e.g. "тормознойдиск", "свечазажигания").
    for (let cut = 3; cut <= term.length - 3; cut++) {
      const left = term.slice(0, cut);
      const right = term.slice(cut);
      const leftKnown = this.tokens.has(left) || this.stems.has(ruStem(left));
      const rightKnown = this.tokens.has(right) || this.stems.has(ruStem(right));
      if (leftKnown && rightKnown) return [left, right];
    }
    return [term];
  }

  /** Find bounded nearby dictionary terms using stems, phonetics, consonant skeletons, weighted keyboard edits and prefix typos. */
  private nearby(term: string) {
    if (term.length < 3 || term.length > 32) return [];
    const articleLike = isArticleLike(term);
    const termStem = ruStem(term);
    const termPhon = phoneticKey(term);
    const termCons = consonantKey(term);
    const termPhonBigrams = bigrams(termPhon);
    const candidates = new Map<string, number>();

    const bump = (word: string, weight: number) => {
      candidates.set(word, (candidates.get(word) || 0) + weight);
    };

    if (!articleLike) {
      if (termStem.length >= 4) {
        for (const word of this.stems.get(termStem) || []) bump(word, 28);
        for (const word of this.prefixes.get(termStem) || []) {
          if (Math.abs(word.length - term.length) <= 4) bump(word, 18);
        }
      }
      for (const word of this.phoneticIndex.get(termPhon) || []) bump(word, 22);
      if (termCons.length >= 3) {
        for (const word of this.consonantIndex.get(termCons) || []) bump(word, 16);
      }
      for (const gram of grams(termPhon)) {
        for (const word of this.phoneticTriples.get(gram) || []) {
          if (Math.abs(word.length - term.length) <= 4 || (term.length >= 5 && word.length > term.length)) bump(word, 3);
        }
      }
    }

    for (const gram of grams(term)) {
      for (const word of this.triples.get(gram) || []) {
        if (Math.abs(word.length - term.length) <= (articleLike ? 1 : 3)) bump(word, 2);
      }
    }

    if (term.length <= 4) {
      for (const word of [...this.tokens.keys()].slice(0, 1000)) {
        if (Math.abs(word.length - term.length) <= 1) bump(word, 1);
      }
    }

    const hits: { word: string; penalty: number; morphological: boolean }[] = [];
    for (const [word] of [...candidates].sort((a, b) => b[1] - a[1]).slice(0, 112)) {
      if (articleLike) {
        const d = typoDistance(term, word, 1);
        if (d <= 1) hits.push({ word, penalty: d, morphological: false });
        continue;
      }
      const meta = this.tokenMeta.get(word);
      if (!meta) continue;

      // 0) Exact Russian inflection / stem match on longer words (e.g. "амортизаторов" -> "амортизатор", "колодок" -> "колодки").
      if (term.length >= 6 && word.length >= 6 && termStem.length >= 5 && ruStem(word) === termStem) {
        hits.push({ word, penalty: 0.2, morphological: true });
        continue;
      }

      const maxLen = Math.max(term.length, word.length);
      const rawBound = term.length >= 9 ? 4 : term.length >= 6 ? 3 : term.length >= 4 ? 2 : 1;
      const rawDist = typoDistance(term, word, rawBound);
      const kbBound = term.length >= 9 ? 3.6 : term.length >= 6 ? 2.6 : 1.6;
      const kbDist = keyboardTypoDistance(term, word, kbBound);
      const phonBound = termPhon.length >= 8 ? 3 : termPhon.length >= 5 ? 2 : 1;
      const phonDist = typoDistance(termPhon, meta.phon, phonBound);
      const consBound = termCons.length >= 6 ? 2 : termCons.length >= 4 ? 1 : 0;
      const consDist = termCons.length >= 3 && meta.cons.length >= 3 ? typoDistance(termCons, meta.cons, consBound) : 99;
      const bigramSim = dice(termPhonBigrams, meta.phonBigrams);

      // 1) Classic or keyboard-adjacent typo (e.g. "амортизатро", "свечя", "амротизатор").
      const classicBound = term.length >= 7 ? 2 : 1;
      if (rawDist <= classicBound || (kbDist <= (term.length >= 7 ? 2.1 : 1.15) && bigramSim >= 0.4)) {
        hits.push({ word, penalty: Math.min(rawDist, kbDist), morphological: false });
        continue;
      }

      // 2) Exact or near-exact Russian phonetic match (e.g. "калотки", "тармазной", "масленный", "филтр").
      if (phonDist === 0 || (phonDist <= 1 && rawDist <= 3 && bigramSim >= 0.45)) {
        hits.push({ word, penalty: phonDist + 0.5, morphological: false });
        continue;
      }

      // 3) Transposed/mangled spelling with strong consonant skeleton & phonetic overlap
      //    (e.g. "Арматизатар", "Арматизатр", "Фрматизатор", "Саленблок").
      if (
        termCons.length >= 4 &&
        consDist <= consBound &&
        phonDist <= phonBound &&
        rawDist <= rawBound &&
        rawDist / maxLen <= 0.42 &&
        bigramSim >= 0.42
      ) {
        hits.push({ word, penalty: Math.min(consDist + 1.4, kbDist + 0.4), morphological: false });
        continue;
      }

      // 4) Typo-tolerant prefix match while user is mid-typing a long word (e.g. "арматиз" -> "амортизатор").
      if (term.length >= 5 && word.length > term.length + 1) {
        const prefixSlice = word.slice(0, term.length);
        const prefixPhon = phoneticKey(prefixSlice);
        const prefixCons = consonantKey(prefixSlice);
        const pRaw = typoDistance(term, prefixSlice, 3);
        const pPhon = typoDistance(termPhon, prefixPhon, 2);
        const pCons = termCons.length >= 4 && prefixCons.length >= 4 ? typoDistance(termCons, prefixCons, 1) : 99;
        const pSim = dice(termPhonBigrams, bigrams(prefixPhon));
        if ((pPhon <= 1 && pRaw <= 2) || (pCons <= 1 && pPhon <= 2 && pRaw <= 3 && pSim >= 0.45)) {
          hits.push({ word, penalty: pPhon + 2, morphological: false });
        }
      }
    }

    return hits
      .sort((a, b) => a.penalty - b.penalty || Number(!!this.tokenMeta.get(b.word)?.canonical) - Number(!!this.tokenMeta.get(a.word)?.canonical))
      .slice(0, 32);
  }

  /** Score one individual query token across exact, prefix, stem, layout and typo candidates. */
  private matchToken(rawTerm: string) {
    const matched = new Map<number, { score: number; fuzzy: boolean; alias: boolean; layout: boolean; matchedWord?: string }>();
    const layoutVariants: { term: string; isLayout: boolean }[] = [{ term: rawTerm, isLayout: false }];
    const ruToEn = normalizeSearch(switchLayout(rawTerm, 'ru-en'));
    const enToRu = normalizeSearch(switchLayout(rawTerm, 'en-ru'));
    if (ruToEn && ruToEn !== rawTerm) layoutVariants.push({ term: ruToEn, isLayout: true });
    if (enToRu && enToRu !== rawTerm && enToRu !== ruToEn) layoutVariants.push({ term: enToRu, isLayout: true });

    for (const variant of layoutVariants) {
      const term = variant.term;
      const options: { word: string; score: number; fuzzy: boolean; layout: boolean }[] = [
        { word: term, score: variant.isLayout ? 114 : 120, fuzzy: false, layout: variant.isLayout },
        ...[...(this.prefixes.get(term) || [])].slice(0, 128).map(word => ({
          word,
          score: variant.isLayout ? 85 : 92,
          fuzzy: false,
          layout: variant.isLayout,
        })),
      ];
      if (!this.tokens.has(term) && !variant.isLayout) {
        options.push(
          ...this.nearby(term).map(hit => ({
            word: hit.word,
            score: hit.morphological ? 105 : Math.max(25, 74 - hit.penalty * 10),
            fuzzy: !hit.morphological,
            layout: false,
          })),
        );
      }
      for (const option of options) {
        const posting = this.tokens.get(option.word);
        if (!posting) continue;
        const idfBoost = (this.tokenMeta.get(option.word)?.idf || 1) * 14;
        for (const [id, alias] of posting) {
          const score = option.score + idfBoost - (alias ? 10 : 0);
          if (score > (matched.get(id)?.score || 0)) {
            matched.set(id, {
              score,
              fuzzy: option.fuzzy,
              alias,
              layout: option.layout,
              matchedWord: option.fuzzy || option.layout ? option.word : undefined,
            });
          }
        }
      }
      for (const id of this.articles.get(term) || []) {
        matched.set(id, { score: 10000, fuzzy: false, alias: false, layout: variant.isLayout });
      }
    }
    return matched;
  }

  /** Detect high-level intent (brand, category or article lookup) automatically from query tokens. */
  private detectIntent(queryTerms: string[], normalized: string): AutoIntent {
    let brand: string | null = null;
    let category: string | null = null;
    for (const t of queryTerms) {
      if (!brand) {
        brand = this.brandLookup.get(t) || this.brandLookup.get(normalizeSearch(switchLayout(t, 'ru-en'))) || null;
      }
      if (!category) {
        category = this.categoryHints.get(t) || null;
      }
    }
    const article_like = Boolean(normalized && (this.articles.has(normalized) || (isArticleLike(normalized) && normalized.length >= 4)));
    return { brand, category, article_like };
  }

  /** Rank exact identities first, then morphology/synonyms/layouts/typos, with automatic intent & query suggestions. */
  search(input: SearchInput = {}) {
    const query = (input.q || '').trim().slice(0, 120);
    const normalized = normalizeSearch(query);
    const rawTerms = words(query).slice(0, 8);
    // Expand glued compounds (e.g. "тормознойдиск" -> ["тормозной", "диск"], "kyb334838" -> ["kyb", "334838"]).
    const expandedTerms = rawTerms.flatMap(term => this.splitCompound(term)).slice(0, 10);
    // Also test adjacent merged pairs (e.g. "манн фильтр" -> "маннфильтр").
    const mergedTerms: string[] = [];
    for (let i = 0; i < expandedTerms.length - 1; i++) {
      const glued = expandedTerms[i] + expandedTerms[i + 1];
      if (this.tokens.has(glued) || this.articles.has(glued)) mergedTerms.push(glued);
    }

    const scores = new Map<number, { score: number; kind: MatchKind; interpreted: string; correctedWords: string[] }>();

    if (query && expandedTerms.length) {
      const hits = new Map<number, { total: number; count: number; fuzzy: boolean; alias: boolean; layout: boolean; words: string[] }>();
      expandedTerms.forEach((term, idx) => {
        const matched = this.matchToken(term);
        for (const [id, match] of matched) {
          const hit = hits.get(id) || { total: 0, count: 0, fuzzy: false, alias: false, layout: false, words: [...expandedTerms] };
          hit.total += match.score;
          hit.count++;
          hit.fuzzy ||= match.fuzzy;
          hit.alias ||= match.alias;
          hit.layout ||= match.layout;
          if (match.matchedWord) hit.words[idx] = match.matchedWord;
          hits.set(id, hit);
        }
      });

      for (const glued of mergedTerms) {
        for (const [id, alias] of this.tokens.get(glued) || []) {
          const existing = hits.get(id);
          const bonus = 160 - (alias ? 10 : 0);
          if (!existing || existing.total < bonus) {
            hits.set(id, { total: (existing?.total || 0) + bonus, count: expandedTerms.length, fuzzy: false, alias, layout: false, words: [glued] });
          }
        }
      }

      for (const id of this.articles.get(normalized) || []) {
        hits.set(id, { total: 10000, count: expandedTerms.length, fuzzy: false, alias: false, layout: false, words: [query] });
      }
      const layoutArticleEn = normalizeSearch(switchLayout(query, 'ru-en'));
      if (layoutArticleEn !== normalized) {
        for (const id of this.articles.get(layoutArticleEn) || []) {
          hits.set(id, { total: 9995, count: expandedTerms.length, fuzzy: false, alias: false, layout: true, words: [layoutArticleEn] });
        }
      }

      for (const [id, hit] of hits) {
        if (hit.count < Math.ceil(expandedTerms.length / 2)) continue;
        const complete = hit.count === expandedTerms.length;
        const score = hit.total + (complete ? 1000 : 0) - (hit.layout ? 5 : 0);
        const kind: MatchKind = !complete ? 'related' : hit.fuzzy ? 'fuzzy' : hit.layout ? 'layout' : hit.alias ? 'alias' : 'exact';
        const interpreted = hit.layout ? hit.words.join(' ') : query;
        if (score > (scores.get(id)?.score || 0)) {
          scores.set(id, { score, kind, interpreted, correctedWords: hit.words });
        }
      }
    }

    const candidates = query ? [...scores.keys()] : [...this.products.keys()];
    const allMatched = candidates.map(id => ({ product: this.products[id], match: scores.get(id) }));
    const activePrices = (input.price || []).filter(id => bucketMap.has(id));
    // Vehicle filters compare normalized names only; they narrow results and never claim verified fitment.
    const makeNeedle = normalizeSearch(input.vehicle_make || '');
    const modelNeedle = normalizeSearch(input.vehicle_model || '');
    const byVehicle = (row: { product: T }) => {
      if (!makeNeedle && !modelNeedle) return true;
      const item = row.product as T & { vehicle_makes?: string[]; vehicle_models?: string[] };
      const makes = (item.vehicle_makes || []).map(normalizeSearch);
      const models = (item.vehicle_models || []).map(normalizeSearch);
      if (makeNeedle && !makes.includes(makeNeedle)) return false;
      if (modelNeedle && !models.includes(modelNeedle)) return false;
      return true;
    };
    const byCategory = (row: { product: T }) => !input.category || row.product.category === input.category;
    const byBrand = (row: { product: T }) => !input.brand?.length || input.brand.includes(row.product.brand);
    const byPrice = (row: { product: T }) => !activePrices.length || activePrices.some(id => matchesPriceBucket(row.product.price, id));

    const categoryCounts = new Map<string, number>();
    for (const row of allMatched) {
      if (byBrand(row) && byPrice(row)) categoryCounts.set(row.product.category, (categoryCounts.get(row.product.category) || 0) + 1);
    }
    const brandCounts = new Map<string, number>();
    for (const row of allMatched) {
      if (byCategory(row) && byPrice(row) && row.product.brand) brandCounts.set(row.product.brand, (brandCounts.get(row.product.brand) || 0) + 1);
    }
    const priceCounts = PRICE_BUCKETS.map(bucket => ({
      id: bucket.id,
      label: bucket.label,
      count: allMatched.filter(row => byCategory(row) && byBrand(row) && matchesPriceBucket(row.product.price, bucket.id)).length,
    }));

    const rows = allMatched.filter(row => byCategory(row) && byBrand(row) && byPrice(row) && byVehicle(row));
    rows.sort((a, b) => {
      const exactArticleA = normalizeSearch(a.product.article) === normalized && !!normalized;
      const exactArticleB = normalizeSearch(b.product.article) === normalized && !!normalized;
      if (exactArticleA !== exactArticleB) return Number(exactArticleB) - Number(exactArticleA);
      if (input.sort === 'price_asc' || input.sort === 'price_desc') {
        if (a.product.price === null || b.product.price === null) return a.product.price === b.product.price ? 0 : a.product.price === null ? 1 : -1;
        return input.sort === 'price_desc' ? b.product.price - a.product.price : a.product.price - b.product.price;
      }
      return query && input.sort !== 'name'
        ? (b.match?.score || 0) - (a.match?.score || 0) || a.product.title.localeCompare(b.product.title, 'ru')
        : a.product.title.localeCompare(b.product.title, 'ru');
    });

    const limit = Math.min(24, Math.max(1, Math.floor(input.limit || 12)));
    const offset = Math.min(Math.max(0, Math.floor(input.offset || 0)), Math.max(0, Math.ceil(rows.length / limit) - 1) * limit);
    const top = rows[0]?.match;
    const correctedJoined = top?.correctedWords?.join(' ') || '';
    const suggested = top?.kind === 'fuzzy' && correctedJoined && normalizeSearch(correctedJoined) !== normalized ? correctedJoined : null;
    const facets = {
      total_in_query: allMatched.filter(row => byBrand(row) && byPrice(row) && byVehicle(row)).length,
      categories: Object.fromEntries(categoryCounts),
      brands: this.brands.map(name => ({ name, count: brandCounts.get(name) || 0 })),
      price_ranges: priceCounts,
    };

    return {
      products: rows.slice(offset, offset + limit).map(({ product, match }) => ({ ...product, match_kind: match?.kind || 'exact' })),
      count: rows.length,
      offset,
      limit,
      brands: this.brands,
      facets,
      query,
      interpretation: top?.kind === 'layout' ? top.interpreted.toUpperCase() : null,
      suggested_query: suggested,
      auto_intent: query ? this.detectIntent(expandedTerms, normalized) : null,
      approximate: !!top && ['fuzzy', 'related'].includes(top.kind),
      demo: this.products.some(p => (p as T & { demo?: boolean }).demo),
    };
  }
}
