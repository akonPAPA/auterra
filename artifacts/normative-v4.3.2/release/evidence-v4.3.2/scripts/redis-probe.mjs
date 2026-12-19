// Probe the temporary Redis-compatible server for the Medusa runtime test.
import Redis from 'ioredis';
import fs from 'node:fs';

const url = process.argv[2] || 'redis://127.0.0.1:56379';
const out = process.argv[3] || 'C:/auterra/.tmp/lab/medusa-redis-probe.json';
const redis = new Redis(url, { lazyConnect: true, connectTimeout: 3000, maxRetriesPerRequest: 2, retryStrategy: (times) => times > 10 ? null : Math.min(times * 100, 500) });
try {
  await redis.connect();
  const ping = await redis.ping();
  const server = await redis.info('server');
  const versionLine = server.split('\n').find((l) => l.startsWith('redis_version:')) || '';
  const modeLine = server.split('\n').find((l) => l.startsWith('server_mode:')) || '';
  const keyspace = await redis.info('keyspace');
  const dbsize = await redis.dbsize();
  const keys = (await redis.keys('*')).slice(0, 100);
  const sample = {};
  for (const key of ['bull:medusa-workflows:meta', 'bull:medusa-events:meta', 'bull:medusa-workflows-jobs:meta', 'bull:event-bus:meta']) {
    try { sample[key] = await redis.get(key); } catch { /* best effort */ }
  }
  const result = { timestamp: new Date().toISOString(), url, ping, versionLine, modeLine, dbsize, keys, keyspace, sample };
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ping, versionLine, modeLine, dbsize, keysCount: keys.length }));
  redis.disconnect();
  process.exit(0);
} catch (e) {
  console.error('REDIS_PROBE_ERROR', String(e));
  try { redis.disconnect(); } catch {}
  process.exit(1);
}
