// Curated make/model directory for the Kazakhstan market.
// This is a navigation aid, not a fitment claim: catalog compatibility is still confirmed by a manager.
// Entries are deliberately limited to makes and model families that exist in the market today.
export type VehicleModel = { slug: string; name: string };
export type VehicleMake = { slug: string; name: string; monogram: string; country: string; models: VehicleModel[] };

/** Short, stable slugs so URLs never depend on Cyrillic transliteration rules. */
const models = (entries: [string, string][]): VehicleModel[] => entries.map(([slug, name]) => ({ slug, name }));

export const vehicleMakes: VehicleMake[] = [
  { slug: 'toyota', name: 'Toyota', monogram: 'TOY', country: 'Япония', models: models([['camry', 'Camry'], ['corolla', 'Corolla'], ['rav4', 'RAV4'], ['land-cruiser-prado', 'Land Cruiser Prado'], ['land-cruiser', 'Land Cruiser'], ['highlander', 'Highlander'], ['hilux', 'Hilux'], ['prius', 'Prius'], ['alphard', 'Alphard'], ['avalon', 'Avalon']]) },
  { slug: 'lexus', name: 'Lexus', monogram: 'LEX', country: 'Япония', models: models([['rx', 'RX'], ['nx', 'NX'], ['lx', 'LX'], ['es', 'ES'], ['gx', 'GX']]) },
  { slug: 'hyundai', name: 'Hyundai', monogram: 'HYU', country: 'Корея', models: models([['tucson', 'Tucson'], ['santa-fe', 'Santa Fe'], ['elantra', 'Elantra'], ['sonata', 'Sonata'], ['creta', 'Creta'], ['accent', 'Accent'], ['palisaide', 'Palisade']]) },
  { slug: 'kia', name: 'Kia', monogram: 'KIA', country: 'Корея', models: models([['sportage', 'Sportage'], ['sorento', 'Sorento'], ['rio', 'Rio'], ['k5', 'K5'], ['seltos', 'Seltos'], ['soul', 'Soul'], ['cerato', 'Cerato']]) },
  { slug: 'volkswagen', name: 'Volkswagen', monogram: 'VW', country: 'Германия', models: models([['tiguan', 'Tiguan'], ['passat', 'Passat'], ['polo', 'Polo'], ['golf', 'Golf'], ['touareg', 'Touareg'], ['jetta', 'Jetta']]) },
  { slug: 'audi', name: 'Audi', monogram: 'AUD', country: 'Германия', models: models([['a4', 'A4'], ['a6', 'A6'], ['q5', 'Q5'], ['q7', 'Q7'], ['a3', 'A3']]) },
  { slug: 'bmw', name: 'BMW', monogram: 'BMW', country: 'Германия', models: models([['3-series', '3 серия'], ['5-series', '5 серия'], ['x3', 'X3'], ['x5', 'X5'], ['x1', 'X1'], ['7-series', '7 серия']]) },
  { slug: 'mercedes-benz', name: 'Mercedes-Benz', monogram: 'MB', country: 'Германия', models: models([['c-class', 'C-класс'], ['e-class', 'E-класс'], ['glc', 'GLC'], ['gle', 'GLE'], ['s-class', 'S-класс'], ['v-class', 'V-класс']]) },
  { slug: 'nissan', name: 'Nissan', monogram: 'NIS', country: 'Япония', models: models([['x-trail', 'X-Trail'], ['qashqai', 'Qashqai'], ['almera', 'Almera'], ['murano', 'Murano'], ['patrol', 'Patrol'], ['juke', 'Juke']]) },
  { slug: 'mitsubishi', name: 'Mitsubishi', monogram: 'MIT', country: 'Япония', models: models([['outlander', 'Outlander'], ['lancer', 'Lancer'], ['pajero', 'Pajero'], ['asx', 'ASX'], ['eclipse-cross', 'Eclipse Cross']]) },
  { slug: 'mazda', name: 'Mazda', monogram: 'MAZ', country: 'Япония', models: models([['cx-5', 'CX-5'], ['cx-9', 'CX-9'], ['mazda6', 'Mazda6'], ['mazda3', 'Mazda3'], ['cx-30', 'CX-30']]) },
  { slug: 'subaru', name: 'Subaru', monogram: 'SUB', country: 'Япония', models: models([['forester', 'Forester'], ['outback', 'Outback'], ['impreza', 'Impreza'], ['xv', 'XV']]) },
  { slug: 'honda', name: 'Honda', monogram: 'HON', country: 'Япония', models: models([['cr-v', 'CR-V'], ['accord', 'Accord'], ['civic', 'Civic'], ['fit', 'Fit'], ['hr-v', 'HR-V']]) },
  { slug: 'suzuki', name: 'Suzuki', monogram: 'SUZ', country: 'Япония', models: models([['vitara', 'Vitara'], ['grand-vitara', 'Grand Vitara'], ['swift', 'Swift'], ['jimny', 'Jimny'], ['sx4', 'SX4']]) },
  { slug: 'chevrolet', name: 'Chevrolet', monogram: 'CHE', country: 'США / Узбекистан', models: models([['captiva', 'Captiva'], ['cruze', 'Cruze'], ['lacetti', 'Lacetti'], ['cobalt', 'Cobalt'], ['nexia', 'Nexia'], ['tahoe', 'Tahoe'], ['spark', 'Spark']]) },
  { slug: 'lada', name: 'LADA', monogram: 'LAD', country: 'Россия', models: models([['granta', 'Granta'], ['vesta', 'Vesta'], ['niva', 'Niva'], ['largus', 'Largus'], ['xray', 'XRAY']]) },
  { slug: 'renault', name: 'Renault', monogram: 'REN', country: 'Франция', models: models([['duster', 'Duster'], ['logan', 'Logan'], ['sandero', 'Sandero'], ['arkana', 'Arkana'], ['kaptur', 'Kaptur']]) },
  { slug: 'skoda', name: 'Skoda', monogram: 'SKO', country: 'Чехия', models: models([['octavia', 'Octavia'], ['superb', 'Superb'], ['kodiaq', 'Kodiaq'], ['rapid', 'Rapid'], ['karooq', 'Karoq']]) },
  { slug: 'chery', name: 'Chery', monogram: 'CHR', country: 'Китай', models: models([['tiggo-4', 'Tiggo 4'], ['tiggo-7-pro', 'Tiggo 7 Pro'], ['tiggo-8-pro', 'Tiggo 8 Pro'], ['arrizo-8', 'Arrizo 8']]) },
  { slug: 'haval', name: 'Haval', monogram: 'HAV', country: 'Китай', models: models([['jolion', 'Jolion'], ['f7', 'F7'], ['f7x', 'F7x'], ['dargo', 'Dargo'], ['h9', 'H9']]) },
  { slug: 'geely', name: 'Geely', monogram: 'GEE', country: 'Китай', models: models([['coolray', 'Coolray'], ['atlas-pro', 'Atlas Pro'], ['tugella', 'Tugella'], ['monjaro', 'Monjaro'], ['emgrand', 'Emgrand']]) },
  { slug: 'changan', name: 'Changan', monogram: 'CHA', country: 'Китай', models: models([['cs35-plus', 'CS35 Plus'], ['cs55-plus', 'CS55 Plus'], ['cs75-plus', 'CS75 Plus'], ['uni-k', 'UNI-K']]) },
  { slug: 'byd', name: 'BYD', monogram: 'BYD', country: 'Китай', models: models([['song-plus', 'Song Plus'], ['han', 'Han'], ['tang', 'Tang'], ['seal', 'Seal'], ['atto-3', 'Atto 3']]) },
  { slug: 'ford', name: 'Ford', monogram: 'FOR', country: 'США', models: models([['focus', 'Focus'], ['mondeo', 'Mondeo'], ['kuga', 'Kuga'], ['explorer', 'Explorer'], ['ranger', 'Ranger']]) },
  { slug: 'land-rover', name: 'Land Rover', monogram: 'LR', country: 'Великобритания', models: models([['range-rover', 'Range Rover'], ['range-rover-sport', 'Range Rover Sport'], ['discovery', 'Discovery'], ['defender', 'Defender'], ['evoque', 'Evoque']]) },
  { slug: 'porsche', name: 'Porsche', monogram: 'POR', country: 'Германия', models: models([['cayenne', 'Cayenne'], ['macan', 'Macan'], ['panamera', 'Panamera'], ['911', '911']]) },
  { slug: 'volvo', name: 'Volvo', monogram: 'VOL', country: 'Швеция', models: models([['xc60', 'XC60'], ['xc90', 'XC90'], ['xc40', 'XC40'], ['s60', 'S60']]) },
  { slug: 'exeed', name: 'Exeed', monogram: 'EXE', country: 'Китай', models: models([['txl', 'TXL'], ['vx', 'VX'], ['lx', 'LX']]) },
];

const byMake = new Map(vehicleMakes.map((make) => [make.slug, make]));

/** Resolve a make by slug, case-insensitively, so a hand-typed URL still works. */
export function findMake(slug: string | null | undefined) {
  if (!slug) return null;
  return byMake.get(slug.trim().toLowerCase()) ?? null;
}

/** Resolve a model inside a make; a model from another make is never returned. */
export function findModel(make: VehicleMake | null, slug: string | null | undefined) {
  if (!make || !slug) return null;
  return make.models.find((model) => model.slug === slug.trim().toLowerCase()) ?? null;
}

/** Total models in the directory, used for the page subtitle. */
export function totalModels() {
  return vehicleMakes.reduce((sum, make) => sum + make.models.length, 0);
}
