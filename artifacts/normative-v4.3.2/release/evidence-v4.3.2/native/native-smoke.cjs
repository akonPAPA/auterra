// Smoke-test the native capability that n8n could exercise on this Windows host.
const results = [];
async function check(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true, detail }); }
  catch (e) { results.push({ name, ok: false, error: String(e && e.message || e) }); }
}
(async () => {
  const cwd = process.cwd();
  await check('sqlite3', () => new Promise((resolve, reject) => {
    const sqlite3 = require('sqlite3').verbose();
    const db = new sqlite3.Database(':memory:');
    db.serialize(() => {
      db.run('create table t (id integer, v text)');
      db.run("insert into t values (42, 'ok')");
      db.get('select id, v from t where id=42', (err, row) => { db.close(); if (err) reject(err); else resolve(row); });
    });
  }));
  await check('isolated-vm', () => {
    const ivm = require('isolated-vm');
    const isolate = new ivm.Isolate({ memoryLimit: 16 });
    const context = isolate.createContextSync();
    const value = isolate.compileScriptSync('40 + 2').runSync(context);
    isolate.dispose();
    return value;
  });
  await check('@parcel/watcher', () => { const m = require('@parcel/watcher'); return { exports: Object.keys(m).slice(0, 8) }; });
  await check('msgpackr-extract', () => { const m = require('msgpackr-extract'); return { exports: Object.keys(m).slice(0, 10) }; });
  await check('@sentry/node-cpu-profiler', () => { const m = require('@sentry/node-cpu-profiler'); return Object.keys(m).slice(0, 8); });
  await check('@sentry/node-native-stacktrace', () => { const m = require('@sentry/node-native-stacktrace'); return Object.keys(m).slice(0, 8); });
  await check('oracledb', () => { const m = require('oracledb'); return { version: m.versionString }; });
  await check('protobufjs', () => { const m = require('protobufjs'); return { version: m.util && m.util.Long ? 'loaded' : 'loaded', keys: Object.keys(m).slice(0, 5) }; });
  await check('ssh2', () => { const m = require('ssh2'); return { exports: Object.keys(m).slice(0, 8) }; });
  await check('cpu-features', () => { const m = require('cpu-features'); return { exports: Object.keys(m) }; });
  await check('@confluentinc/kafka-javascript', () => { const m = require('@confluentinc/kafka-javascript'); return { exports: Object.keys(m).slice(0, 8) }; });
  console.log(JSON.stringify({ cwd, node: process.version, results }, null, 2));
  require('node:fs').writeFileSync('C:/auterra/.work/native-smoke.json', JSON.stringify({ cwd, node: process.version, results }, null, 2));
})();
