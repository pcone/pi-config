import json, os, glob, datetime as dt
root=os.path.expanduser('~/.pi/agent/sessions'); since=dt.datetime.now(dt.timezone.utc)-dt.timedelta(days=30)
ev=[]
for seat in ('sigma','theta','delta'):
    for f in glob.glob(f'{root}/--home-agent-Developer-tfd-{seat}--/*.jsonl'):
        if dt.datetime.fromtimestamp(os.path.getmtime(f),dt.timezone.utc)<since: continue
        for line in open(f,errors='replace'):
            if '"usage"' not in line: continue
            try: e=json.loads(line)
            except: continue
            m=e.get('message') or {}; u=m.get('usage'); ts=e.get('timestamp')
            if m.get('role')!='assistant' or not u or not ts: continue
            t=dt.datetime.fromisoformat(ts.replace('Z','+00:00'))
            if t<since: continue
            ev.append((t,sum((u.get(k,0) or 0) for k in ('input','output','cacheRead','cacheWrite'))))
ev.sort(); best=(0,0,None); j=0; s=0
for i,(t,n) in enumerate(ev):
    s+=n
    while ev[j][0] < t-dt.timedelta(hours=5): s-=ev[j][1]; j+=1
    if s>best[0]: best=(s,i-j+1,t)
print(f"peak 5h tokens {best[0]/1e6:.1f}M over {best[1]} calls ending {best[2]}")
import statistics
