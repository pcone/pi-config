import json, os, sys, glob, datetime as dt, collections
root=os.path.expanduser('~/.pi/agent/sessions')
since=dt.datetime.now(dt.timezone.utc)-dt.timedelta(days=int(sys.argv[1]) if len(sys.argv)>1 else 30)
MARK='You are an orchestrator. You own a chunk of work end-to-end'
tot=collections.Counter(); per_model=collections.Counter(); files=0; other=collections.Counter()
for f in glob.glob(root+'/*/*.jsonl'):
    try:
        if dt.datetime.fromtimestamp(os.path.getmtime(f),dt.timezone.utc)<since: continue
        is_orch=False; rows=[]
        with open(f,errors='replace') as fh:
            for line in fh:
                if not is_orch and MARK in line: is_orch=True
                if '"usage"' not in line or '"assistant"' not in line: continue
                try: e=json.loads(line)
                except: continue
                ts=e.get('timestamp'); m=e.get('message') or {}
                u=m.get('usage') or {}
                if not ts or not u: continue
                t=dt.datetime.fromisoformat(ts.replace('Z','+00:00'))
                if t<since: continue
                rows.append((m.get('model','?'),u))
        bucket=tot if is_orch else other
        if is_orch and rows: files+=1
        for model,u in rows:
            for k in ('input','output','cacheRead','cacheWrite'):
                bucket[k]+=u.get(k,0) or 0
            if is_orch: per_model[model]+=sum((u.get(k,0) or 0) for k in ('input','output','cacheRead','cacheWrite'))
    except Exception as ex: pass
print('orchestrator sessions',files); print('orch',dict(tot),'sum',sum(tot.values()))
print('all other',dict(other),'sum',sum(other.values()))
for m,n in per_model.most_common(8): print(m,n)
