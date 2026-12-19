import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
const urls = [
  'https://github.com/confluentinc/confluent-kafka-javascript/releases/download/v1.9.1/confluent-kafka-javascript-v1.9.1-node-v137-win32-unknown-x64.tar.gz',
  'https://github.com/confluentinc/confluent-kafka-javascript/releases/download/v1.9.1/confluent-kafka-javascript-v1.9.1-node-v137-win32-x64.tar.gz',
  'https://github.com/confluentinc/confluent-kafka-javascript/releases/download/v1.9.1/confluent-kafka-javascript-v1.9.1-node-v127-win32-x64.tar.gz',
];
for (const u of urls) {
  try {
    const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } });
    console.log(r.status, u, r.headers.get('content-type'), r.headers.get('content-length'));
    if (r.ok && Number(r.headers.get('content-length')) > 1000000) {
      const out = 'C:/auterra/.work/kafka-prebuild.tar.gz';
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(out));
      console.log('saved', fs.statSync(out).size);
      break;
    }
  } catch (e) { console.log('ERR', String(e)); }
}
