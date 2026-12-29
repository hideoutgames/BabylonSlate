# python3 measure-checker.py <viewport.png> ...   the mean red of the checker model's three strips. Needs Pillow.
# Made for `models handoff/gltf-textures/checker::el=18,play=0` at its default zoom. Wall and floor, 0 to 255.
import sys
from PIL import Image
for path in sys.argv[1:]:
    image=Image.open(path).convert("RGB"); w,h=image.size
    def mean(x,y):
        part=image.crop((int(w*x)-8,int(h*y)-8,int(w*x)+8,int(h*y)+8)); return round(sum(part.getpixel((a,b))[0] for a in range(16) for b in range(16))/256)
    print(path,{name:{"wall":mean(a,.40),"floor":mean(b,.70)} for name,a,b in(("left, encoded",.36,.31),("middle, uncompressed",.50,.50),("right, plain gray",.63,.70))})
