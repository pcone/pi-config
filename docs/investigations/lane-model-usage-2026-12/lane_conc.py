import json, os, glob, datetime as dt, collections
root=os.path.expanduser('~/.pi/agent/sessions'); since=dt.datetime.now(dt.timezone.utc)-dt.timedelta(days=30)
mins=collections.defaultdict(set)
for seat in ('sigma','theta','delta'):
    for f in glob.glob(f'{root}/--home-agent-Developer-tfd-{seat}--/*.jsonl'):
        if dt.datetime.fromtimestamp(os.path.getmtime(f),dt.timezone.utc)<since: continue
        for line in open(f,errors='replace'):
            if '"usage"' not in line: continue
            try: e=json.loads(line)
            except: continue
            ts=e.get('timestamp')
            if not ts or (e.get('message') or {}).get('role')!='assistant': continue
            t=dt.datetime.fromisoformat(ts.replace('Z','+00:00'))
            if t<since: continue
            mins[t.replace(second=0,microsecond=0)].add(seat)
# a seat counts as active in a 5-minute window if it made a call in it
w=collections.defaultdict(set)
for m,s in mins.items(): w[m.replace(minute=m.minute//5*5)] |= s
c=collections.Counter(len(s) for s in w.values())
print('5-min windows with 1/2/3 lanes calling:',dict(sorted(c.items())), 'total active windows',sum(c.values()))
c1=collections.Counter(len(s) for s in mins.values()); print('1-min:',dict(sorted(c1.items())))
