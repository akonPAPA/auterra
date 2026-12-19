"""Synthetic PostgreSQL concurrency probes using libpq CLI, no production migrations."""
import os, pathlib, subprocess, threading, time, json
E=pathlib.Path(__file__).parent/'evidence'; cli=os.environ['LAB_CLI']
def q(sql,expected=0):
 p=subprocess.run(['python',cli,'-d','postgres'],input=sql,text=True,capture_output=True)
 assert p.returncode==expected,(p.returncode,p.stderr)
 return p.stdout
q("CREATE TABLE approval(id int primary key,used bool default false); INSERT INTO approval VALUES(1,false); CREATE TABLE intent(id int primary key); CREATE TABLE outbox(id int primary key); CREATE TABLE credit(id int primary key,used int); INSERT INTO credit VALUES(1,0); CREATE TABLE fence(id int primary key,epoch int); INSERT INTO fence VALUES(1,1)")
q("BEGIN; UPDATE approval SET used=true WHERE id=1; INSERT INTO intent VALUES(1); INSERT INTO outbox VALUES(1); ROLLBACK")
assert 'f|0|0' in q("SELECT used,(SELECT count(*) FROM intent),(SELECT count(*) FROM outbox) FROM approval")
results=[]
def approve():results.append(q("BEGIN; WITH a AS (UPDATE approval SET used=true WHERE id=1 AND NOT used RETURNING id), i AS (INSERT INTO intent SELECT id FROM a RETURNING id) INSERT INTO outbox SELECT id FROM i; COMMIT"))
ts=[threading.Thread(target=approve) for _ in range(2)]
for x in ts:x.start()
for x in ts:x.join()
assert sorted('INSERT 0 1' in x for x in results)==[False,True]
assert 't|1|1' in q("SELECT used,(SELECT count(*) FROM intent),(SELECT count(*) FROM outbox) FROM approval")
results=[]
def order():results.append(q("BEGIN; UPDATE credit SET used=used+70 WHERE id=1 AND used+70<=100; COMMIT"))
ts=[threading.Thread(target=order) for _ in range(2)]
for x in ts:x.start()
for x in ts:x.join()
assert sorted('UPDATE 1' in x for x in results)==[False,True]
assert '70' in q("SELECT used FROM credit")
q("UPDATE fence SET epoch=2 WHERE id=1")
assert 'UPDATE 0' in q("UPDATE fence SET epoch=epoch WHERE id=1 AND epoch=1")
print('PASS B02 rollback; PASS B02 exactly one concurrent approval+intent+outbox; PASS B12 one of two 70 credit orders under 100; PASS B03 stale epoch fence')
