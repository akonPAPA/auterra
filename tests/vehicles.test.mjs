// The make/model directory is navigation data: slugs must be stable and unique, and lookups must not cross makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMake, findModel, totalModels, vehicleMakes } from '../apps/storefront/src/lib/vehicles.ts';
import { markFileFor, vehicleMarkFiles } from '../apps/storefront/src/lib/vehicle-marks.ts';

test('make slugs are unique and URL-safe', () => {
  const slugs = vehicleMakes.map((make) => make.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const slug of slugs) assert.match(slug, /^[a-z0-9-]+$/);
});

test('model slugs are unique inside each make and never empty', () => {
  for (const make of vehicleMakes) {
    const slugs = make.models.map((model) => model.slug);
    assert.ok(slugs.length > 0, `${make.slug} has no models`);
    assert.equal(new Set(slugs).size, slugs.length, `${make.slug} has duplicate model slugs`);
    for (const slug of slugs) assert.match(slug, /^[a-z0-9-]+$/);
  }
});

test('every make has a monogram and a stated country', () => {
  for (const make of vehicleMakes) {
    assert.ok(make.monogram.length >= 2 && make.monogram.length <= 4, `${make.slug} monogram length`);
    assert.ok(make.country.length > 0);
    assert.ok(make.name.length > 0);
  }
});

test('total model count matches the directory', () => {
  const expected = vehicleMakes.reduce((sum, make) => sum + make.models.length, 0);
  assert.equal(totalModels(), expected);
});

test('lookup is case-insensitive and unknown values return null', () => {
  assert.equal(findMake('TOYOTA')?.slug, 'toyota');
  assert.equal(findMake('  toyota ')?.slug, 'toyota');
  assert.equal(findMake('nope'), null);
  assert.equal(findMake(null), null);
});

test('a model from another make is never resolved', () => {
  const toyota = findMake('toyota');
  assert.equal(findModel(toyota, 'camry')?.slug, 'camry');
  assert.equal(findModel(toyota, 'sportage'), null);
  assert.equal(findModel(null, 'camry'), null);
});

test('every make has a logo file on disk, and the manifest names no unknown make', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../apps/storefront/public/vehicle-marks');
  for (const make of vehicleMakes) {
    const mark = markFileFor(make.slug);
    assert.ok(mark, `${make.slug} has no logo entry`);
    assert.match(mark.file, /^[a-z0-9-]+\.(svg|png|avif|webp|jpg)$/);
    const bytes = readFileSync(path.join(dir, mark.file));
    if (mark.file.endsWith('.svg')) assert.match(bytes.toString('utf8'), /^<svg [^>]*fill="#[0-9A-Fa-f]{6}"/, `${mark.file} is not a coloured SVG`);
    else assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', `${mark.file} is not a PNG`);
    assert.ok(bytes.length < 64 * 1024, `${mark.file} is too large for a tile`);
  }
  for (const slug of Object.keys(vehicleMarkFiles)) assert.ok(findMake(slug), `manifest entry ${slug} has no make`);
});

test('an unknown make has no logo, so the monogram fallback renders', () => {
  assert.equal(markFileFor('no-such-make'), null);
});
