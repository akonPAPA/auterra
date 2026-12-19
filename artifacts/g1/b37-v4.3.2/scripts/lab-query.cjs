const { Client } = require('pg');
(async()=>{
const c=new Client({host:'127.0.0.1',port:55433,user:'auterra',password:'auterra_g1_lab_local_2026',database:'auterra_workflows'});
await c.connect();
const v=await c.query('select version()');
console.log(v.rows[0].version);
const t=await c.query("select count(*)::int as tables from information_schema.tables where table_schema='public'");
const m=await c.query("select count(*)::int as migrations from migrations");
console.log('tables',t.rows[0].tables,'migrations',m.rows[0].migrations);
const w=await c.query('select id, name, active from workflow_entity');
console.log(w.rows);
const cols=await c.query("select column_name from information_schema.columns where table_name='execution_entity' order by ordinal_position");
console.log(cols.rows.map(r=>r.column_name).join(','));
const e=await c.query('select id, "workflowId", status, mode, "startedAt", "stoppedAt" from execution_entity order by id desc limit 3');
console.log(e.rows);
await c.end();
})().catch(e=>{console.error(e);process.exit(1)});
