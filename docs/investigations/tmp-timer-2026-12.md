---
title: "/tmp timer 2026-12: the cleaner never ran"
by: rokusho
gates: WO-tmp-on-disk § O1 repair
date: 2026-12-25
---

# /tmp timer 2026-12

## Expect

Written before measuring. If the idle threshold changes what a sweep frees by less than 10% between 4 h and 1 d, only whether the sweep runs matters, and the ruled `cm:12h` stands.

## Data

This Debian box, 2026-12-25, load low. `/dev/sda1`, uid 1002 and root, whole-entry newest mtime and ctime.

## Method

```
python3 -I docs/data/disk_sweep_tmp.py
systemctl cat systemd-tmpfiles-clean.timer | rg OnBootSec
systemctl show systemd-tmpfiles-clean.service -p ExecMainStartTimestamp
```

## Result

14.85 GB in 23,105 entries (23,100 uid 1002, 5 root). Idle thresholds on the morning run:

| Idle over | Frees |
|---|---|
| 1 h | 9.25 GB |
| 4 h | 8.47 GB |
| 12 h (`cm:12h`) | 8.44 GB |
| 1 d | 8.30 GB |
| 3 d | 7.48 GB (7.61 GB on re-run) |
| 7 d | 4.95 GB |

From 4 h to 1 d the threshold moves the result by 2%. `claude-1002` (5.4 GB, live) and `tfd-rt-cache` (0.78 GB) are the large live entries.

`ExecMainStartTimestamp` is empty since the 2026-12-12 boot. `systemctl cat` shows `OnBootSec=15min` once, in the vendor file; the override (`tmp-on-disk-o1.sh:21-23`) resets all timers with `OnUnitActiveSec=` and restates only `OnUnitActiveSec=1h`.

## Limits

`tfd-pre-target`'s producer is unknown; `tfd-rt-cache` is tfd's own. Both are left to `cm:12h`.

## Verdicts

- adopted: the sweep stays `cm:12h` by systemd-tmpfiles; start its timer (`WO-tmp-on-disk` § O1 repair).
