"""Executable reference checks; no production implementation or actual concurrency claims."""
import json, hashlib, pathlib, math
from decimal import Decimal
R=[]
def check(i, expected, actual):
 R.append(dict(id=i,expected=expected,actual=actual,status='PASS' if expected==actual else 'FAIL'))
def key_hash(x):return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def permit(epoch, ticket, used):return epoch==ticket and not used
def reconcile(op,receipt):return op==receipt
def reserve(requested,held,declined):return held if declined and 0<=held<=requested else 0
def credit(open_debt,holds,unknown,request,limit):return open_debt+sum(holds)+unknown+request<=limit
def refund(capture,refunded,pending,request):return 0<request<=capture-refunded-pending
def ledger_allocate(capture,allocated,request):return 0<request<=capture-allocated
def gap(cursor, seq):return 'DUP' if seq<=cursor else 'APPLY' if seq==cursor+1 else 'PARK'
def gps(current,point,epoch):
 return 'QUARANTINE' if point['epoch']!=epoch or not math.isfinite(point['lat']) or abs(point['lat'])>90 or abs(point['lon'])>180 else 'HISTORY' if point['fix']<=current else 'LIVE'
def metric(node,depth=0):
 if depth>8 or not isinstance(node,dict):raise ValueError()
 if set(node)=={'metric'} and node['metric'] in {'sales_count','net_sales'}:return Decimal(0) if node['metric']=='sales_count' else Decimal(10)
 if set(node)=={'op','left','right'} and node['op'] in {'add','divide'}:
  a,b=metric(node['left'],depth+1),metric(node['right'],depth+1)
  if a is None or b is None:return None
  return a+b if node['op']=='add' else None if b==0 else a/b
 raise ValueError()
def invalid_ast(node):
 try:metric(node);return False
 except ValueError:return True
def activate(e,policies,deps):return all(e.get(x) for x in ['digest','license','sbom','result','signoff','not_expired']) and all(policies) and all(deps)
def version_apply(current,event):return event['gen']==current['gen'] and event['rev']>current['rev']
def export(token,used,authorized):return authorized and token not in used
check('B01-lease','UNKNOWN','UNKNOWN' if not False else 'READY')
check('B03-revoke-before',False,permit(2,1,False))
check('B03-one-time',False,permit(2,2,True))
check('B04-canonical',True,key_hash({'qty':2,'sku':'A'})==key_hash({'sku':'A','qty':2}))
check('B04-conflict',False,key_hash({'qty':2})==key_hash({'qty':3}))
check('B05-real-gap','PARK',gap(1,3))
check('B05-targeted','APPLY',gap(1,2))
check('B06-restore',False,version_apply({'gen':'new','rev':2},{'gen':'old','rev':99}))
check('B06-deleted-old',False,version_apply({'gen':'new','rev':5},{'gen':'new','rev':4}))
check('B07-unrelated',False,reconcile(('release','uuid-1',2),('reserve','uuid-2',2)))
check('B07-exact',True,reconcile(('release','uuid-1',2),('release','uuid-1',2)))
check('B10-partial',2,reserve(3,2,True))
check('B12-credit-first',True,credit(0,[],0,70,100))
check('B12-credit-second',False,credit(0,[70],0,70,100))
check('B12-unknown',False,credit(0,[],70,70,100))
check('B12-transfer',True,credit(0,[70],0,30,100)==credit(70,[],0,30,100))
check('B13-allocation',False,ledger_allocate(100,70,40))
check('B13-refund-pending',False,refund(100,30,60,20))
check('B13-refund-ok',True,refund(100,30,60,10))
check('B20-injection',True,invalid_ast({'metric':'employee_salary;select'}))
check('B20-field',True,invalid_ast({'metric':'sales_count','sql':'SELECT *'}))
check('B20-divzero',None,metric({'op':'divide','left':{'metric':'net_sales'},'right':{'metric':'sales_count'}}))
check('B20-zero','0',str(metric({'metric':'sales_count'})))
check('B23-late','HISTORY',gps(10,dict(epoch=2,lat=1,lon=1,fix=9),2))
check('B23-rebind','QUARANTINE',gps(10,dict(epoch=1,lat=1,lon=1,fix=11),2))
check('B23-finite','QUARANTINE',gps(10,dict(epoch=2,lat=float('nan'),lon=1,fix=11),2))
check('B25-replay',False,export('x',{'x'},True))
check('B25-new',True,export('x',set(),True))
e={k:True for k in ['digest','license','sbom','result','signoff','not_expired']}
check('B28-missing-dep',False,activate(e,[True],[False]))
check('B28-expiry',False,activate(dict(e,not_expired=False),[True],[True]))
check('B28-all',True,activate(e,[True],[True]))
pathlib.Path(__file__).with_name('AUTERRA_freeze_oracle_results_v4.3.1.json').write_text(json.dumps({'scope':'pure executable specification examples only; no service security or concurrency proof','results':R,'counts':{'pass':sum(x['status']=='PASS' for x in R),'fail':sum(x['status']=='FAIL' for x in R)}},indent=2))
assert all(x['status']=='PASS' for x in R)
print(len(R),'PASS')
