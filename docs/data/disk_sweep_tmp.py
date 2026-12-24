import os,time,re,collections
now=time.time()
def walk(p):
    sz=0;nw=0;cnt=0
    st=os.lstat(p); nw=max(nw,st.st_mtime,st.st_ctime);
    if not os.path.isdir(p) or os.path.islink(p): return st.st_blocks*512,nw,1
    stack=[p]
    while stack:
        d=stack.pop()
        try: it=os.scandir(d)
        except OSError: continue
        with it:
            for e in it:
                try: s=e.stat(follow_symlinks=False)
                except OSError: continue
                sz+=s.st_blocks*512; cnt+=1; nw=max(nw,s.st_mtime,s.st_ctime)
                if e.is_dir(follow_symlinks=False): stack.append(e.path)
    return sz,nw,cnt
def cls(n):
    for k,r in [('claude-uid','^claude-'),('pi-subagent','^pi-subagent'),('pi-bash','^pi-bash'),('pi-codemo','^pi-codemo'),('tfd-pre-target','^tfd-pre-target'),('tfd-rt-cache','^tfd-rt-cache'),('mutation','mut|^wo\\d+-'),('probe','probe|^pi-mem-probe'),('seat-stub','^seat-stub|^supscratch'),('tfd-other','^tfd-'),('gh/old','^gh|old')]:
        if re.search(r,n): return k
    return 'other'
rows=[]
for n in os.listdir('/tmp'):
    p='/tmp/'+n
    try: s,nw,c=walk(p); u=os.lstat(p).st_uid
    except OSError: continue
    rows.append((n,s,nw,u,c))
agg=collections.defaultdict(lambda:[0,0,0])
for n,s,nw,u,c in rows:
    a=agg[cls(n)]; a[0]+=s;a[1]+=1
tot=sum(r[1] for r in rows); print('total',tot/1e9,'GB',len(rows),'entries; uids',collections.Counter(r[3] for r in rows))
for k,v in sorted(agg.items(),key=lambda x:-x[1][0]): print('%-15s %7.0f MB %6d entries'%(k,v[0]/1e6,v[1]))
for th,lab in ((1/24,'1h'),(4/24,'4h'),(12/24,'12h'),(1,'1d'),(3,'3d'),(7,'7d')):
    f=[r for r in rows if now-r[2]>th*86400]
    print('idle>%s: %d entries %.2f GB'%(lab,len(f),sum(r[1] for r in f)/1e9))
print('top idle>12h:')
for n,s,nw,u,c in sorted(rows,key=lambda r:-r[1])[:14]: print('%6.0f MB idle %5.1fh files %d %s'%(s/1e6,(now-nw)/3600,c,n))
# by-class age
for k in ('claude-uid','pi-subagent','tfd-pre-target','mutation','probe'):
    f=[r for r in rows if cls(r[0])==k]; print(k,'idle>1d %.0f MB, idle>4h %.0f MB'%(sum(r[1] for r in f if now-r[2]>86400)/1e6,sum(r[1] for r in f if now-r[2]>4*3600)/1e6))
