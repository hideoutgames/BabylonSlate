import json,sys,re,collections
A,B=[json.load(open(x)) for x in sys.argv[1:3]]
for n,d in(('A',A),('B',B)): print(n,{k:d[k] for k in('frames','draws','min','max','width','height')},'view',[round(x,3) for x in d['view'][:4]],[round(x,1) for x in d['view'][12:15]],'proj',[round(d['projection'][i],4) for i in(0,5)])
def agg(d,f):
    c=collections.Counter()
    for k,v in d['rows']: c[f(k)]+=v/d['frames']
    return c
for title,f in(('pass|target',lambda k:' | '.join(k.split(' | ')[1:])),('mesh',lambda k:re.sub(r'\d+','9',k.split(' | ')[0])+' | '+k.split(' | ')[1])):
    a,b=agg(A,f),agg(B,f); print('==',title,round(sum(a.values()),1),round(sum(b.values()),1))
    for k in sorted(set(a)|set(b),key=lambda k:-abs(a[k]-b[k]))[:40]:
        if abs(a[k]-b[k])>.2: print(f'{a[k]:7.2f} -> {b[k]:7.2f}  {k[:170]}')
