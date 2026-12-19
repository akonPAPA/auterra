// Measure local search/index cost and HTTP concurrency; synthetic size is reported separately from the real demo catalog.
import { performance } from 'node:perf_hooks';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { CatalogIndex } from '../apps/commerce/src/lib/catalog-search.ts';
import { waitForServices } from '../tests/wait-services.mjs';
const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));
const storefront = process.argv.find(arg => arg.startsWith('--storefront='))?.slice('--storefront='.length) || 'http://127.0.0.1:3000';
if (!/^http:\/\/127\.0\.0\.1:300[01]$/.test(storefront)) throw new Error('Benchmark supports only the local development/production preview ports');
const productionPreview = process.argv.includes('--production');
/** Summarize actual latency samples without treating a development-machine result as a production capacity claim. */
function distribution(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { p50_ms: +sorted[Math.floor(sorted.length * .5)].toFixed(2), p95_ms: +sorted[Math.floor(sorted.length * .95)].toFixed(2), max_ms: +sorted.at(-1).toFixed(2) };
}
const names = ['Амортизатор', 'Диск тормозной передний', 'Колодки тормозные', 'Фильтр масляный', 'Фильтр воздушный', 'Свеча зажигания'];
const brands = ['KYB', 'BREMBO', 'BREMBO', 'MANN-FILTER', 'MANN-FILTER', 'BOSCH'];
const categories = ['suspension', 'brakes', 'brakes', 'filters', 'filters', 'engine'];
const synthetic = Array.from({ length: 6000 }, (_, n) => ({ id: `synthetic-${n}`, title: `${names[n % 6]} ${n}`, brand: brands[n % 6], article: `TEST${String(n).padStart(6, '0')}`, category: categories[n % 6], price: n % 3 ? n + 100 : null }));
const heapBefore = process.memoryUsage().heapUsed; const buildStart = performance.now(); const index = new CatalogIndex(synthetic); const buildMs = performance.now() - buildStart;
const heapDelta = process.memoryUsage().heapUsed - heapBefore;
const querySamples = []; const queries = ['ЛНИ', 'аморты', 'амортизатро', 'фильтр маслянный', 'блины', 'TEST000125', 'неизвестная деталь'];
for (let n = 0; n < 280; n++) { const start = performance.now(); index.search({ q: queries[n % queries.length] }); querySamples.push(performance.now() - start); }

/** Exercise an endpoint through a bounded worker pool and retain failures in the report instead of silently dropping them. */
async function httpRun(base, privateGateway = false) {
  const samples = []; const failures = []; let bytes = 0; let cursor = 0; const count = 120; const concurrency = 12;
  const headers = privateGateway ? { 'x-auterra-gateway': config.gateway } : {};
  await fetch(`${base}?q=KYB`, { headers }).then(r => r.arrayBuffer());
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < count) {
      const task = cursor++; const start = performance.now();
      try { const response = await fetch(`${base}?${new URLSearchParams({ q: queries[task % queries.length], limit: '6' })}`, { headers, signal: AbortSignal.timeout(15000) }); const body = await response.arrayBuffer(); bytes += body.byteLength; if (!response.ok) failures.push(response.status); }
      catch { failures.push('network'); }
      samples.push(performance.now() - start);
    }
  }));
  const elapsed = performance.now() - started;
  return { requests: count, concurrency, ...distribution(samples), elapsed_ms: +elapsed.toFixed(2), requests_per_second: +(count / elapsed * 1000).toFixed(2), mean_response_bytes: Math.round(bytes / count), failures };
}
await waitForServices();
const actualResponse = await fetch(`${storefront}/api/search?q=`);
if (!actualResponse.ok) throw new Error('Public search is not ready for measurement');
const actual = await actualResponse.json();
const report = { recorded_at: new Date().toISOString(), environment: `Windows local: Next ${productionPreview ? 'production preview' : 'dev'} at ${storefront} + Medusa develop, single processes, shared PostgreSQL`, actual_catalog_products: actual.count, synthetic: { products: synthetic.length, index_build_ms: +buildMs.toFixed(2), heap_delta_bytes: heapDelta, query_iterations: querySamples.length, ...distribution(querySamples) }, medusa_http: await httpRun('http://127.0.0.1:9000/auterra/search', true), bff_http: await httpRun(`${storefront}/api/search`), limits: ['Synthetic data tests the index only; HTTP results use the real local catalog.', 'No production load, distributed locking, horizontal scaling or 1C capacity was measured.', 'Memory delta includes JavaScript allocations and is not a retained-heap profile.'] };
await mkdir(new URL('../docs/performance/', import.meta.url), { recursive: true });
await writeFile(new URL(`../docs/performance/search-benchmark${productionPreview ? '-production' : ''}.json`, import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (report.medusa_http.failures.length || report.bff_http.failures.length) process.exitCode = 1;
