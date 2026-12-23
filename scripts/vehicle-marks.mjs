// Fetch make logos into apps/storefront/public/vehicle-marks/.
// Sources, pinned so re-runs are reproducible:
//   - simple-icons (CC0 path data) for makes it covers, recoloured with the brand hex from its dataset;
//   - car-logos-dataset thumbnails for makes simple-icons does not ship.
// Logos remain trademarks of their owners; they are used only to identify the make a part is for.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { root } from './local.mjs';

const SIMPLE_ICONS = 'https://cdn.jsdelivr.net/npm/simple-icons@16.41.0';
const CAR_LOGOS = 'https://raw.githubusercontent.com/filippofilip95/car-logos-dataset/master/logos/thumb';
const target = path.join(root, 'apps/storefront/public/vehicle-marks');

/** Make slug -> simple-icons slug. */
const vectorMarks = {
  toyota: 'toyota', hyundai: 'hyundai', kia: 'kia', volkswagen: 'volkswagen', audi: 'audi', bmw: 'bmw',
  nissan: 'nissan', mitsubishi: 'mitsubishi', mazda: 'mazda', subaru: 'subaru', honda: 'honda', suzuki: 'suzuki',
  chevrolet: 'chevrolet', lada: 'lada', renault: 'renault', skoda: 'skoda', ford: 'ford', porsche: 'porsche', volvo: 'volvo',
};

/** Brand colours too light to read on a white tile. */
const colourOverrides = { renault: '1F1F1F' };

/** Make slug -> car-logos-dataset file name. */
const rasterMarks = {
  lexus: 'lexus', 'mercedes-benz': 'mercedes-benz', chery: 'chery', haval: 'haval', geely: 'geely',
  changan: 'changan', byd: 'byd', 'land-rover': 'land-rover', exeed: 'exeed',
};

/** Download with a bounded retry; the CDNs occasionally reset slow connections. */
async function download(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Recolour a single-path simple-icons SVG and drop its <title> (the tile already names the make). */
function brandSvg(svg, hex) {
  return svg.toString('utf8')
    .replace(/<title>.*?<\/title>/, '')
    .replace('<svg ', `<svg fill="#${hex}" `);
}

await mkdir(target, { recursive: true });
const dataset = JSON.parse((await download(`${SIMPLE_ICONS}/data/simple-icons.json`)).toString('utf8'));
const icons = Array.isArray(dataset) ? dataset : dataset.icons;
const hexFor = (slug) => icons.find((icon) => (icon.slug ?? icon.title.toLowerCase().replace(/[^a-z0-9]/g, '')) === slug)?.hex;

for (const [make, slug] of Object.entries(vectorMarks)) {
  const hex = colourOverrides[make] ?? hexFor(slug) ?? '1F1F1F';
  const svg = await download(`${SIMPLE_ICONS}/icons/${slug}.svg`);
  await writeFile(path.join(target, `${make}.svg`), brandSvg(svg, hex));
  console.log(`svg  ${make} #${hex}`);
}
for (const [make, file] of Object.entries(rasterMarks)) {
  const png = await download(`${CAR_LOGOS}/${file}.png`);
  if (png.subarray(1, 4).toString('ascii') !== 'PNG') throw new Error(`${make}: not a PNG`);
  await writeFile(path.join(target, `${make}.png`), png);
  console.log(`png  ${make} ${png.length} B`);
}
