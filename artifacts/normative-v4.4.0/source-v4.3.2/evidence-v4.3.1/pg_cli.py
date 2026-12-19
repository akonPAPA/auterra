"""Minimal libpq harness for fixed synthetic SQL statements (NOT a general SQL parser)."""
import ctypes as C, os, sys, getpass
lib=C.CDLL('libpq.so.5')
def bind(n,r,*a):
 f=getattr(lib,n);f.restype=r;f.argtypes=a;return f
ptr=C.c_void_p; bs=C.c_char_p; it=C.c_int
connect=bind('PQconnectdb',ptr,bs);status=bind('PQstatus',it,ptr);err=bind('PQerrorMessage',bs,ptr)
execute=bind('PQexec',ptr,ptr,bs);resstatus=bind('PQresultStatus',it,ptr);rows=bind('PQntuples',it,ptr);cols=bind('PQnfields',it,ptr);val=bind('PQgetvalue',bs,ptr,it,it);cmd=bind('PQcmdStatus',bs,ptr);code=bind('PQresultErrorField',bs,ptr,it);msg=bind('PQresultErrorMessage',bs,ptr);clear=bind('PQclear',None,ptr);finish=bind('PQfinish',None,ptr)
a=sys.argv;db=a[a.index('-d')+1] if '-d' in a else 'postgres';user=a[a.index('-U')+1] if '-U' in a else getpass.getuser()
os.environ['PGUSER']=user;os.environ['PGDATABASE']=db
c=connect(b'host=127.0.0.1 port=55433 connect_timeout=4')
try:
 if status(c):print(err(c).decode(),file=sys.stderr);sys.exit(1)
 for s in sys.stdin.read().split(';'):
  if not s.strip():continue
  r=execute(c,s.encode())
  try:
   if resstatus(r) not in (1,2):
    print((code(r,ord('C')) or b'').decode(),msg(r).decode(),file=sys.stderr);sys.exit(1)
   for i in range(rows(r)):print('|'.join(val(r,i,j).decode() for j in range(cols(r))))
   print(cmd(r).decode()) if resstatus(r)==1 or cmd(r).startswith((b'INSERT',b'UPDATE')) else None
  finally:clear(r)
finally:finish(c)
