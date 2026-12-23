// Manifest of make logo files in public/vehicle-marks/, produced by scripts/vehicle-marks.mjs.
// A make without an entry (or whose file fails to load) renders its monogram instead.
// To use your own artwork, drop an svg/png/avif/jpg into public/vehicle-marks/ and point the entry at it.
export type MarkFile = { file: string; width: number; height: number };

const vector = (slug: string): MarkFile => ({ file: `${slug}.svg`, width: 24, height: 24 });
const raster = (slug: string, width: number): MarkFile => ({ file: `${slug}.png`, width, height: 256 });

/** Map a make slug to a raster or vector file placed in apps/storefront/public/vehicle-marks/. */
export const vehicleMarkFiles: Record<string, MarkFile> = {
  toyota: vector('toyota'), hyundai: vector('hyundai'), kia: vector('kia'), volkswagen: vector('volkswagen'),
  audi: vector('audi'), bmw: vector('bmw'), nissan: vector('nissan'), mitsubishi: vector('mitsubishi'),
  mazda: vector('mazda'), subaru: vector('subaru'), honda: vector('honda'), suzuki: vector('suzuki'),
  chevrolet: vector('chevrolet'), lada: vector('lada'), renault: vector('renault'), skoda: vector('skoda'),
  ford: vector('ford'), porsche: vector('porsche'), volvo: vector('volvo'),
  lexus: raster('lexus', 455), 'mercedes-benz': raster('mercedes-benz', 455), chery: raster('chery', 455),
  haval: raster('haval', 455), geely: raster('geely', 385), changan: raster('changan', 455),
  byd: raster('byd', 385), 'land-rover': raster('land-rover', 455), exeed: raster('exeed', 341),
};

/** Resolve the configured logo file for a make, if one was added. */
export function markFileFor(slug: string): MarkFile | null {
  return vehicleMarkFiles[slug] ?? null;
}
