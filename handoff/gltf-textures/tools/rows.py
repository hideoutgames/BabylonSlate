# python3 rows.py <out.png> <height> <a.png,b.png,...> ...   one row of pictures side by side for each argument. Needs Pillow.
import sys
from PIL import Image
height=int(sys.argv[2]); rows=[]
for row in sys.argv[3:]:
    images=[Image.open(p).convert("RGB") for p in row.split(",")]
    rows.append([i.resize((round(i.width*height/i.height),height)) for i in images])
sheet=Image.new("RGB",(max(sum(i.width+6 for i in r) for r in rows),(height+6)*len(rows)),"white")
for y,r in enumerate(rows):
    x=0
    for i in r: sheet.paste(i,(x,y*(height+6))); x+=i.width+6
sheet.save(sys.argv[1])
