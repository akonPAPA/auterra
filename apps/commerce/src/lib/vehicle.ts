// ISO 3779 / ISO 3780 VIN & Japanese FRAME structural intelligence engine.
// Decodes standards-based region, WMI manufacturer hints, JDM chassis families, check digit and model-year cycles
// locally without external transmission; factory equipment & parts fitment always stay explicitly `unverified`.
import { z } from 'zod';

const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
const VIN_VALUES: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

// Safe Cyrillic-to-Latin visual homoglyphs users accidentally paste from PDFs/WhatsApp (excluding О/I/Q).
const CYRILLIC_HOMOGLYPHS: Record<string, string> = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', Р: 'P', С: 'C', Т: 'T', Х: 'X',
};

// ISO 3780 Region & Country hints by 1st / 2nd WMI characters.
const WMI_PREFIX_COUNTRY: [RegExp, string, string][] = [
  [/^J/, 'Азия', 'Япония'],
  [/^K[L-R]/, 'Азия', 'Южная Корея'],
  [/^L/, 'Азия', 'Китай'],
  [/^M[A-E]/, 'Азия', 'Индия'],
  [/^M[F-K]/, 'Азия', 'Индонезия'],
  [/^M[L-R]/, 'Азия', 'Таиланд'],
  [/^MX/, 'СНГ', 'Казахстан'],
  [/^N[L-R]/, 'Европа / Азия', 'Турция'],
  [/^S[A-M]/, 'Европа', 'Великобритания'],
  [/^S[N-T]/, 'Европа', 'Германия'],
  [/^S[U-Z]/, 'Европа', 'Польша'],
  [/^T[A-H]/, 'Европа', 'Швейцария'],
  [/^T[J-P]/, 'Европа', 'Чехия'],
  [/^T[R-V]/, 'Европа', 'Венгрия'],
  [/^U[5-7]/, 'Европа', 'Словакия'],
  [/^U[U-Z]/, 'Европа', 'Румыния'],
  [/^V[F-R]/, 'Европа', 'Франция'],
  [/^V[S-W]/, 'Европа', 'Испания'],
  [/^W/, 'Европа', 'Германия'],
  [/^X[3-9A-Z]/, 'СНГ', 'Россия / СНГ'],
  [/^XW/, 'СНГ', 'Россия / Казахстан / СНГ'],
  [/^Y[S-W]/, 'Европа', 'Швеция'],
  [/^Y[A-E]/, 'Европа', 'Бельгия'],
  [/^Z[A-R]/, 'Европа', 'Италия'],
  [/^Z[89]/, 'СНГ', 'Россия / СНГ'],
  [/^[145]/, 'Северная Америка', 'США'],
  [/^2/, 'Северная Америка', 'Канада'],
  [/^3/, 'Северная Америка', 'Мексика'],
  [/^6/, 'Океания', 'Австралия'],
  [/^9[A-E3-9]/, 'Южная Америка', 'Бразилия'],
  [/^A[A-H]/, 'Африка', 'ЮАР'],
];

// Curated ISO 3780 WMI manufacturer hint directory for Kazakhstan, CIS, Europe, JDM, Korean, US & Chinese vehicles.
const WMI_MANUFACTURERS: Record<string, string> = {
  // Toyota / Lexus
  JT1: 'Toyota', JT2: 'Toyota', JT3: 'Toyota', JT4: 'Toyota', JT6: 'Lexus', JT7: 'Toyota', JT8: 'Lexus',
  JTB: 'Toyota', JTD: 'Toyota', JTE: 'Toyota', JTF: 'Toyota', JTG: 'Toyota', JTH: 'Lexus', JTJ: 'Lexus',
  JTK: 'Toyota', JTL: 'Toyota', JTM: 'Toyota', JTN: 'Toyota', '2T1': 'Toyota', '2T2': 'Lexus', '4T1': 'Toyota',
  '4T3': 'Toyota', '5TD': 'Toyota', '5TF': 'Toyota', SB1: 'Toyota', NMT: 'Toyota', MR0: 'Toyota', AHT: 'Toyota',
  '6T1': 'Toyota', MHF: 'Toyota', XW7: 'Toyota',
  // Hyundai / Kia / Genesis
  KMH: 'Hyundai', KM8: 'Hyundai', KMF: 'Hyundai', KMT: 'Genesis', TMA: 'Hyundai', NLH: 'Hyundai', Z94: 'Hyundai / Kia',
  MXH: 'Hyundai (KZ)', MX1: 'Hyundai (KZ)', '5NP': 'Hyundai', '5NM': 'Hyundai',
  KNA: 'Kia', KNB: 'Kia', KNC: 'Kia', KND: 'Kia', KNE: 'Kia', U5Y: 'Kia', U6Y: 'Kia', XWE: 'Kia', MXK: 'Kia (KZ)', '5XX': 'Kia',
  // Volkswagen Group (VW / Audi / Skoda / Porsche)
  WVW: 'Volkswagen', WV1: 'Volkswagen Commercial', WV2: 'Volkswagen Commercial', WVG: 'Volkswagen', '3VW': 'Volkswagen',
  '1VW': 'Volkswagen', XW8: 'Volkswagen / Skoda',
  WAU: 'Audi', WUA: 'Audi Sport', TRU: 'Audi', WA1: 'Audi',
  TMB: 'Skoda', WP0: 'Porsche', WP1: 'Porsche',
  // Mercedes-Benz
  WDB: 'Mercedes-Benz', WDD: 'Mercedes-Benz', WDC: 'Mercedes-Benz', WDF: 'Mercedes-Benz', W1K: 'Mercedes-Benz',
  W1N: 'Mercedes-Benz', W1V: 'Mercedes-Benz', '4JG': 'Mercedes-Benz', VSA: 'Mercedes-Benz',
  // BMW / MINI
  WBA: 'BMW', WBS: 'BMW M', WBY: 'BMW i', WBX: 'BMW', WMW: 'MINI', '4US': 'BMW', '5UX': 'BMW', X4X: 'BMW',
  // Nissan / Infiniti
  JN1: 'Nissan', JN3: 'Nissan', JN6: 'Nissan', JN8: 'Nissan', JNK: 'Infiniti', JNR: 'Infiniti',
  SJN: 'Nissan', VSK: 'Nissan', Z8N: 'Nissan', '1N4': 'Nissan', '5N1': 'Nissan', '3N1': 'Nissan',
  // Honda / Acura
  JHM: 'Honda', JHL: 'Honda', JH4: 'Acura', SHH: 'Honda', SHS: 'Honda', '1HG': 'Honda', '2HG': 'Honda', '5J6': 'Honda',
  // Mitsubishi / Subaru / Mazda / Suzuki
  JMB: 'Mitsubishi', JMY: 'Mitsubishi', JA3: 'Mitsubishi', JA4: 'Mitsubishi', MMB: 'Mitsubishi', XMC: 'Mitsubishi', Z8T: 'Mitsubishi / PSA',
  JF1: 'Subaru', JF2: 'Subaru', '4S3': 'Subaru', '4S4': 'Subaru',
  JMZ: 'Mazda', JM1: 'Mazda', JMA: 'Mazda', JM6: 'Mazda', '3MZ': 'Mazda',
  JSA: 'Suzuki', JS2: 'Suzuki', JS3: 'Suzuki', TSM: 'Suzuki',
  // Chevrolet / GM / Daewoo / Ravon
  KL1: 'Chevrolet / Daewoo', KLA: 'Daewoo / Chevrolet', '1G1': 'Chevrolet', '2G1': 'Chevrolet', '3GN': 'Chevrolet',
  XUF: 'Chevrolet', XWB: 'Chevrolet / UzAuto', MX0: 'Chevrolet (KZ)',
  // CIS / Lada / GAZ / UAZ / Renault / Ford / Volvo / JLR / PSA
  XTA: 'LADA (АвтоВАЗ)', X96: 'ГАЗ', XTT: 'УАЗ',
  VF1: 'Renault', X7L: 'Renault', UU1: 'Dacia / Renault',
  WF0: 'Ford', '1FA': 'Ford', '1FM': 'Ford', '1FT': 'Ford', X9F: 'Ford',
  YV1: 'Volvo', YV4: 'Volvo', SAL: 'Land Rover', SAJ: 'Jaguar', VF3: 'Peugeot', VF7: 'Citroen',
  // Chinese OEMs (rapidly growing share in KZ & CIS)
  LVV: 'Chery', LVT: 'Chery / Exeed', LGW: 'Great Wall / Haval', LB3: 'Geely', L6T: 'Geely / Zeekr',
  LS4: 'Changan', LS5: 'Changan', LGX: 'BYD', LFP: 'FAW / Hongqi', LVG: 'GAC', LNB: 'BAIC', LJU: 'Jetour / Soueast',
  '1M8': 'Motor Coach Industries',
};

// Popular Japanese domestic market (JDM) FRAME chassis prefixes -> probable brand & model family.
const JDM_CHASSIS_DIRECTORY: [RegExp, string, string][] = [
  [/^(NZE|ZRE|AE|CE|EE|ZZE)(12|14|16)/, 'Toyota', 'Corolla / Fielder / Axio'],
  [/^(ACV|GSV|ASV|AXVH|SXV|MCV)(2|3|4|5|7)/, 'Toyota', 'Camry'],
  [/^(ACA|ASA|ZSA|MXAA|AXAH)(2|3|4|5)/, 'Toyota', 'RAV4'],
  [/^(GRJ|TRJ|KDJ|GDJ|VZJ|KZJ|RZJ)(9|12|15)/, 'Toyota', 'Land Cruiser Prado'],
  [/^(UZJ|HDJ|FZJ|URJ|VDJ|GRJ)(8|10|20)/, 'Toyota', 'Land Cruiser'],
  [/^(ZRR|AZR|ZWR)(6|7|8|9)/, 'Toyota', 'Noah / Voxy / Esquire'],
  [/^(ANH|GGH|ATH|AGH|AYH)(1|2|3)/, 'Toyota', 'Alphard / Vellfire'],
  [/^(NHW|ZVW|MXWH)(1|2|3|5|6)/, 'Toyota', 'Prius'],
  [/^(KSP|NCP|SCP|NSP|MXPA)(1|9|13)/, 'Toyota', 'Vitz / Yaris / Ractis'],
  [/^(MCU|ACU|GSU|ASU|AGL|GYL)(1|3|6)/, 'Toyota / Lexus', 'Harrier / RX'],
  [/^(GRX|JZX|GX)(9|10|11|12|13)/, 'Toyota', 'Mark II / Mark X / Chaser'],
  [/^(GRS|AWS|UZS|JZS)(15|17|18|20|21)/, 'Toyota', 'Crown'],
  [/^(SG|SH|SJ|SK|SF)[0-9]/, 'Subaru', 'Forester'],
  [/^(BL|BP|BM|BR|BS|BN|BT|BH|BE)[0-9]/, 'Subaru', 'Legacy / Outback'],
  [/^(GD|GG|GH|GE|GP|GJ|GK|GT)[0-9]/, 'Subaru', 'Impreza / XV'],
  [/^(NT|T)(30|31|32)/, 'Nissan', 'X-Trail'],
  [/^(E11|NE11|E12|HE12)/, 'Nissan', 'Note'],
  [/^(C25|NC25|C26|C27|FC26)/, 'Nissan', 'Serena'],
  [/^(J31|J32|L33|PJ31|TNJ32)/, 'Nissan', 'Teana'],
  [/^(Y11|Y12|NY12|VY12)/, 'Nissan', 'Wingroad / AD'],
  [/^(GD[1-4]|GE[6-9]|GK[3-6]|GP[1-6])/, 'Honda', 'Fit / Jazz'],
  [/^(RN[1-9]|RG[1-4]|RK[1-6]|RP[1-5])/, 'Honda', 'Stream / Stepwgn'],
  [/^(RB[1-4]|RC[1-4]|RA[6-9])/, 'Honda', 'Odyssey'],
  [/^(CL[7-9]|CU[1-2]|CW[1-2]|CF[3-7])/, 'Honda', 'Accord'],
  [/^(CW[4-6]W|GF[2-8]W|GG2W)/, 'Mitsubishi', 'Outlander'],
  [/^(CY[3-6]A|CS[2-9]A|CX[3-6]A)/, 'Mitsubishi', 'Lancer / Galant Fortis'],
  [/^(V[6-9][3-8]W|H5[3-8]A)/, 'Mitsubishi', 'Pajero / Pajero Mini'],
  [/^(DE3|DE5|DY3|DY5|DJ3|DJ5)/, 'Mazda', 'Demio / Mazda2'],
  [/^(BK[35E]|BL[35E]|BM[25E])/, 'Mazda', 'Axela / Mazda3'],
  [/^(GG[3E]|GH[5E]|GJ[25E])/, 'Mazda', 'Atenza / Mazda6'],
];

export const VehicleInput = z.object({
  kind: z.enum(['vin', 'frame', 'auto']).default('vin'),
  identifier: z.string().trim().min(5).max(30),
  make: z.string().trim().max(80).default(''),
  model: z.string().trim().max(80).default(''),
  year: z.string().trim().regex(/^$|^(19|20)\d{2}$/).default(''),
  engine: z.string().trim().max(80).default(''),
}).strict();

/** Normalize case, accidental spaces and safe Cyrillic visual homoglyphs while preserving FRAME hyphen. */
export function normalizeVehicle(value: string) {
  return value.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
}

/** Replace accidental Cyrillic lookalike letters (А, В, Е, К, М, Н, Р, С, Т, Х) with Latin equivalents. */
function sanitizeCyrillic(value: string) {
  let replaced = false;
  const out = [...value].map(ch => {
    const mapped = CYRILLIC_HOMOGLYPHS[ch];
    if (mapped) { replaced = true; return mapped; }
    return ch;
  }).join('');
  return { value: out, replaced };
}

/** Detect whether a raw input string matches a Japanese FRAME format or a 17-character VIN format. */
export function detectIdentifierKind(raw: string): 'vin' | 'frame' {
  const clean = normalizeVehicle(raw);
  if (/^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(clean)) return 'frame';
  return 'vin';
}

/** Resolve ISO 3780 region, assembly country and manufacturer hint from a 3-char WMI. */
function decodeWmi(wmi: string) {
  const manufacturer_hint = WMI_MANUFACTURERS[wmi] || WMI_MANUFACTURERS[wmi.slice(0, 2)] || null;
  let region: string | null = null;
  let country: string | null = null;
  for (const [pattern, reg, ctry] of WMI_PREFIX_COUNTRY) {
    if (pattern.test(wmi)) { region = reg; country = ctry; break; }
  }
  return { region, country, manufacturer_hint };
}

/** Decode probable JDM brand and model family from a Japanese FRAME chassis prefix. */
function decodeFrameChassis(chassis: string) {
  for (const [pattern, make, model] of JDM_CHASSIS_DIRECTORY) {
    if (pattern.test(chassis)) return { manufacturer_hint: make, model_hint: model };
  }
  return { manufacturer_hint: null, model_hint: null };
}

/** Inspect standards-based VIN or Japanese FRAME fields with surgical error diagnostics and honest fitment boundaries. */
export function inspectVehicle(input: z.infer<typeof VehicleInput>, currentYear = new Date().getFullYear()) {
  const raw = normalizeVehicle(input.identifier);
  const { value: identifier, replaced: normalized_from_cyrillic } = sanitizeCyrillic(raw);
  const resolvedKind: 'vin' | 'frame' = input.kind === 'auto' ? detectIdentifierKind(identifier) : input.kind;

  if (resolvedKind === 'frame') {
    if (!/^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(identifier)) {
      throw new Error('Укажите FRAME в формате NZE141-1234567: латиница, дефис и цифры.');
    }
    const [chassis_code, serial] = identifier.split('-');
    const jdm = decodeFrameChassis(chassis_code);
    const warnings = [
      jdm.manufacturer_hint
        ? `Код кузова ${chassis_code} соответствует семейству ${jdm.manufacturer_hint}${jdm.model_hint ? ` ${jdm.model_hint}` : ''} (справочно).`
        : 'Модель по коду кузова не определена автоматически — укажите марку и модель вручную.',
      'Для точного подбора запчастей менеджер проверит комплектацию по оригинальному японскому каталогу.',
    ];
    return {
      identifier,
      kind: 'frame' as const,
      wmi: null,
      checksum: 'not_applicable' as const,
      checksum_required: false,
      year_candidates: [] as number[],
      likely_year: null as number | null,
      region: 'Азия',
      country: 'Япония (правый руль / JDM)',
      manufacturer_hint: jdm.manufacturer_hint,
      model_hint: jdm.model_hint,
      normalized_from_cyrillic,
      sections: { chassis_code, serial },
      warnings,
      fitment: 'unverified' as const,
    };
  }

  // Diagnostic check for forbidden VIN symbols (I, O, Q) and exact length so users immediately see the typo.
  const forbidden: string[] = [];
  [...identifier].forEach((ch, idx) => {
    if (ch === 'I') forbidden.push(`«I» на позиции ${idx + 1} (возможно, цифра 1)`);
    else if (ch === 'O' || ch === 'О') forbidden.push(`«O» на позиции ${idx + 1} (возможно, цифра 0)`);
    else if (ch === 'Q') forbidden.push(`«Q» на позиции ${idx + 1} (возможно, цифра 0)`);
  });

  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(identifier)) {
    const detail = forbidden.length
      ? ` Обнаружены запрещённые символы: ${forbidden.slice(0, 3).join(', ')}.`
      : identifier.length !== 17
        ? ` Сейчас введено ${identifier.length} из 17 символов.`
        : '';
    throw new Error(`VIN должен содержать 17 латинских букв и цифр, без I, O и Q.${detail} Для номера кузова выберите FRAME.`);
  }

  const wmi = identifier.slice(0, 3);
  const vds = identifier.slice(3, 9);
  const checkDigit = identifier[8];
  const modelYearCode = identifier[9];
  const plantCode = identifier[10];
  const serial = identifier.slice(11);

  const sum = [...identifier].reduce((total, char, index) => total + (VIN_VALUES[char] ?? Number(char)) * VIN_WEIGHTS[index], 0);
  const expected = sum % 11 === 10 ? 'X' : String(sum % 11);
  const checksum = checkDigit === expected ? ('matches' as const) : ('differs' as const);
  const checksum_required = /^[1-5]/.test(wmi);

  const code = YEAR_CODES.indexOf(modelYearCode);
  const year_candidates: number[] = [];
  if (code >= 0) {
    for (let year = 1980 + code; year <= currentYear + 1; year += 30) year_candidates.push(year);
  }
  // ISO 3779 7th-position rule: a letter at position 7 (index 6) indicates 2010–2039 cycle on North American VINs.
  const likely_year = year_candidates.length === 1
    ? year_candidates[0]
    : year_candidates.length > 1
      ? (/[A-Z]/.test(identifier[6]) ? year_candidates.find(y => y >= 2010) ?? year_candidates.at(-1)! : year_candidates.at(-1)!)
      : null;

  const { region, country, manufacturer_hint } = decodeWmi(wmi);
  const warnings: string[] = [];
  if (normalized_from_cyrillic) warnings.push('Кириллические символы (А, В, Е, К, М, Н, Р, С, Т, Х) автоматически приведены к латинице.');
  if (checksum === 'differs') {
    warnings.push(
      checksum_required
        ? `Контрольный символ «${checkDigit}» не совпадает с расчётным «${expected}» — для рынка Северной Америки (WMI ${wmi}) это признак возможной опечатки.`
        : `Контрольный символ не совпадает с расчётом ISO 3779 (для ${country || 'этого рынка'} 9-й знак часто используется как код модели/кузова, а не контрольная сумма).`,
    );
  }
  if (year_candidates.length > 1) {
    warnings.push(`Код года «${modelYearCode}» повторяется каждые 30 лет (${year_candidates.join(' / ')}) — подтвердите год выпуска ниже.`);
  }

  return {
    identifier,
    kind: 'vin' as const,
    wmi,
    checksum,
    checksum_required,
    year_candidates,
    likely_year,
    region,
    country,
    manufacturer_hint,
    model_hint: null as string | null,
    normalized_from_cyrillic,
    sections: {
      wmi,
      vds,
      check_digit: checkDigit,
      expected_check_digit: expected,
      model_year_code: modelYearCode,
      plant_code: plantCode,
      serial,
    },
    warnings,
    fitment: 'unverified' as const,
  };
}
