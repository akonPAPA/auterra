import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLeadStore } from '../src/lead-store.mjs';
import { csvCell, leadsToCsv } from '../src/export.mjs';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));

test('CSV cells are quoted, escaped and protected from spreadsheet formulas', () => {
  assert.equal(csvCell('simple'), '"simple"');
  assert.equal(csvCell('a "quote"'), '"a ""quote"""');
  assert.equal(csvCell('=HYPERLINK("http://evil")'), '"\'=HYPERLINK(""http://evil"")"');
  assert.equal(csvCell('+77011234567'), '"\'+77011234567"');
  assert.equal(csvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(csvCell(null), '""');
});

test('CSV export includes BOM, header and all leads', () => {
  const csv = leadsToCsv([{ id: 'x', created_at: 't', email: 'a@b.kz', company: 'ТОО «А»', position: 'Директор', phone: '+7701', consent_at: 't' }]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /"id","created_at","email"/);
  assert.ok(lines[1].includes('"\'+7701"'));
  assert.match(lines[1], /"ТОО «А»"/);
});

test('export CLI writes a UTF-8 CSV and fails cleanly without a database', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'auterra-guest-portal-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'leads.sqlite');
  const store = openLeadStore(dbPath);
  store.createLead({ email: 'secret.person@example.kz', company: 'ТОО «Секрет»', position: 'Директор', phone: '+77015550000', consent: true }, new Date('2026-12-21T06:00:00Z'));
  store.close();

  const outPath = join(dir, 'exports', 'leads.csv');
  // Inherit/ignore stdio: the Windows sandbox cannot create pipe-backed child processes.
  const run = spawnSync(process.execPath, [join(appRoot, 'scripts', 'export-leads.mjs'), '--out', outPath], { env: { ...process.env, GUEST_PORTAL_DB: dbPath }, stdio: 'ignore' });
  assert.equal(run.status, 0, 'export CLI should exit 0');
  const csv = readFileSync(outPath, 'utf8');
  assert.ok(csv.startsWith('\uFEFF"id"'));
  assert.match(csv, /secret\.person@example\.kz/);
  assert.match(csv, /ТОО «Секрет»/);
  assert.ok(csv.includes('"\'+77015550000"'));

  const missing = spawnSync(process.execPath, [join(appRoot, 'scripts', 'export-leads.mjs'), '--out', join(dir, 'should-not-exist.csv')], { env: { ...process.env, GUEST_PORTAL_DB: join(dir, 'missing.sqlite') }, stdio: 'ignore' });
  assert.equal(missing.status, 1);
  assert.equal(existsSync(join(dir, 'should-not-exist.csv')), false);
});
