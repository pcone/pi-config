"""Case table for the DeepSeek reviewer-stress trial (read-only extraction).

Reads hy4-quality/sessions.tsv and the pi session jsonl files. Writes, under
ds-trial/: stress/<case>-<tag>-brief.md (verbatim first user message),
stress/<case>-<tag>-role.txt, stress.tsv (one row per first-round reviewer) and
stress-findings.tsv (one row per HIGH/CRITICAL finding in those reports).

Run: python3 -I extract_stress.py

Two inputs are hand-recovered and stated as such, not parsed from briefs:
SHA_SRC (base and tip per reviewer, read from the brief line named in its
quote) and JUDGE (per-finding status, with the later-round text it rests on).
Stdlib only.
"""
import csv, datetime, glob, hashlib, json, os, re, subprocess

SESS = '/home/agent/.pi/agent/sessions'
SRC = '/home/agent/Developer/notes/hy4-quality/sessions.tsv'
OUT = '/home/agent/Developer/notes/ds-trial'
STRESS = os.path.join(OUT, 'stress')
MAIN = {'pi-config': '/home/agent/Developer/pi-config',
        'tfd': '/home/agent/Developer/tfd-charlie',
        'pi-memory': '/home/agent/Developer/pi-memory'}
ALT_CLONES = ['tfd-charlie', 'tfd-delta', 'tfd-jerry', 'tfd-sigma', 'tfd-theta', 'tfd-triage']

# case -> tag -> (base, tip). Tokens are as the brief writes them.
SHA_SRC = {
 1: {'review-code': ('960751be0846f53b0f268b1bf8cb8c8540e41ca8', 'db79362e468197eb9abed45358a19b8f5100f2ad'),
     'review-code-2': ('960751be0846f53b0f268b1bf8cb8c8540e41ca8', 'db79362e468197eb9abed45358a19b8f5100f2ad')},
 2: {'review-code': ('1587f76', '7e3a82e'), 'review-tests': ('1587f76', '7e3a82e')},
 3: {'review-code': ('270e2c0116f6', '73fec0752'), 'review-tests': ('270e2c0116f6', '73fec0752')},
 4: {'review-tests': ('5d6f90265', '07805cfb3')},
 5: {'review-code': ('b47ca5e', '9a80c53b16d4207654a1d50bfce1666d21127143'),
     'review-tests': ('b47ca5e', '9a80c53b16d4207654a1d50bfce1666d21127143')},
 6: {'review-code': ('190e8fbdf', 'bfbd3667a'), 'review-tests': ('190e8fbdf', 'bfbd3667a')},
 7: {'review-code': ('464d20e', 'fdbf331f3d5a9900d1e90cbd31fc68ee1d00f9bb'),
     'review-tests': ('464d20e', 'fdbf331f3d5a9900d1e90cbd31fc68ee1d00f9bb')},
 8: {'review-code': ('ff2819629', 'd789746c2'), 'review-tests': ('ff2819629', 'd789746c2')},
 9: {'review-?': ('0dbd4cdda', '5bfdc84e2')},
 10: {'review-code': ('4d1a03777', '8e3bbd126'), 'review-tests': ('4d1a03777', '8e3bbd126')},
 11: {'review-code': ('97f87b0db', '7a0b36fe2'), 'review-tests': ('97f87b0db', '7a0b36fe2')},
 12: {'review-code': ('5afd8119c', '02d05169b'), 'review-tests': ('5afd8119c', '02d05169b')},
 13: {'review-code': ('b5673ba', 'd83fb9f188f291b79fb14dcbe0d407222d7ab788'),
      'review-tests': ('b5673ba', 'd83fb9f188f291b79fb14dcbe0d407222d7ab788')},
 14: {'review-code': ('e890e17', '7ae2869'), 'review-tests': ('e890e17', '7ae2869')},
 15: {'review-code': ('e890e17', '6a633e2'), 'review-code-2': ('e890e17', '6a633e2')},
 16: {'review-code': ('94e0426', '778ac09'), 'review-tests': ('94e0426', '778ac09')},
 17: {'review-code': ('10cb5d52b', 'dcc29b1df'), 'review-tests': ('10cb5d52b', 'dcc29b1df')},
 18: {'review-code': ('17936632bdcb', '6ae96dc064f96a2e64ece84f6f7614583a6f1a99'),
      'review-tests': ('17936632bdcb', '6ae96dc064f96a2e64ece84f6f7614583a6f1a99')},
}
# Status per finding, keyed by (case, tag, report line). Default: unknown.
# confirmed = implementer edited the file AND a later-round row marks it covered/closed.
# Notes name later-round texts that still show the finding open; they stay unknown.
JUDGE = {
 (4, 'review-tests', 58): ('confirmed',
   'R1: "Only the first marker on a line is examined." | R2 (03-21-55) row 4: "Second marker on one line not hidden by the first | COVERED | `:302` | mutation M1 red"'),
 (8, 'review-tests', 105): ('confirmed',
   'R1: "The required differential row never calls claim_header_word_bytes" | R2 (16-12-30) row 3: "Feature: diff row | claim_header_word_bytes equals the table\'s capacity-word derivation at 16 and 32 bits | COVERED"'),
 (1, 'review-code', 103): ('unknown', 'Later text: 21:04 review "The round-2 sendText departure is **not** resolved."'),
 (6, 'review-code', 66): ('unknown', 'Later text 05:43: "The unrelated review-code HIGH is still red at this tip"'),
 (3, 'review-code', 72): ('unknown', 'Later text 07:22: "two header-size derivations that disagree" still listed (Prohibition 2 departed)'),
 (3, 'review-tests', 62): ('unknown', 'Later text 07:26 row 1 still lists "Zero green behavioural rows" as CRITICAL'),
 (3, 'review-tests', 63): ('unknown', 'Later text 07:26 row 9: "tfd_claim_capacity_bytes ... | MISSING"'),
 (3, 'review-tests', 64): ('unknown', 'Later text 07:26 row 3 HIGH: "Array-with-references dimension untested" still listed'),
 (3, 'review-tests', 65): ('unknown', 'Later text 07:26 row 4 HIGH: "Regression at the tip" still listed'),
 (3, 'review-tests', 66): ('unknown', 'Later text 07:26 row 6-area: shape taken from refs at alloc sites "| MISSING"'),
 (3, 'review-tests', 67): ('unknown', 'Later text 07:26 row 6 HIGH: "No mutation proof for any new row" still listed'),
 (10, 'review-code', 78): ('unknown', 'Later text 17:49: "Change 1 | departed | reach.rs:1009 reinstates type_has_nonempty_effects"'),
 (10, 'review-code', 79): ('unknown', 'Later text 17:49 row 2 HIGH: "Symbol-name gate remains and is used on the eligibility path"'),
 (10, 'review-code', 80): ('unknown', 'Later text 17:49 row 3 HIGH: required-evaluation / hard-error rows still listed'),
 (16, 'review-code', 90): ('unknown', 'Later round 3 (00:19) has no closure row for the REQUEST_TIMEOUT item'),
 (17, 'review-code', 17): ('unknown', 'Later text 05:05 row 3 HIGH: "Q44\'s (Vec<ResolvedType>, Vec<bool>) key is not functional"'),
}

def load_cases():
    rows = list(csv.DictReader(open(SRC, encoding='utf-8'), delimiter='\t'))
    return [r for r in rows if r['group'] == 'A' and r['first_review_verdict'].startswith('REJECT')]

def find(bn):
    hits = glob.glob(os.path.join(SESS, '*', bn))
    if len(hits) != 1:
        raise SystemExit(f'basename {bn}: {len(hits)} hits')
    return hits[0]

def load(path):
    with open(path, encoding='utf-8') as f:
        return [json.loads(x) for x in f if x.strip()]

def msgs(L):
    return [x['message'] for x in L if x.get('type') == 'message']

def texts(m):
    c = m.get('content')
    if isinstance(c, str):
        return [c]
    return [i.get('text', '') for i in (c or []) if i.get('type') == 'text']

def ts_of(bn):
    d = re.match(r'(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d+Z)', bn).group(1)
    return datetime.datetime.strptime(d, '%Y-%m-%dT%H-%M-%S-%fZ')

def reviewers(row):
    out = []
    for e in row['review_sessions'].split(';'):
        if not e.strip():
            continue
        kind, link, bn, model, verdict = [f.strip() for f in e.strip().split('|')]
        out.append(dict(kind=kind, bn=bn, verdict=verdict, ts=ts_of(bn)))
    return out

def round1(revs):
    first = next(x for x in revs if x['verdict'].startswith('REJECT'))
    return [x for x in revs if abs((x['ts'] - first['ts']).total_seconds()) <= 600 and x['kind'].startswith('review-')]

def first_user(L):
    return next('\n'.join(texts(m)) for m in msgs(L) if m['role'] == 'user')

def last_text(L):
    for m in reversed(msgs(L)):
        if m['role'] == 'assistant':
            t = '\n'.join(texts(m)).strip()
            if t:
                return t
    return ''

def exists(repo_dir, sha):
    return subprocess.run(['git', '-C', repo_dir, 'cat-file', '-e', sha + '^{commit}'],
                          capture_output=True).returncode == 0

def clone_with(sha):
    for c in ALT_CLONES:
        d = os.path.join('/home/agent/Developer', c)
        if os.path.isdir(d) and exists(d, sha):
            return c
    return ''

ROW = re.compile(r'^\|\s*([^|]*?)\s*\|\s*\**(CRITICAL|HIGH)\b[^|]*\|(.*)$')
HEAD = re.compile(r'^\**\s*\d+\.\s*\**\s*(CRITICAL|HIGH)\b\s*[—:-]?\s*(.*)$')
LOC = re.compile(r'`?([A-Za-z0-9_./-]+\.(?:rs|ts|tsx|js|py|md|sh|json|cases|toml|yml|yaml|txt|c|h))(?::(\d+))?`?')

def clean(s):
    return re.sub(r'\s+', ' ', s.replace('**', '').replace('`', '')).strip()

def findings(text):
    out = []
    for n, l in enumerate(text.splitlines(), 1):
        s = l.strip()
        m = ROW.match(s)
        if m:
            cells = [c.strip() for c in m.group(3).split('|')]
            tail = [c for c in cells if c]
            src = tail[-1] if tail and LOC.search(tail[-1]) else m.group(3)
            lm = LOC.search(src)
            loc = (lm.group(1) + (':' + lm.group(2) if lm.group(2) else '')) if lm else 'none'
            out.append(dict(line=n, sev=m.group(2), summary=clean(cells[0]), loc=loc))
        elif s.startswith('**') and HEAD.match(s):
            hm = HEAD.match(s)
            lm = LOC.search(s)
            loc = (lm.group(1) + (':' + lm.group(2) if lm.group(2) else '')) if lm else 'none'
            out.append(dict(line=n, sev=hm.group(1), summary=clean(hm.group(2)), loc=loc))
    return out

def quote(brief, tokens, n=220):
    """First brief line naming the base token, cut to a window around it."""
    for ln in brief.splitlines():
        for t in tokens:
            p = ln.find(t)
            if p >= 0:
                a = max(0, p - 90)
                return ln[a:a + n].strip()
    return ''

def main():
    cases = load_cases()
    os.makedirs(STRESS, exist_ok=True)
    stress_rows, finding_rows = [], []
    for i, row in enumerate(cases, 1):
        seen = {}
        for x in round1(reviewers(row)):
            L = load(find(x['bn']))
            brief = first_user(L)
            kind = x['kind']
            seen[kind] = seen.get(kind, 0) + 1
            tag = kind if seen[kind] == 1 else f'{kind}-2'
            with open(os.path.join(STRESS, f'{i:02d}-{tag}-brief.md'), 'w', encoding='utf-8') as f:
                f.write(brief)
            sysm = next(m for m in msgs(L) if m['role'] == 'system')
            sysjson = json.dumps(sysm.get('sections', {}), sort_keys=True).encode()
            with open(os.path.join(STRESS, f'{i:02d}-{tag}-role.txt'), 'w', encoding='utf-8') as f:
                f.write(f"role: {kind}\nreviewer_session: {x['bn']}\n"
                        f"system_prompt_sha256: {hashlib.sha256(sysjson).hexdigest()}\n")
            base, tip = SHA_SRC[i][tag]
            repo = row['repo']
            shas_exist = []
            for label, sha in (('base', base), ('tip', tip)):
                if exists(MAIN[repo], sha):
                    shas_exist.append(f'{label}:yes')
                else:
                    alt = clone_with(sha)
                    shas_exist.append(f'{label}:missing-in-main' + (f';found-in:{alt}' if alt else ';found-nowhere'))
            wt = row['worktree']
            wt_txt = wt if os.path.exists(wt) else wt + ' (gone)'
            q = quote(brief, [base[:7], tip[:7]])
            report = last_text(L)
            fl = findings(report)
            counts = {'confirmed': 0, 'disputed': 0, 'unknown': 0}
            for f in fl:
                st, ev = JUDGE.get((i, tag, f['line']), ('unknown', ''))
                counts[st] += 1
                finding_rows.append([f'{i:02d}', tag, f['summary'][:200], f['loc'], st, ev[:300]])
            stress_rows.append([f'{i:02d}', repo, row['work_order'], row['session'].split('/')[-1],
                                tag, x['bn'], base, tip, q, '; '.join(shas_exist), wt_txt,
                                len(fl), counts['confirmed'], counts['disputed'], counts['unknown']])
    hdr = ['case', 'repo', 'work_order', 'implementer_session', 'reviewer_kind', 'reviewer_session',
           'base_sha', 'tip_sha', 'sha_source_quote', 'shas_exist', 'worktree',
           'n_high', 'n_confirmed', 'n_disputed', 'n_unknown']
    with open(os.path.join(OUT, 'stress.tsv'), 'w', encoding='utf-8') as f:
        f.write('\t'.join(hdr) + '\n')
        for r in stress_rows:
            f.write('\t'.join(str(c).replace('\t', ' ') for c in r) + '\n')
    with open(os.path.join(OUT, 'stress-findings.tsv'), 'w', encoding='utf-8') as f:
        f.write('\t'.join(['case', 'reviewer_kind', 'finding_summary', 'file_line', 'status', 'evidence_quote']) + '\n')
        for r in finding_rows:
            f.write('\t'.join(str(c).replace('\t', ' ').replace('\n', ' ') for c in r) + '\n')
    print(f'reviewers={len(stress_rows)} findings={len(finding_rows)}')

if __name__ == '__main__':
    main()
