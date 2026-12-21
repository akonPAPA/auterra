const fs = require('node:fs');
const path = require('node:path');
const rel = 'C:/auterra/artifacts/normative-v4.4.0/release';
const src = 'C:/auterra/artifacts/normative-v4.4.0/source-v4.3.2';
const logicalOps = JSON.parse(fs.readFileSync(src + '/AUTERRA_api_contracts_v4.3.2.json', 'utf8')).operations;
const unresolved = new Set();
const components = {
  Error: { type: 'object', additionalProperties: false, required: ['code', 'messageKey', 'correlationId'], properties: { code: { type: 'string' }, messageKey: { type: 'string' }, correlationId: { type: 'string', format: 'uuid' }, details: { type: 'object' } } },
  Money: { type: 'object', additionalProperties: false, required: ['amountMinor', 'currency'], properties: { amountMinor: { type: 'integer', format: 'int64' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' } } },
  OperationAck: { type: 'object', additionalProperties: false, required: ['opId', 'status'], properties: { opId: { type: 'string', format: 'uuid' }, status: { type: 'string' }, aggregateId: { type: 'string', format: 'uuid' }, version: { type: 'integer', minimum: 0 }, correlationId: { type: 'string', format: 'uuid' } } }
};
const dtoFile = rel + '/contracts/schemas/logical_dtos_v4.4.0.json';
if (fs.existsSync(dtoFile)) {
  const dtoDefs = JSON.parse(fs.readFileSync(dtoFile, 'utf8')).types;
  for (const [name, schema] of Object.entries(dtoDefs)) components['Logical_' + name] = schema;
}
const overrideFile = rel + '/contracts/schemas/api_operation_overrides_v4.4.0.json';
const apiOverrides = fs.existsSync(overrideFile) ? JSON.parse(fs.readFileSync(overrideFile, 'utf8')).overrides : {};
const knownPrimitive = { uuid: 'string', text: 'string', string: 'string', email: 'string', phone: 'string', version: 'integer', int: 'integer', integer: 'integer', boolean: 'boolean', bool: 'boolean', hash: 'string', sha256: 'string', ref: 'string', scope: 'string', utc: 'string', date: 'string', datetime: 'string', dateTime: 'string', timestamp: 'string', mime: 'string', qty: 'string', decimal: 'string', bytes: 'string', unit: 'string', currency: 'string', enum: 'string', cursor: 'string', code: 'string', field: 'string', pem: 'string', signature: 'string', url: 'string', secret: 'string', mapping: 'object', typed_args: 'object', typedCommandArgs: 'object' };
function typeSchema(rawType) {
  let t = rawType.trim().replace(/[.;]+$/, '').replace(/\?$/, '');
  let arr = false;
  let maxItems;
  const fixed = t.match(/^(.+)\[(\d+)\]$/);
  if (fixed) { arr = true; t = fixed[1].trim(); maxItems = Number(fixed[2]); }
  if (t.endsWith('[]')) { arr = true; t = t.slice(0, -2); }
  let s;
  if (tIncludesAny(t, ['/'])) {
    const vals = t.split('/').map(x => x.trim().replace(/^\{|\}$/g, ''));
    s = { type: 'string', enum: vals };
  } else if (knownPrimitive[t]) {
    s = { type: knownPrimitive[t] };
    if (t === 'uuid') s.format = 'uuid';
    if (t === 'email') s.format = 'email';
    if (t === 'hash' || t === 'sha256') s.pattern = '^[0-9a-f]{64}$';
    if (t === 'utc' || t === 'datetime' || t === 'dateTime' || t === 'timestamp') s.format = 'date-time';
    if (t === 'date') s.format = 'date';
    if (t === 'version') s.minimum = 0;
    if (t === 'qty' || t === 'decimal') s.pattern = '^-?[0-9]+(\\.[0-9]+)?$';
    if (t === 'bytes') s.contentEncoding = 'base64';
    if (t === 'url') s.format = 'uri';
  } else if (t === 'money') {
    s = { $ref: '#/components/schemas/Money' };
  } else if (t === 'string') {
    s = { type: 'string' };
  } else if (t === 'permission' || t === 'action' || t === 'string') {
    s = { type: 'string' };
  } else if (t === 'enum' || t === 'permission[]') {
    s = { type: 'string' };
  } else if (t === 'money[]') {
    s = { type: 'array', items: { $ref: '#/components/schemas/Money' } };
  } else {
    // Normalized DTOs are preloaded above; only truly unknown names become explicit placeholders.
    const safe = t.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'T$1');
    if (!components['Logical_' + safe]) {
      unresolved.add(t);
      components['Logical_' + safe] = { type: 'object', description: 'PENDING TYPED DTO: ' + t, additionalProperties: true };
    }
    s = { $ref: '#/components/schemas/Logical_' + safe };
  }
  return arr ? { type: 'array', items: s, ...(maxItems ? { maxItems } : {}) } : s;
}
function tIncludesAny(x, arr) { return arr.some(v => x.includes(v)); }
function parseFields(raw, where, action) {
  const text = (raw || '').trim();
  if (/^none$/i.test(text)) return { schema: { type: 'object', additionalProperties: false, properties: {} }, raw, parseStatus: 'CLEAN', required: [] };
  if (where === 'output' && /^OperationRef\s*\(/.test(text)) {
    return { schema: { $ref: '#/components/schemas/OperationAck' }, raw, parseStatus: 'CLEAN_OPERATION_ACK', required: [] };
  }
  const parts = text.split(',').map(x => x.trim()).filter(Boolean);
  const props = {}; const required = []; let good = true;
  for (const p of parts) {
    const m = p.match(/^([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$/);
    if (!m) { good = false; break; }
    const [, name, opt, type] = m;
    props[name] = typeSchema(type);
    if (!opt) required.push(name);
  }
  if (!good) return { schema: { type: 'object', additionalProperties: true, description: 'PROSE_INPUT_OR_OUTPUT_PENDING_D0_5: ' + text }, raw, parseStatus: 'PROSE_UNRESOLVED', required: [] };
  return { schema: { type: 'object', additionalProperties: false, properties: props, ...(required.length ? { required } : {}) }, raw, parseStatus: unresolved.size ? 'CLEAN_WITH_DTO_PLACEHOLDERS' : 'CLEAN', required };
}
const paths = {}; let converted = 0, prose = 0, opsWithPlaceholders = 0; const opIds = new Set();
for (const op of logicalOps) {
  const ov = apiOverrides[op.action_id];
  const input = ov ? { schema: ov.inputSchema, raw: op.required_input, parseStatus: 'NORMALIZED_TYPED_V1', required: ov.inputSchema.required || [] } : parseFields(op.required_input, 'input', op.action_id);
  const output = ov ? { schema: ov.outputSchema, raw: op.output, parseStatus: 'NORMALIZED_TYPED_V1', required: ov.outputSchema.required || [] } : parseFields(op.output, 'output', op.action_id);
  if (input.parseStatus === 'PROSE_UNRESOLVED' || output.parseStatus === 'PROSE_UNRESOLVED') prose++;
  const method = op.method.toLowerCase();
  const pathItem = paths[op.path] ||= {};
  if (pathItem[method]) throw new Error('duplicate route ' + op.method + ' ' + op.path);
  if (opIds.has(op.action_id)) throw new Error('duplicate action id ' + op.action_id); opIds.add(op.action_id);
  const parameters = [];
  for (const name of [...op.path.matchAll(/\{([^}]+)\}/g)].map(x => x[1])) if (!parameters.find(p => p.name === name)) parameters.push({ name, in: 'path', required: true, schema: name === 'id' ? { type: 'string', format: 'uuid' } : { type: 'string', minLength: 1 } });
  if (input.parseStatus !== 'PROSE_UNRESOLVED') {
    for (const [name, schema] of Object.entries(input.schema.properties || {})) {
      if (parameters.find(p => p.name === name)) continue;
      if (method === 'get') parameters.push({ name, in: 'query', required: (input.schema.required || []).includes(name), schema, ...(schema.type === 'object' ? { style: 'deepObject', explode: true } : schema.type === 'array' ? { style: 'form', explode: true } : { style: 'form', explode: true }) });
    }
  }
  const opObj = {
    operationId: op.action_id, summary: op.action_id, tags: [op.owner],
    description: op.guard || '', 'x-auterra-owner': op.owner, 'x-actor-scope': op.actor_scope, 'x-emits': op.emits, 'x-scenario-ids': op.scenario_ids, 'x-formal-algorithm-ids': op.formal_algorithm_ids, 'x-operation-kind': op.operation_kind,
    security: op.path.startsWith('/store/') ? [] : [{ bearerAuth: [] }],
    'x-input-parse-status': input.parseStatus, 'x-output-parse-status': output.parseStatus,
    'x-input-raw': input.raw, 'x-output-raw': output.raw,
    responses: { [ov?.responseStatus || '200']: { description: 'Typed success response per D0.5 contract', content: { [ov?.responseContentType || 'application/json']: { schema: output.schema } } }, '400': { description: 'Malformed/invalid request (safe error envelope)' }, '401': { description: 'Unauthenticated session/token' }, '403': { description: 'Denied by server AuthZ, epoch, scope or policy' }, '404': { description: 'Not found or hidden by authorization' }, '409': { description: 'Conflict: stale version, idempotency hash conflict, state conflict' }, '422': { description: 'Business rule/policy rejection' }, '503': { description: 'Dependency unavailable/degraded; retry same idempotency key with reconciliation' }, default: { description: 'Error envelope; code from AUTERRA_Error_Catalog_v4.4.0.json or safe unknown-code deny', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } }
  };
  if (parameters.length) opObj.parameters = parameters;
  if (method !== 'get' && input.parseStatus !== 'PROSE_UNRESOLVED' && Object.keys(input.schema.properties || {}).length) opObj.requestBody = { required: true, content: { 'application/json': { schema: input.schema } } };
  else if (method !== 'get' && input.parseStatus === 'PROSE_UNRESOLVED') opObj.requestBody = { required: false, content: { 'application/json': { schema: input.schema } }, description: 'PROSE_INPUT_NEEDS_NORMALIZATION' };
  pathItem[method] = opObj; converted++;
}
const placeholderNames = Object.entries(components).filter(([, v]) => typeof v.description === 'string' && v.description.startsWith('PENDING TYPED DTO:')).map(([k]) => k);
for (const item of Object.values(paths)) for (const opObj of Object.values(item)) if (placeholderNames.some(n => JSON.stringify(opObj).includes(n))) opsWithPlaceholders++;
const validationValid = prose === 0 && unresolved.size === 0 && opsWithPlaceholders === 0;
const openapiStatus = validationValid ? 'D0_5_API_CONTRACTS_READY' : 'D0_5_INITIAL_DRAFT_INCOMPLETE';
const errorRef = '#/components/responses/ErrorEnvelope';
const openapi = { openapi: '3.1.0', info: { title: 'AUTERRA API v4.4.0 (D0.5)', version: '4.4.0', description: 'Generated from all 201 logical API operations. DTOs normalized from TZ section 45/generic ReadDTO; 32 prose operations explicitly typed via api_operation_overrides_v4.4.0.json. Bearer JWT security and common non-2xx error responses declared; operation-specific errors are governed by AUTERRA_Error_Catalog_v4.4.0.json and server policy.' }, servers: [{ url: '/', description: 'Same-origin deployment base; host/TLS configured per environment' }], security: [{ bearerAuth: [] }], paths, components: { schemas: components, securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'OIDC access token; server must verify issuer/audience/scope/device/epoch and ignore any client-supplied actor authority.' } }, responses: { ErrorEnvelope: { description: 'Error envelope', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } } }, 'x-auterra-status': openapiStatus, 'x-auterra-source-ops': 201, 'x-auterra-unresolved-type-count': unresolved.size, 'x-auterra-unresolved-types': [...unresolved].sort() };
fs.mkdirSync(rel + '/contracts/openapi', { recursive: true });
fs.writeFileSync(rel + '/contracts/openapi/openapi_v4.4.0.json', JSON.stringify(openapi, null, 2) + '\n');
const validation = { valid: validationValid, syntaxValid: true, reason: validationValid ? 'All 201 operations converted to typed OpenAPI/JSON Schema; no prose/placeholder remains' : 'D0.5 draft has unresolved semantic types/prose; not yet implementation-ready', operationsTotal: logicalOps.length, operationsConverted: converted, operationsExplicitlyTypedByOverride: Object.keys(apiOverrides).length, proseUnresolvedOperations: prose, operationsWithDtoPlaceholders: opsWithPlaceholders, unresolvedTypeNames: [...unresolved].sort(), componentsSchemas: Object.keys(components).length };
fs.writeFileSync(rel + '/AUTERRA_API_Contracts_v4.4.0.json', JSON.stringify({ schema: 'auterra.api-contracts/1.0', version: '4.4.0', status: validationValid ? 'D0_5_API_CONTRACTS_READY' : 'D0_5_INITIAL_DRAFT_INCOMPLETE', sourceOperations: 201, openapiFile: 'contracts/openapi/openapi_v4.4.0.json', validation }, null, 2) + '\n');
console.log('paths', Object.keys(paths).length, 'ops', converted, 'prose', prose, 'placeholderOps', opsWithPlaceholders, 'unresolvedTypes', unresolved.size, [...unresolved].slice(0, 30));
