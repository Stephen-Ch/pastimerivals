"""Builds src/PastimeRivals.Api/Stats/steals.csv from the Retrosheet season zips ({year}csvs.zip, file {year}plays.csv).

One row for each player and season: times on first with second base open (plate appearances), second base stolen, caught at second.
Regular season games with a full play-by-play only; double steals do not count.
Usage: python3 steals.py <folder with the zips> <out.csv>   (the zips are not in the repository)
"""
import csv
import io
import os
import re
import sys
import zipfile
from collections import defaultdict
from multiprocessing import Pool


def season(job):
    path, year = job
    rows = defaultdict(lambda: [0, 0, 0])
    with zipfile.ZipFile(path) as z, z.open(f"{year}plays.csv") as f:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8", newline=""))
        head = next(r)
        first, second, pa, sb, cs, game, kind = (head.index(c) for c in ("br1_pre", "br2_pre", "pa", "sb2", "cs2", "gametype", "pbp"))
        for p in r:
            if p[game] != "regular" or p[kind] != "full" or not p[first] or p[second]:
                continue
            row = rows[p[first]]
            for i, c in enumerate((pa, sb, cs)):
                row[i] += int(p[c] or 0)
    return year, {k: v for k, v in rows.items() if any(v)}


def main(folder, out):
    years = sorted(int(m.group(1)) for m in (re.fullmatch(r"(\d{4})csvs\.zip", n) for n in os.listdir(folder)) if m)
    with Pool() as pool, open(out, "w", newline="\n", encoding="ascii") as f:
        f.write("id,year,firsts,stolen,caught\n")
        for year, rows in pool.imap(season, [(os.path.join(folder, f"{y}csvs.zip"), y) for y in years]):
            for pid in sorted(rows):
                f.write(f"{pid},{year},{','.join(map(str, rows[pid]))}\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
