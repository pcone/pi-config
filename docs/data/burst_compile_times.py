"""Incremental compile and suite wall time of burst queue runs.

Usage: python3 -I docs/data/burst_compile_times.py ~/Developer/notes/burst
Reads each run-<sha>-queue-*/ dir: the first cargo `Finished` line of suite.log (the build of a
commit the image's cache does not hold) and burst.log's `wall=` line. A build under 5 s is a rerun
of a commit already built on that box, and is skipped.
"""
import glob
import re
import statistics
import sys

FINISHED = re.compile(r"Finished `\w+` profile.* in (?:(\d+)m )?([\d.]+)s")
WALL = re.compile(r"wall=(\d+)s")


def main(root: str) -> None:
    compile_s, wall_s, missing = [], [], []
    for d in sorted(glob.glob(f"{root}/run-*-queue-*")):
        try:
            suite = open(f"{d}/suite.log", errors="ignore").read()
            burst = open(f"{d}/burst.log").read()
        except FileNotFoundError:
            missing.append(d)
            continue
        f, w = FINISHED.search(suite), WALL.search(burst)
        if not f or not w:
            missing.append(d)
            continue
        t = int(f.group(1) or 0) * 60 + float(f.group(2))
        if t < 5:
            continue
        compile_s.append(t)
        wall_s.append(int(w.group(1)))
    q = lambda xs, p: sorted(xs)[int(p * (len(xs) - 1))]
    print(f"runs {len(compile_s)} (incomplete {len(missing)})")
    print(f"compile s: median {statistics.median(compile_s):.1f} p10 {q(compile_s, .1):.1f} p90 {q(compile_s, .9):.1f} max {max(compile_s):.1f}")
    print(f"suite wall s: median {statistics.median(wall_s)} p90 {q(wall_s, .9)} max {max(wall_s)}")


if __name__ == "__main__":
    main(sys.argv[1])
