# The chats sheet from both sides: same files inside, same sheets, same cells (the zip itself is compressed by PHP and
# stored by the Worker, so its bytes differ). Usage: python3 compare-xlsx.py php.zip worker.zip
import re, sys, zipfile
a, b = (zipfile.ZipFile(f) for f in sys.argv[1:3])
norm = lambda t: re.sub(r'\d{4}-\d{2}-\d{2} \d{2}:\d{2}', '<dt>', re.sub(r'https?://(localhost|127\.0\.0\.1):\d+', '<site>', t))
diffs = 0
for name in sorted(set(a.namelist()) | set(b.namelist())):
    x = norm(a.read(name).decode()) if name in a.namelist() else None
    y = norm(b.read(name).decode()) if name in b.namelist() else None
    if x != y:
        diffs += 1
        i = next((k for k in range(min(len(x or ''), len(y or ''))) if x[k] != y[k]), 0)
        print(name, '\n  php:', (x or '')[max(0, i - 80):i + 120], '\n  wrk:', (y or '')[max(0, i - 80):i + 120])
print('xlsx parts', len(a.namelist()), '· differences', diffs)
