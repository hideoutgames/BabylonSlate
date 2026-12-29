# python3 compare-pictures.py <before.png> <after.png> [difference.png]   the share of pixels more than 8 apart. Needs Pillow.
import sys
from PIL import Image,ImageChops
a,b=[Image.open(p).convert("RGB") for p in sys.argv[1:3]]
d=ImageChops.difference(a,b).convert("L"); h=d.histogram()
print("over 8: %.2f%%, largest %d"%(100*sum(h[9:])/sum(h),max(i for i,v in enumerate(h) if v)))
if len(sys.argv)>3: d.point(lambda v:min(255,v*6)).save(sys.argv[3])
