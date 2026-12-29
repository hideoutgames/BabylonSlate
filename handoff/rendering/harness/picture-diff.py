# Scratch: python3 picture-diff.py a.png b.png (needs Pillow and numpy)
import sys
import numpy as np
from PIL import Image
a, b = [np.asarray(Image.open(p).convert("RGB")).astype(float) for p in sys.argv[1:3]]
d = np.abs(a - b).max(2)
light = (b - a) @ [0.2126, 0.7152, 0.0722]
y, x = np.where(d > 0)
print("size", a.shape[1], a.shape[0], "differing", len(x), "largest", d.max(), "box", (x.min(), y.min(), x.max(), y.max()) if len(x) else None)
for over in (3, 4, 8):
    m = d > over
    print(f"over {over} levels: {m.mean() * 100:.2f}% of the picture, mean brightness change there {light[m].mean() if m.any() else 0:.1f}")
print(f"largest darkening {light.min():.1f}")
