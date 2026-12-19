import json, re, pathlib, collections
O=pathlib.Path(__file__).parent; S=O.parent/'v43'; V='4.3.1'
def read(n): return json.loads((S/f'AUTERRA_{n}_v4.3.json').read_text())
def save(n,d):
 d['version']=V
 (O/f'AUTERRA_{n}_v{V}.json').write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n')
def link(o,k,v): o[k]=sorted(set(o.get(k,[])+list(v)))
issues=json.loads((O.parent/'g1-final/AUTERRA_v4.3_PreG2_Findings.json').read_text())['issues']
A=read('formal_algorithms'); a={x['id']:x for x in A['algorithms']}; SC=read('scenarios'); T=read('backlog'); t={x['id']:x for x in T['tasks']}; F=read('state_machines'); f={x['aggregate']:x for x in F['aggregates']}; P=read('api_contracts'); p={x['action_id']:x for x in P['operations']}
mapping='02;01 02;01 02 13;02;02;03 21;05 03;05 06;05 10;05;06;06 10;06 10;04;08;09;13 15;14;14 13 25;16;17;18;19;20 01;20;21 03;23;24;25;22 18;02 01;24;11 05;19;02;20;24 17 11'.split(';')
api_map=['OP_RECONCILE EVENT_DELIVERY','APPROVAL_DECIDE ORDER_CREATE','ACCESS_REVOKE AI_TOOL WORKFLOW_STEP','ORDER_CREATE PAYMENT_INITIATE','EVENT_DELIVERY','ERP_DELTA OP_RECONCILE','RESERVE_EXTEND OP_RECONCILE','ORDER_CANCEL REFUND_REQUEST','ORDER_READ FIN_REPORT','ORDER_CREATE ORDER_READ','PAYMENT_CALLBACK PAYMENT_STATUS REFUND_REQUEST','CREDIT_PREVIEW ORDER_CREATE','FIN_ALLOCATE REFUND_REQUEST','QUOTE_CREATE QUOTE_ACCEPT QUOTE_REPRICE','COUNT_SESSION_REVIEW TRANSFER_CREATE','DEMAND_BATCH DEMAND_REVIEW','AI_TOOL AI_MODE TASK_PROPOSE_ASSIGN','MEMORY_VIEW DOCUMENT_SEARCH DOCUMENT_REVOKE','SESSION_SYNC AI_TOOL','METRIC_DRAFT METRIC_PREVIEW METRIC_PUBLISH METRIC_QUERY','WORKFLOW_PUBLISH WORKFLOW_STEP WORKFLOW_REPLAY','CHANNEL_BIND CHANNEL_UNLINK EVENT_DELIVERY','FLEET_POSITION_INGEST FLEET_LIVE','VPN_REVOKE DEVICE_REVOKE','EXPORT_TOKEN EXPORT_DOWNLOAD CATALOG_PART_SEARCH','IMPORT_APPROVE ERP_DELTA','BACKUP_STATUS RELEASE_TRANSITION','CAPABILITY_ACTIVATE','AI_RUN_START AI_RUN_STATUS','AUDIO_REVIEW_STAGE VIDEO_EVIDENCE_REQUEST CHANNEL_INTAKE','ACCESS_ME APPROVAL_DECIDE','CAPABILITY_ACTIVATE RELEASE_TRANSITION','STORE_CHECKOUT','FLEET_LIVE DELIVERY_ROUTE_READ','PAYMENT_CALLBACK OP_STATUS EVENT_DELIVERY','DEVICE_POLICY_ACK WEB_EXCEPTION_DECIDE FILE_INTAKE_TRANSITION','CAPABILITY_ACTIVATE RELEASE_TRANSITION']
for i,issue in enumerate(issues):
 ids=['A'+x for x in mapping[i].split()]; sid=f'SC{137+i}'; issue.update(status='DESIGN_RESOLVED_IMPLEMENTATION_PENDING' if i!=36 else 'SCA_LOCK_PASS_N8N_PEER_FAIL_RUNTIME_GATED',scenario_id=sid,algorithm_ids=ids,architecture_contract='AUTERRA_Architecture_Freeze_v4.3.1.md')
 old=[x for x in SC['scenarios'] if set(ids)&set(x.get('formal_algorithm_ids',[]))]; functions=sorted(set(y for x in old for y in x['function_ids']))
 ts=sorted(set(y for x in ids for y in a[x]['task_ids'])); issue['task_ids']=ts
 ops=api_map[i].split(); issue['action_ids']=ops
 sc=dict(id=sid,title=f"{issue['id']} — {issue['source']}",function_ids=functions,task_ids=ts,formal_algorithm_ids=ids,preconditions='Fixture tenant with scoped actor, current policy and revision; external effect simulated unless native sandbox qualified.',steps='1. Prepare authoritative fixture and scope. 2. Invoke listed action and persist intent/evidence under normative transaction. 3. Observe exact allowed result using contract: '+issue['proposed_contract']+' 4. Repeat with same key, inspect ledger/audit/outbox and compare authoritative state.',exception_and_concurrency='Run negative, stale/revoked and restart/crash cases where applicable; independently execute: '+issue['acceptance']+'; no unauthorized mutation; unknown remains pending; reconcile with authoritative evidence.',acceptance=issue['acceptance'],action_ids=ops,finding_id=issue['id'],test_status='NOT_EXECUTED')
 SC['scenarios'].append(sc)
 for aid in ids:
  x=a[aid];link(x,'scenario_ids',[sid]);x.setdefault('v431_requirements',[]).append({'id':issue['id'],'contract':issue['proposed_contract'],'acceptance':issue['acceptance']})
 for tid in ts:
  x=t[tid];link(x,'scenario_ids',[sid]);x.setdefault('freeze_acceptance',[]).append({'finding':issue['id'],'scenario':sid,'contract':issue['proposed_contract'],'test':issue['acceptance']})
 for op in ops:
  x=p[op];link(x,'scenario_ids',[sid]);x.setdefault('v431_constraints',[]).append(issue['proposed_contract'])
 for x in f.values():
  if set(ids)&set(x['formal_algorithm_ids']): link(x,'scenario_ids',[sid])
def edge(src,act,dst,guard,event=None):
 return dict(from_states=src.split(),action=act,to_states=dst.split(),guard=guard,event=event or 'state.'+act)
def replace(name,states,initial,terminal,edges,owner=None,alg=None):
 if name in f: x=f[name]
 else:
  x=dict(aggregate=name,owner=owner,formal_algorithm_ids=alg,scenario_ids=sorted(set(s for z in alg for s in a[z]['scenario_ids']))); F['aggregates'].append(x);f[name]=x
  for z in alg:link(a[z],'aggregate_names',[name])
 x.update(states=states.split(),initial=initial,terminal=terminal.split(),transitions=edges)
replace('reservation','NOT_REQUESTED PENDING CONFIRMED PARTIAL_AWAIT_CONSENT PARTIAL EXTEND_PENDING RELEASE_PENDING RELEASED EXPIRED REJECTED UNKNOWN','NOT_REQUESTED','RELEASED EXPIRED REJECTED',[
 edge('NOT_REQUESTED','request','PENDING','T1 quote accepted, native op RESERVE'),
 edge('PENDING','reserve_full','CONFIRMED','matching RESERVE receipt exact qty'),
 edge('PENDING','reserve_partial','PARTIAL_AWAIT_CONSENT','matching RESERVE receipt 0<qty<requested'),
 edge('PENDING','reserve_reject','REJECTED','matching definitive no hold'),
 edge('PARTIAL_AWAIT_CONSENT','consent','PARTIAL','customer exact revised quote, current hold'),
 edge('PARTIAL_AWAIT_CONSENT','decline','RELEASE_PENDING','release exact held qty'),
 edge('CONFIRMED PARTIAL','extend','EXTEND_PENDING','new immutable EXTEND op; store prior stable state'),
 edge('EXTEND_PENDING','extend_result','CONFIRMED PARTIAL','matching receipt; restore prior stable state on reject'),
 edge('CONFIRMED PARTIAL PARTIAL_AWAIT_CONSENT','release','RELEASE_PENDING','approved cancellation or unpaid expiry; only held/unconsumed; store prior'),
 edge('RELEASE_PENDING','release_confirm','RELEASED EXPIRED','matching RELEASE receipt; EXPIRED only timer reason'),
 edge('RELEASE_PENDING','release_reject','CONFIRMED PARTIAL PARTIAL_AWAIT_CONSENT','matching definitive no-effect; prior stable state'),
 edge('PENDING EXTEND_PENDING RELEASE_PENDING','ambiguous','UNKNOWN','persist exact kind/op/prior/hash'),
 edge('UNKNOWN','reconcile_reserve','CONFIRMED PARTIAL_AWAIT_CONSENT REJECTED','kind RESERVE only; exact native evidence decides'),
 edge('UNKNOWN','reconcile_extend','CONFIRMED PARTIAL','kind EXTEND only; prior + exact native evidence'),
 edge('UNKNOWN','reconcile_release','RELEASED EXPIRED CONFIRMED PARTIAL PARTIAL_AWAIT_CONSENT','kind RELEASE only; definitive result vs prior')])
pay='NOT_REQUIRED PENDING PARTIALLY_VERIFIED VERIFIED REFUND_PENDING REFUNDED UNKNOWN DISPUTED'
replace('payment_axis',pay,'NOT_REQUIRED','',[edge(pay,'derive_snapshot',pay,'projection only: ledger + attempt/refund/dispute evidence; precedence DISPUTED>UNKNOWN>REFUND_PENDING>REFUNDED(if all net allocated refunded)>VERIFIED>PARTIALLY_VERIFIED>PENDING>NOT_REQUIRED; individual axes retained')])
replace('payment_attempt','NEW PENDING UNKNOWN CAPTURED REJECTED','NEW','CAPTURED REJECTED',[edge('NEW','initiate','PENDING','unique intent'),edge('PENDING','ambiguous','UNKNOWN','provider timeout'),edge('PENDING UNKNOWN','capture','CAPTURED','verified exact capture ledger'),edge('PENDING UNKNOWN','reject','REJECTED','definitive no-effect'),edge('REJECTED','late_capture','CAPTURED','verified late evidence; discrepancy; ledger dedup')],'payments',['A06'])
replace('refund_operation','REQUESTED APPROVED PENDING UNKNOWN REFUNDED REJECTED','REQUESTED','REFUNDED REJECTED',[edge('REQUESTED','approve','APPROVED','entitlement hold + independent approval'),edge('APPROVED','dispatch','PENDING','T3 permit'),edge('PENDING','ambiguous','UNKNOWN','no blind retry'),edge('PENDING UNKNOWN REJECTED','verified_refund','REFUNDED','exact provider receipt and original allocation; late discrepancy'),edge('PENDING UNKNOWN','reject','REJECTED','definitive no effect; release entitlement')],'payments',['A06','A10'])
replace('financial_closure','OPEN PENDING_RECONCILIATION SETTLED DISPUTED','OPEN','',[edge('OPEN PENDING_RECONCILIATION SETTLED DISPUTED','derive','OPEN PENDING_RECONCILIATION SETTLED DISPUTED','only verified ledger and native receivable; SETTLED zero debt, no unknown/dispute/pending')],'finance',['A06','A10'])
replace('cancellation_plan','REQUESTED APPROVAL_PENDING APPROVED COMPENSATING UNKNOWN COMPLETED REJECTED','REQUESTED','COMPLETED REJECTED',[edge('REQUESTED','freeze','APPROVAL_PENDING','freeze shipment permits; exact unconsumed qty; settlement plan'),edge('APPROVAL_PENDING','approve','APPROVED','independent current plan hash'),edge('APPROVAL_PENDING','reject','REJECTED','retain hold; operational review'),edge('APPROVED','start','COMPENSATING','T1 durable compensation intents'),edge('COMPENSATING','ambiguous','UNKNOWN','external uncertain; retain protection'),edge('UNKNOWN','reconcile','COMPENSATING','exact receipt/status'),edge('COMPENSATING','finish','COMPLETED','native release verified and refund disposition durable, no ambiguous hold')],'sales',['A05','A06'])
for tr in f['external_operation']['transitions']:
 if tr['action']=='permit_send':tr['guard']='T3 lock current epoch, durable lease/fence, commit before network'
 if tr['action']=='definitive_reject':tr['guard']='exact definitive no-effect proof or revoked before any permit'
f['external_operation']['transitions'] += [edge('IN_FLIGHT','lease_expired','UNKNOWN','never evidence of no-effect'),edge('RECONCILING','retry_proven','READY','definitive no-effect or proven same native UUID idempotency')]
for tr in f['approval']['transitions']:
 if tr['action']=='consume':tr['guard']='T1 atomic same Core DB approval+epoch+command+outbox exact hash; rollback releases'
for tr in f['outbox_delivery']['transitions']:
 if tr['action']=='ack':tr['guard']='current fenced lease, durable consumer inbox+effect/intent receipt; not native success'
 if tr['action']=='claim':tr['guard']='READY/RETRY due or expired LEASED; new token; no reissue of native effect'
for tr in f['order_commercial']['transitions']:
 if tr['action']=='complete':tr['guard']='verified fulfillment; financial closure independent incl authorized credit/COD'
 if tr['action']=='confirm_cancel':tr['guard']='cancellation_plan COMPLETED; not claim financial settled'
for op,inp,out,guard in [
 ('ORDER_CREATE','quote_id,quote_revision,lines,customer_consent,idempotency_key','202 intent_id,order_id,status_url','T1 exact quote; no confirmation without native receipt'),
 ('PAYMENT_CALLBACK','raw signed bytes + provider headers','durable inbox receipt','verify before parse; unique provider event; separate capture/refund/chargeback ledger'),
 ('FLEET_POSITION_INGEST','tracker_id,binding_epoch,boot_id,seq,fix_at,lat,lon,accuracy','accepted/history/quarantined','received_at server; no caller timestamp; verify binding, finite coordinates, policy skew'),
 ('AI_TOOL','ticket,typed_args,run_id,step_id','durable intent or scoped result','exact bound hash/epoch/nonce; no arbitrary tool; corporate sync mandatory'),
 ('METRIC_QUERY','metric_revision, typed_parameters','scoped value,unit,currency,timezone,null_reason','closed AST and scope before aggregation'),
 ('EXPORT_DOWNLOAD','one_time_token','scoped file stream','consume token atomically before stream; approved reissue only'),
 ('OP_RECONCILE','op_id,kind,source_generation,evidence','typed operation state','exact UUID/hash/target; unknown no blind retry'),
 ('CAPABILITY_ACTIVATE','capability_id,evidence_manifest,policy_revisions','activation decision','all proof/signoff/deps/current expiry; fail closed')]:
 p[op].update(required_input=inp,output=out,guard=guard)
for aid,owner,method,path,inputs,out,guard,alg,sid in [
 ('ORDER_PARTIAL_CONSENT','sales','POST','/v1/orders/{id}/partial-consent','quote_revision,decision,idempotency_key','202 intent','exact consent or decline releases only confirmed qty','A05','SC146'),
 ('FINANCIAL_CLOSURE_READ','finance','GET','/v1/orders/{id}/financial-closure','order id','operational and derived financial status + masked debt','current scoped read','A10','SC145'),
 ('REFUND_STATUS','payments','GET','/v1/refunds/{id}','refund id','refund independent state and evidence status','scoped fresh auth','A06','SC147')]:
 x=dict(action_id=aid,owner=owner,method=method,path=path,required_input=inputs,output=out,guard=guard,actor_scope='current explicit resource scope',emits='durable intent event if write',scenario_ids=[sid],operation_kind='command' if method=='POST' else 'read_or_validation',formal_algorithm_ids=[alg],primary_algorithm_id=alg);P['operations'].append(x);link(a[alg],'action_ids',[aid])
# explicit precedence and full references
for x in [A,SC,T,F,P]: x['normative_precedence']='v4.3.1 Architecture Freeze + v431 requirements supersede conflicting inherited text; unchanged baseline rules remain.'
T['scenario_count']=len(SC['scenarios'])
for n,d in [('formal_algorithms',A),('scenarios',SC),('backlog',T),('state_machines',F),('api_contracts',P)]:save(n,d)
save('resolution_registry',{'issues':issues,'status':'37 DESIGN DISPOSITIONS; implementation and external gates separately pending'})
W=read('workflow_registry')
for x in W['templates']:x['v431_execution_contract']='Core validates signed template hash and scope; claim durable step by workflow/run/step/aggregate revision; no arbitrary Code/SSH/HTTP/SQL; Core facade only; T3 external result UNKNOWN, reconcile before retry; recipient ACL recheck; ACK durable receipt.'
save('workflow_registry',W)
R=read('release_gates');R['G1_status']='PARTIAL_NOT_ACCEPTED';R['G2_entry']={'G2-A':'synthetic adapter and isolated Core only','G2-B':'blocked by native 1C sandbox, dependency, hardware and signed policies where applicable'}
for x in R['capabilities']:x['default']='DISABLED_UNTIL_APPROVED_EVIDENCE';x['evidence_schema']='artifact digest/version/license/SBOM, fixture/date/executor/result/expiry/signoff, prerequisite IDs, policy revisions, fallback'
save('release_gates',R)
I=read('integration_manifest');I['gate']='G1_PARTIAL_NOT_ACCEPTED'
for x in I['components']:
 if 'Medusa' in x['integration'] or 'n8n' in x['integration']:x['v431_remediation']='see evidence candidate locks, npm audit, peer and runtime results; production disabled until all checks pass'
save('integration_manifest',I)
Q=read('policy_registry')
for x in Q['policies']:x['status']='UNSET';x['activation_contract']='versioned signed typed policy; effective_at, expiry, scope, actor signatures, checksum and schema validation; missing/expired → deny affected write'
save('policy_registry',Q)
X=read('test_vectors'); X['state_vectors']=[]
for x in F['aggregates']:
 for st in x['states']:
  for act in sorted({r['action'] for r in x['transitions']}):
   edges=[r for r in x['transitions'] if st in r['from_states'] and act==r['action']]
   X['state_vectors'].append(dict(id=f'ST431-{len(X["state_vectors"])+1:04}',aggregate=x['aggregate'],initial_state=st,action=act,expected='CONDITIONAL_ALLOW' if edges else 'DENY_INVALID_STATE',allowed_targets=sorted({s for r in edges for s in r['to_states']}),guards=[r['guard'] for r in edges],test_status='NOT_EXECUTED',scenario_ids=x['scenario_ids']))
for x in P['operations']:
 if not any(v['action_id']==x['action_id'] for v in X['api_vectors']):
  for case in ['VALID','UNAUTHORIZED','STALE','MALFORMED_INPUT','DUPLICATE','CONFLICT']:
   X['api_vectors'].append(dict(id=f'AP431-{len(X["api_vectors"])+1}',action_id=x['action_id'],case=case,scenario_ids=x['scenario_ids'],expected='operation guard; unauthorized/stale/malformed/conflict no mutation; valid exact contract',test_status='NOT_EXECUTED'))
X['freeze_vectors']=[dict(id='FRZ-'+x['id'],scenario_id=x['scenario_id'],test=x['acceptance'],expected=x['proposed_contract'],status='NOT_EXECUTED') for x in issues];save('test_vectors',X)
# Mechanical validation
assert len(issues)==37 and len(set(x['id'] for x in SC['scenarios']))==len(SC['scenarios'])
assert len({(x['method'],x['path']) for x in P['operations']})==len(P['operations'])
for x in F['aggregates']:
 states=set(x['states']); reach={x['initial']}
 for r in x['transitions']:assert set(r['from_states']+r['to_states'])<=states
 for _ in states:
  for r in x['transitions']:
   if reach&set(r['from_states']):reach.update(r['to_states'])
 assert reach==states,(x['aggregate'],states-reach)
for x in SC['scenarios']:
 for tid in x['task_ids']:assert tid in t and x['id'] in t[tid]['scenario_ids'],(x['id'],tid)
 for aid in x['formal_algorithm_ids']:assert aid in a and x['id'] in a[aid]['scenario_ids']
seen=set();active=set()
def visit(k):
 assert k not in active
 if k in seen:return
 active.add(k)
 for y in t[k]['depends_on']:visit(y)
 active.remove(k);seen.add(k)
for k in t:visit(k)
save('design_validation',dict(status='MECHANICAL_CHECKS_PASS_NOT_RUNTIME',findings=37,scenarios=len(SC['scenarios']),tasks=len(t),algorithms=len(a),state_machines=len(f),state_transitions=sum(len(x['transitions']) for x in f.values()),state_vectors=len(X['state_vectors']),api_operations=len(P['operations']),api_vectors=len(X['api_vectors']),fault_scenarios=len(X['fault_scenarios']),freeze_vectors=37,workflow_templates=len(W['templates']),integration_groups=len(I['components']),capabilities_disabled=len(R['capabilities']),checks=['unique route','state reachability','edge states','scenario/task and algorithm reciprocal','task DAG','37 unique findings']))
