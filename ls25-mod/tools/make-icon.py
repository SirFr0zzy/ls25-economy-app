"""Erzeugt icon_wirtschaftBridge.dds (256x256, unkomprimiert BGRA) – ohne Zusatzpakete.
Aufruf: python3 tools/make-icon.py"""
import struct, os

W = H = 256
BG = (46, 125, 50)      # Grün
FG = (255, 255, 255)

def inside_rounded(x, y, r=36):
    cx = min(max(x, r), W - 1 - r)
    cy = min(max(y, r), H - 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r

# Balkendiagramm: (x0, x1, Höhe)
bars = [(56, 88, 70), (112, 144, 120), (168, 200, 170)]
base_y = 204

pixels = bytearray()
for y in range(H):
    for x in range(W):
        if not inside_rounded(x, y):
            pixels += bytes((0, 0, 0, 0))
            continue
        r, g, b = BG
        if 196 <= y <= base_y + 6 and 44 <= x <= 212:
            r, g, b = FG
        for x0, x1, h in bars:
            if x0 <= x <= x1 and base_y - h <= y < 196:
                r, g, b = FG
        pixels += bytes((b, g, r, 255))

DDSD = 0x1 | 0x2 | 0x4 | 0x8 | 0x1000   # CAPS|HEIGHT|WIDTH|PITCH|PIXELFORMAT
header = struct.pack('<4s7I44x', b'DDS ', 124, DDSD, H, W, W * 4, 0, 0)
pixfmt = struct.pack('<8I', 32, 0x41, 0, 32, 0x00FF0000, 0x0000FF00, 0x000000FF, 0xFF000000)
caps = struct.pack('<5I', 0x1000, 0, 0, 0, 0)

out = os.path.join(os.path.dirname(__file__), '..', 'FS25_WirtschaftBridge', 'icon_wirtschaftBridge.dds')
with open(out, 'wb') as f:
    f.write(header + pixfmt + caps + bytes(pixels))
print('geschrieben:', os.path.normpath(out), os.path.getsize(out), 'Bytes')
