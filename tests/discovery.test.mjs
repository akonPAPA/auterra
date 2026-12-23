// Verify search semantics, offline VIN boundaries, shared loading and cart concurrency without a database dependency.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CatalogIndex, switchLayout } from '../apps/commerce/src/lib/catalog-search.ts';
import { createCatalogCache } from '../apps/commerce/src/lib/catalog-cache.ts';
import { inspectVehicle, VehicleInput } from '../apps/commerce/src/lib/vehicle.ts';
import { withCartMutation } from '../apps/storefront/src/lib/cart-queue.ts';
import { parseCatalog } from '../apps/commerce/src/lib/catalog-import.ts';
const products = [
  { id: 'shock', title: 'Амортизатор', brand: 'KYB', article: '334838', category: 'suspension', price: null },
  { id: 'disc', title: 'Диск тормозной передний', brand: 'BREMBO', article: '09.B345.11', category: 'brakes', price: 12000 },
  { id: 'pads', title: 'Колодки тормозные', brand: 'BREMBO', article: 'P85150', category: 'brakes', price: 9000 },
  { id: 'oil', title: 'Фильтр масляный', brand: 'MANN-FILTER', article: 'W712/95', category: 'filters', price: 3000 },
  { id: 'air', title: 'Фильтр воздушный', brand: 'MANN-FILTER', article: 'C27009', category: 'filters', price: null },
  { id: 'spark', title: 'Свеча зажигания', brand: 'BOSCH', article: '0242235668', category: 'engine', price: 2000 },
];
const index = new CatalogIndex(products);

test('exact articles, Russian keyboard errors and reverse layout produce relevant identities', () => {
  assert.equal(index.search({ q: '09b34511' }).products[0].id, 'disc');
  const layout = index.search({ q: 'ЛНИ' });
  assert.equal(layout.products[0].id, 'shock'); assert.equal(layout.interpretation, 'KYB'); assert.equal(layout.products[0].match_kind, 'layout');
  assert.equal(index.search({ q: switchLayout('колодки', 'ru-en') }).products[0].id, 'pads');
});
test('trade slang and brand aliases resolve without an LLM', () => {
  for (const [q, id] of [['аморты', 'shock'], ['каяба', 'shock'], ['блины', 'disc'], ['воздухан', 'air'], ['бош', 'spark'], ['amortizator', 'shock']]) {
    const result = index.search({ q }); assert.equal(result.products[0]?.id, id, q); assert.equal(result.products[0].match_kind, 'alias');
  }
});
test('imported alternative names become searchable without changing canonical titles', () => {
  const custom = new CatalogIndex([{ ...products[0], search_aliases: ['тестовое народное имя'] }]);
  const found = custom.search({ q: 'народное имя' }); assert.equal(found.products[0].id, 'shock'); assert.equal(found.products[0].title, 'Амортизатор');
});
test('CSV aliases preserve multiple names and reject an oversized dictionary row', async () => {
  const valid = await parseCatalog('parts.csv', Buffer.from('title,brand,article,category,aliases\nАмортизатор,KYB,334838,suspension,аморт|каяба\n'));
  assert.deepEqual(valid.rows[0].aliases, ['аморт', 'каяба']);
  const invalid = await parseCatalog('parts.csv', Buffer.from(`title,brand,article,category,aliases\nАмортизатор,KYB,334838,suspension,${new Array(21).fill('имя').join('|')}\n`));
  assert.equal(invalid.rows.length, 0); assert.equal(invalid.errors.length, 1);
});
test('typos are labelled approximate and filters remain authoritative', () => {
  const fuzzy = index.search({ q: 'амортизатро' }); assert.equal(fuzzy.products[0]?.id, 'shock'); assert.equal(fuzzy.approximate, true);
  assert.equal(index.search({ q: 'фильтр маслянный' }).products[0]?.id, 'oil');
  assert.equal(index.search({ q: 'ЛНИ', category: 'brakes' }).count, 0);
  assert.equal(index.search({ q: 'аморты', brand: ['BREMBO'] }).count, 0);
  assert.equal(index.search({ q: 'космический корабль' }).count, 0);
});
test('severe Russian misspellings, phonetic typos and partial typo prefixes resolve without false positives', () => {
  for (const q of ['Фрматизатор', 'Арматизатар', 'Арматизатр', 'Амартизатор', 'Аммортизатор', 'Омортизатар', 'арматиз', 'каябо']) {
    const res = index.search({ q });
    assert.equal(res.products[0]?.id, 'shock', `expected shock for "${q}", got ${res.products[0]?.id}`);
    assert.equal(res.approximate, true, `expected approximate=true for "${q}"`);
  }
  for (const [q, id] of [['калотки', 'pads'], ['калодки', 'pads'], ['тармазной диск', 'disc'], ['филтр масленный', 'oil'], ['филтор ваздушный', 'air'], ['свечя зажегания', 'spark'], ['бремба', 'disc']]) {
    const res = index.search({ q });
    assert.ok(res.products.some(p => p.id === id), `expected ${id} for "${q}"`);
  }
  for (const junk of ['банан', 'телефон', 'холодильник', '334999']) {
    assert.equal(index.search({ q: junk }).count, 0, `expected 0 results for "${junk}"`);
  }
});
test('automatic morphology, compound splitting, mixed per-token layout and intent detection work together', () => {
  assert.equal(index.search({ q: 'амортизаторов' }).products[0]?.id, 'shock');
  assert.equal(index.search({ q: 'колодок' }).products[0]?.id, 'pads');
  assert.equal(index.search({ q: 'тормознойдиск' }).products[0]?.id, 'disc');
  assert.equal(index.search({ q: 'kyb334838' }).products[0]?.id, 'shock');
  assert.equal(index.search({ q: 'kyb fvjhnbpfnjh' }).products[0]?.id, 'shock');
  assert.equal(index.search({ q: 'лни амортизатор' }).products[0]?.id, 'shock');
  assert.equal(index.search({ q: 'brembo rjkjlrb' }).products[0]?.id, 'pads');
  assert.equal(index.search({ q: 'амротизатр' }).products[0]?.id, 'shock');
  const intent = index.search({ q: 'каяба 334838' });
  assert.equal(intent.auto_intent?.brand, 'KYB');
  const skuIntent = index.search({ q: '334838' });
  assert.equal(skuIntent.auto_intent?.article_like, true);
});
test('VIN ISO 3779/3780 decoding, Cyrillic homoglyph recovery and Japanese FRAME auto-detection stay unverified', () => {
  const toyota = inspectVehicle(VehicleInput.parse({ identifier: 'JTDKN3DU0A0123456' }), 2026);
  assert.equal(toyota.manufacturer_hint, 'Toyota');
  assert.equal(toyota.country, 'Япония');
  assert.equal(toyota.checksum_required, false);
  assert.equal(toyota.sections.wmi, 'JTD');
  assert.equal(toyota.fitment, 'unverified');

  const cyrillicLada = inspectVehicle(VehicleInput.parse({ identifier: 'ХТА12345678901234' }), 2026);
  assert.equal(cyrillicLada.identifier, 'XTA12345678901234');
  assert.equal(cyrillicLada.normalized_from_cyrillic, true);
  assert.equal(cyrillicLada.manufacturer_hint, 'LADA (АвтоВАЗ)');

  const chery = inspectVehicle(VehicleInput.parse({ identifier: 'LVVDB11B0PD012345' }), 2026);
  assert.equal(chery.manufacturer_hint, 'Chery');
  assert.equal(chery.country, 'Китай');

  const jdmAuto = inspectVehicle(VehicleInput.parse({ kind: 'auto', identifier: 'nze141-1234567' }), 2026);
  assert.equal(jdmAuto.kind, 'frame');
  assert.equal(jdmAuto.manufacturer_hint, 'Toyota');
  assert.equal(jdmAuto.model_hint, 'Corolla / Fielder / Axio');
  assert.equal(jdmAuto.fitment, 'unverified');

  const prado = inspectVehicle(VehicleInput.parse({ kind: 'auto', identifier: 'GRJ150-0012345' }), 2026);
  assert.equal(prado.manufacturer_hint, 'Toyota');
  assert.equal(prado.model_hint, 'Land Cruiser Prado');
});
test('ranked pages are bounded and unknown prices sort after numeric prices', () => {
  const sorted = index.search({ sort: 'price_asc', limit: 1000 }); assert.equal(sorted.limit, 24); assert.equal(sorted.products[0].id, 'spark'); assert.equal(sorted.products.at(-1).price, null);
  assert.equal(index.search({ limit: 2, offset: 999 }).offset, 4);
});
test('VIN checksum and repeating year code do not claim manufacturer or part compatibility', () => {
  const vin = inspectVehicle(VehicleInput.parse({ identifier: '1M8GDM9AXKP042788' }), 2026);
  assert.equal(vin.checksum, 'matches'); assert.deepEqual(vin.year_candidates, [1989, 2019]); assert.equal(vin.fitment, 'unverified');
  const cis = inspectVehicle(VehicleInput.parse({ identifier: 'XTA12345678901234' })); assert.equal(cis.wmi, 'XTA'); assert.equal(cis.fitment, 'unverified');
  assert.throws(() => inspectVehicle(VehicleInput.parse({ identifier: '1M8GDM9AIKP042788' })), /17/);
  const frame = inspectVehicle(VehicleInput.parse({ kind: 'frame', identifier: 'nze141-1234567' })); assert.equal(frame.identifier, 'NZE141-1234567'); assert.equal(frame.checksum, 'not_applicable');
});
test('concurrent readers share one load and invalidation cannot resurrect an older in-flight snapshot', async () => {
  const cache = createCatalogCache(); let loads = 0; let release;
  const load = () => { loads++; return new Promise(resolve => { release = resolve; }); };
  const pending = Array.from({ length: 30 }, () => cache.get(load)); assert.equal(loads, 1); release('old'); assert.deepEqual(await Promise.all(pending), new Array(30).fill('old'));
  cache.invalidate(); let releaseOld; const older = cache.get(() => new Promise(resolve => { releaseOld = resolve; })); cache.invalidate();
  assert.equal(await cache.get(async () => 'fresh'), 'fresh'); releaseOld('stale'); await older; assert.equal(await cache.get(load), 'fresh');
  cache.invalidate(); await assert.rejects(cache.get(async () => { throw new Error('offline'); })); assert.equal(await cache.get(async () => 'recovered'), 'recovered');
});
test('same-owner writes serialize while different owners and failed predecessors do not block progress', async () => {
  const events = []; let release;
  const first = withCartMutation('a', async () => { events.push('a:start'); await new Promise(resolve => { release = resolve; }); events.push('a:end'); });
  const second = withCartMutation('a', async () => { events.push('a:second'); });
  await withCartMutation('b', async () => { events.push('b'); }); assert.ok(events.includes('b')); assert.ok(!events.includes('a:second'));
  release(); await Promise.all([first, second]); assert.ok(events.indexOf('a:end') < events.indexOf('a:second'));
  await assert.rejects(withCartMutation('a', async () => { throw new Error('failed'); })); assert.equal(await withCartMutation('a', async () => 42), 42);
});
test('price buckets filter accurately and return live cross-filtered facet counts', () => {
  const cheap = index.search({ price: ['0-5000'] });
  assert.deepEqual(cheap.products.map(p => p.id).sort(), ['oil', 'spark']);
  assert.equal(cheap.facets.total_in_query, 2);
  const onRequest = index.search({ price: ['on_request'] });
  assert.deepEqual(onRequest.products.map(p => p.id).sort(), ['air', 'shock']);
  const brakes = index.search({ category: 'brakes' });
  assert.equal(brakes.facets.categories.brakes, 2);
  assert.equal(brakes.facets.brands.find(b => b.name === 'BREMBO').count, 2);
  assert.equal(brakes.facets.price_ranges.find(r => r.id === '5000-15000').count, 2);
});

test('vehicle filters narrow results by make and model without inventing fitment', () => {
  const vehicleIndex = new CatalogIndex([
    { id: 'camry-pad', title: 'Колодки', brand: 'BREMBO', article: 'P1', category: 'brakes', price: 9000, vehicle_makes: ['Toyota'], vehicle_models: ['Camry'] },
    { id: 'rx-pad', title: 'Колодки', brand: 'BREMBO', article: 'P2', category: 'brakes', price: 12000, vehicle_makes: ['Lexus'], vehicle_models: ['RX'] },
    { id: 'generic', title: 'Фильтр', brand: 'MANN-FILTER', article: 'W1', category: 'filters', price: 3000 },
  ]);
  assert.deepEqual(vehicleIndex.search({ vehicle_make: 'toyota' }).products.map(p => p.id), ['camry-pad']);
  assert.deepEqual(vehicleIndex.search({ vehicle_make: 'toyota', vehicle_model: 'camry' }).products.map(p => p.id), ['camry-pad']);
  assert.deepEqual(vehicleIndex.search({ vehicle_make: 'toyota', vehicle_model: 'rx' }).products, []);
  // An untagged product is never claimed to fit a specific car.
  assert.deepEqual(vehicleIndex.search({ vehicle_model: 'camry' }).products.map(p => p.id), ['camry-pad']);
  // Without a vehicle filter the whole catalog is still visible.
  assert.equal(vehicleIndex.search({}).count, 3);
  // A search query combines with the vehicle filter.
  assert.deepEqual(vehicleIndex.search({ q: 'колодки', vehicle_make: 'lexus' }).products.map(p => p.id), ['rx-pad']);
});
