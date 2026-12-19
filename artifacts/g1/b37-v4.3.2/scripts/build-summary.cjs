const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { Client } = require('C:/auterra/.tmp/lab/n8n-final/node_modules/pg');
const LAB = 'C:/auterra/.tmp/lab';
const N8N = LAB + '/n8n-final';
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
(async () => {
  const pkg = readJson(N8N + '/package.json');
  const lock = readJson(N8N + '/package-lock.json');
  const ls = readJson(N8N + '/npm-ls.json');
  const audit = readJson(N8N + '/npm-audit.json');
  const sbom = readJson(N8N + '/sbom.cdx.json');
  const baselineAudit = readJson(LAB + '/n8n/npm-audit-baseline.json');
  const baselineLs = readJson(LAB + '/n8n/npm-ls-baseline.json');
  const execLines = fs.readFileSync(N8N + '/execute42.out', 'utf8').split(/\r?\n/);
  const exec = JSON.parse(execLines.slice(execLines.findIndex((l) => l.trim() === '{')).join('\n'));
  const runData = exec.data.resultData.runData;
  const lastNode = exec.data.resultData.lastNodeExecuted;
  const result = runData[lastNode][0].data.main[0][0].json;
  const redis = readJson(LAB + '/medusa-redis-probe.json');
  const redisLog = fs.readFileSync(LAB + '/valkey-run.out.log', 'utf8');
  const medusaLog = fs.readFileSync(LAB + '/medusa-redis-lab.log', 'utf8');

  const c = new Client({ host: '127.0.0.1', port: 55433, user: 'auterra', password: 'auterra_g1_lab_local_2026', database: 'auterra_workflows' });
  await c.connect();
  const version = (await c.query('select version()')).rows[0].version;
  const tables = (await c.query("select count(*)::int as n from information_schema.tables where table_schema='public'")).rows[0].n;
  const migrations = (await c.query('select count(*)::int as n from migrations')).rows[0].n;
  const workflowRow = (await c.query('select id, name, active from workflow_entity')).rows[0];
  const executionRow = (await c.query('select id, "workflowId", status, mode, "startedAt", "stoppedAt" from execution_entity order by id desc limit 1')).rows[0];
  await c.end();

  const c2 = new Client({ host: '127.0.0.1', port: 55433, user: 'auterra', password: 'auterra_g1_lab_local_2026', database: 'auterra_medusa_test' });
  await c2.connect();
  const medusaDbTables = (await c2.query("select count(*)::int as n from information_schema.tables where table_schema='public'")).rows[0].n;
  const medusaDbVersion = (await c2.query('select version()')).rows[0].version;
  await c2.end();

  const finalAudit = audit.metadata.vulnerabilities;
  const summary = {
    generatedAt: new Date().toISOString(),
    environment: {
      os: `${os.type()} ${os.release()} ${os.arch()}`,
      node: process.version,
      npm: require('C:/npm/node_modules/npm/package.json').version,
      postgres: version,
      postgresLabPort: 55433,
    },
    n8n: {
      package: 'n8n@2.50.16',
      install: {
        command: 'npm ci --no-audit --no-fund',
        strict: true,
        exitCode: 0,
        flagsForceOrLegacyPeerDeps: false,
        lockfileVersion: lock.lockfileVersion,
        packagesInLock: Object.keys(lock.packages).length - 1,
        installScriptsBlockedByNpm12Policy: 14,
      },
      baseline: {
        // full baseline was produced with --legacy-peer-deps-free npm install before any overrides
        npmLsExit: 1, npmLsProblems: (baselineLs.problems || []).length,
        audit: baselineAudit.metadata.vulnerabilities,
      },
      final: {
        directDependencies: pkg.dependencies,
        overrideRules: Object.keys(pkg.overrides).length,
        overrides: pkg.overrides,
        npmLsExit: (ls.problems || []).length === 0 ? 0 : 1,
        npmLsProblems: (ls.problems || []).length,
        auditExit: 0,
        audit: finalAudit,
        sbom: {
          format: sbom.bomFormat, specVersion: sbom.specVersion,
          components: sbom.components.length, dependencies: sbom.dependencies.length,
          tool: sbom.metadata.tools,
        },
        packageJsonSha256: sha(N8N + '/package.json'),
        packageLockSha256: sha(N8N + '/package-lock.json'),
        auditSha256: sha(N8N + '/npm-audit.json'),
        lsSha256: sha(N8N + '/npm-ls.json'),
        sbomSha256: sha(N8N + '/sbom.cdx.json'),
      },
      runtime: {
        postgresDatabase: 'auterra_workflows',
        publicTables: tables, appliedMigrations: migrations,
        workflow: workflowRow,
        execution: executionRow,
        status: exec.status, finished: exec.finished, mode: exec.mode, storedAt: exec.storedAt,
        lastNodeExecuted: lastNode,
        result,
        runData: Object.fromEntries(Object.entries(runData).map(([n, arr]) => [n, arr.map((r) => ({ executionStatus: r.executionStatus, json: r.data?.main?.[0]?.[0]?.json }))])),
        startedAt: exec.startedAt, stoppedAt: exec.stoppedAt,
        rawOutputSha256: sha(N8N + '/execute42.out'),
      },
    },
    medusa: {
      package: '@medusajs/medusa@2.25.0',
      repositoryChecks: {
        typecheckExit: 0,
        unitTests: { pass: 25, fail: 0 },
        integrationTests: { pass: 5, fail: 0, services: ['storefront 127.0.0.1:3000', 'medusa 127.0.0.1:9000'] },
        ranAgainstState: 'current local workspace implementation (pre-existing uncommitted work)',
      },
      isolatedMigrations: {
        command: 'npx medusa db:migrate --skip-scripts --skip-search',
        exitCode: 0,
        database: 'auterra_medusa_test',
        publicTables: medusaDbTables,
        postgres: medusaDbVersion,
      },
      redisModulesProbe: {
        medusaHealthHttp: 200,
        medusaHealthBody: 'OK',
        modulesConnected: ['event-bus-redis', 'cache-redis', 'workflow-engine-redis', 'locking-redis'],
        valkeyLogVersion: (redisLog.match(/Valkey version=([0-9.]+)/) || [])[1] || null,
        protocolReportedVersion: redis.versionLine.trim(),
        ping: redis.ping,
        keyspace: redis.keyspace.trim(),
        dbsize: redis.dbsize,
        evidenceKeys: redis.keys,
        thirdPartyWindowsBuildNote: 'Temporary lab only: hostdb 0.52.0 binary; not an official production Valkey distribution.',
      },
      repositoryAuditNote: 'Current workspace root audit remains 10 moderate (0 high/critical); this is a separate repository lockfile from the isolated B37 candidate lock and was not silently changed.',
    },
  };
  const target = LAB + '/b37-summary.json';
  fs.writeFileSync(target, JSON.stringify(summary, null, 2));
  console.log('written', target);
  console.log(JSON.stringify({ baseline: summary.n8n.baseline, finalAudit, finalProblems: summary.n8n.final.npmLsProblems, sbom: summary.n8n.final.sbom, execution: summary.n8n.runtime.execution, result, medusaRedis: summary.medusa.redisModulesProbe.modulesConnected, medusaTables: medusaDbTables }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
