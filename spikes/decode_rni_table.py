"""Throwaway spike: decode the colour table embedded in an Adobe "Look" profile (.xmp).

Usage: python decode_rni_table.py <path to a Look .xmp>
Checked on 2026-12-16 with RNI "Kodak Portra 800 v2": 32x32x32 table, sizes consistent.
Not verified: the order of the three table axes, and the meaning of the primaries/gamma codes.
"""
import re, sys, zlib, struct
import numpy as np
A = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#"
D = {c: i for i, c in enumerate(A)}
s = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r'crs:Table_[0-9A-F]+="([^"]*)"', s)
t = m.group(1)
for a, b in (("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&apos;", "'")):
    t = t.replace(a, b)
print("encoded chars:", len(t), "unknown chars:", sorted({c for c in t if c not in D}))
out = bytearray()
for i in range(0, len(t), 5):
    chunk = t[i:i+5]
    v = 0
    for j, c in enumerate(chunk):
        v += D[c] * 85**j
    n = 4 if len(chunk) == 5 else len(chunk) - 1
    out += struct.pack("<I", v & 0xFFFFFFFF)[:n]
size = struct.unpack("<I", out[:4])[0]
raw = zlib.decompress(bytes(out[4:]))
print("declared size:", size, "decompressed:", len(raw))
hdr = struct.unpack("<4I", raw[:16])
print("header (type, version, dimensions, divisions):", hdr)
n = hdr[3]
cnt = n**3 * 3
samples = np.frombuffer(raw, dtype="<u2", count=cnt, offset=16).reshape(n, n, n, 3)
tail = raw[16 + cnt*2:]
print("tail bytes:", len(tail))
if len(tail) >= 28:
    print("primaries, gamma, gamut:", struct.unpack("<3I", tail[:12]), "min/max amount:", struct.unpack("<2d", tail[12:28]))
# samples are stored as deltas from the identity table
idx = (np.arange(n) * 65535 // (n - 1)).astype(np.uint16)
ident = np.stack(np.meshgrid(idx, idx, idx, indexing="ij"), axis=-1)
lut = (samples + ident).astype(np.uint16) / 65535.0
print("output range:", lut.min(), lut.max())
for p in [(0,0,0), (n-1,n-1,n-1), (n//2,n//2,n//2), (n-1,0,0), (0,n-1,0), (0,0,n-1)]:
    print("in", np.round(ident[p]/65535, 3), "-> out", np.round(lut[p], 3))
g = np.array([lut[i,i,i] for i in range(n)])
print("grey-axis monotonic (per channel):", [bool(np.all(np.diff(g[:,c]) >= 0)) for c in range(3)])
