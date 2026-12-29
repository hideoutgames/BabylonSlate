"""The largest jump between neighbouring rows around the horizon, in levels of 255. Needs Pillow and numpy.
python3 handoff/asset-pipeline/horizon/measure.py test-results/handoff/horizon/sun*.png"""
import os, sys
import numpy as np
from PIL import Image

for path in sys.argv[1:]:
    rows = np.asarray(Image.open(path).convert("RGB")).astype(float)
    height, width = rows.shape[:2]
    p = rows[:, int(width * 0.2):int(width * 0.85)].mean(axis=1)
    # The part of the picture the horizon is in: the views look level.
    step, y = max((np.abs(p[y - 1] - p[y + 1]).max(), y) for y in range(int(height * 0.42), int(height * 0.68)))
    show = lambda row: ",".join(str(int(round(v))) for v in p[row])
    print(f"{os.path.basename(path):34s} step {step:5.1f} at row {y} of {height}  above {show(y - 2)}  below {show(y + 2)}")
