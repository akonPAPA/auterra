"""Pure design examples, NOT production code or G1 evidence."""
from decimal import Decimal as D
import json, pathlib, hashlib
def idem(h_prev,h_new): return 'REPLAY' if h_prev==h_new else '409'
def lease(epoch,current): return 'ACK' if epoch==current else 'STALE'
def expiry(payment,reserve,eligible):
    if reserve!='CONFIRMED': return 'RECONCILE'
    if payment in ('VERIFIED','PARTIALLY_VERIFIED','UNKNOWN'): return 'PROTECTED_RECONCILE'
    return 'RELEASE_PENDING' if eligible else 'KEEP'
def allocation(due,verified):
    due,verified=D(due),sum(map(D,verified),D(0));return [str(min(due,verified)),str(max(D(0),due-verified)),str(max(D(0),verified-due))]
def refund(captured,confirmed,pending,new):return 'ALLOW' if D(new)>0 and D(confirmed)+D(pending)+D(new)<=D(captured) else 'DENY'
def price(types,precedence,allowed):
    match=[x for x in types if x in allowed and x!='PURCHASE']
    if not precedence: return 'NO_BINDING_QUOTE'
    for t in precedence:
        if t in match: return t if match.count(t)==1 else 'AMBIGUOUS'
    return 'NO_BINDING_QUOTE'
def gps(event_time,current_time,valid): return 'REJECT' if not valid else 'UPDATE' if event_time>current_time else 'HISTORY_ONLY'
def grant(active,epoch,current,allowed,denied):return 'ALLOW' if active and epoch==current and allowed and not denied else 'DENY'
def workload(remaining,extra,available):return str((D(remaining)+D(extra))/max(D(available),D(1)))
def kpi(num,den):return None if D(den)==0 else str(D(num)/D(den))
def graph(nodes,edges):return hashlib.sha256(json.dumps([sorted(nodes),sorted(edges)],separators=(',',':')).encode()).hexdigest()
def cash(opening,inflow,outflow):return str(D(opening)+D(inflow)-D(outflow))
def arrival(geo,proof):return 'DELIVERED' if proof else 'ARRIVAL_CANDIDATE' if geo else 'EN_ROUTE'
cases=[
('A02',idem,['a','a'],'REPLAY'),('A02',idem,['a','b'],'409'),('A02',lease,[4,5],'STALE'),('A02',lease,[5,5],'ACK'),
('A05',expiry,['PENDING','CONFIRMED',True],'RELEASE_PENDING'),('A05',expiry,['VERIFIED','CONFIRMED',True],'PROTECTED_RECONCILE'),('A05',expiry,['PARTIALLY_VERIFIED','CONFIRMED',True],'PROTECTED_RECONCILE'),('A05',expiry,['UNKNOWN','CONFIRMED',True],'PROTECTED_RECONCILE'),('A05',expiry,['PENDING','UNKNOWN',True],'RECONCILE'),('A05',expiry,['PENDING','CONFIRMED',False],'KEEP'),
('A06',allocation,['100',['30','50']],['80','20','0']),('A06',allocation,['100',['120']],['100','0','20']),('A06',refund,['80','0','40','70'],'DENY'),('A06',refund,['80','0','40','40'],'ALLOW'),
('A04',price,[['PURCHASE','RETAIL'],['PURCHASE','RETAIL'],['PURCHASE','RETAIL']],'RETAIL'),('A04',price,[['RETAIL'],[],['RETAIL']],'NO_BINDING_QUOTE'),('A04',price,[['RETAIL','RETAIL'],['RETAIL'],['RETAIL']],'AMBIGUOUS'),
('A19',gps,[90,100,True],'HISTORY_ONLY'),('A19',gps,[110,100,True],'UPDATE'),('A19',gps,[110,100,False],'REJECT'),('A19',arrival,[True,False],'ARRIVAL_CANDIDATE'),
('A01',grant,[True,1,2,True,False],'DENY'),('A01',grant,[True,2,2,True,True],'DENY'),('A01',grant,[True,2,2,True,False],'ALLOW'),
('A15',workload,['60','30','120'],'0.75'),('A16',kpi,['100','0'],None),('A16',kpi,['100','20'],'5'),('A10',cash,['100','20','35'],'85'),
('A17',graph,[['B','A'],['A>B']],graph(['A','B'],['A>B']))]
out=[]
for i,(a,f,args,expected) in enumerate(cases,1):
 actual=f(*args);out.append(dict(id=f'OR{i:02}',algorithm=a,function=f.__name__,input=args,expected=expected,actual=actual,status='PASS' if actual==expected else 'FAIL'))
assert all(c['status']=='PASS' for c in out)
pathlib.Path(__file__).with_name('AUTERRA_formal_oracle_results_v4.3.json').write_text(json.dumps({'scope':'Pure reference cases only; no runtime, network, native source, concurrency or security proof','results':out},indent=2)+'\n')
print(len(out),'pure oracle cases PASS')
