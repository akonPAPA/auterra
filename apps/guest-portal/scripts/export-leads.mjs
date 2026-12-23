#!/usr/bin/env node
// Export guest leads to CSV for authorized AUTERRA staff.
// Usage: node scripts/export-leads.mjs [--out path/to/leads.csv]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CSV_COLUMNS, leadsToCsv } from '../src/export.mjs';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
let outPath = join(appRoot, 'data', 'leads-export.csv');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') {
    outPath = args[++i];
    if (!outPath) {
      console.error('Укажите путь после --out');
      process.exit(2);
    }
  } else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Использование: node scripts/export-leads.mjs [--out путь/к/leads.csv]');
    process.exit(0);
  } else {
    console.error('Неизвестный аргумент:', args[i]);
    process.exit(2);
  }
}

const dbPath = process.env.GUEST_PORTAL_DB || join(appRoot, 'data', 'leads.sqlite');
if (!existsSync(dbPath)) {
  console.error('База заявок ещё не создана:', dbPath);
  console.error('Запустите портал и отправьте первую заявку, затем повторите экспорт.');
  process.exit(1);
}

let rows;
const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  rows = db.prepare(`SELECT ${CSV_COLUMNS.join(', ')} FROM guest_leads ORDER BY created_at DESC, rowid DESC`).all();
} finally {
  db.close();
}

const target = resolve(outPath);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, leadsToCsv(rows), 'utf8');

console.log(`Экспортировано заявок: ${rows.length}`);
console.log(`CSV сохранён: ${target}`);
console.log('Файл содержит персональные данные — не отправляйте его в Git и мессенджеры.');
