import json, os, glob, datetime as dt, collections, sys
root=os.path.expanduser('~/.pi/agent/sessions'); days=int(sys.argv[1])
now=dt.datetime.now(dt.timezone.utc); since=now-dt.timedelta(days=days)
agg=collections.defaultdict(collections.Counter); first={}
for d in glob.glob(root+'/--home-agent-Developer-tfd-*--')+glob.glob(root+'/--home-agent-Developer-pi-config-mira--')+glob.glob(root+'/--home-agent-Developer-tfd-jerry--'):
    name=os.path.basename(d).replace('--home-agent-Developer-','').rstrip('-')
    for f in glob.glob(d+'/*.jsonl'):
        if dt.datetime.fromtimestamp(os.path.getmtime(f),dt.timezone.utc)<since: continue
        for line in open(f,errors='replace'):
            if '"usage"' not in line: continue
            try: e=json.loads(line)
            except: continue
            m=e.get('message') or {}; u=m.get('usage'); ts=e.get('timestamp')
            if m.get('role')!='assistant' or not u or not ts: continue
            t=dt.datetime.fromisoformat(ts.replace('Z','+00:00'))
            if t<since: continue
            first[name]=min(first.get(name,t),t)
            c=agg[(name,m.get('model','?'))]
            for k in ('input','output','cacheRead','cacheWrite'): c[k]+=u.get(k,0) or 0
            c['calls']+=1
for (n,mo),c in sorted(agg.items(),key=lambda x:-(x[1]['input']+x[1]['cacheRead']+x[1]['output'])):
    tot=c['input']+c['output']+c['cacheRead']+c['cacheWrite']
    print(f"{n:22} {mo:28} calls={c['calls']:6} in={c['input']/1e6:8.1f}M cacheR={c['cacheRead']/1e6:9.1f}M out={c['output']/1e6:6.1f}M total={tot/1e9:6.3f}B since={first[n].date()}")
