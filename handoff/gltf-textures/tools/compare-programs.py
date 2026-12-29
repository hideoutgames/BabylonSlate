# python3 compare-programs.py <before-programs.json> <after-programs.json>   the shader programs that only one version links.
import json,re,sys
# Names count Materials up, so they differ from run to run.
load=lambda p:[re.sub(r"nodeMaterial\d+","nodeMaterial",s) for s in json.load(open(p))]
a,b=map(load,sys.argv[1:3])
print("programs",len(a),len(b))
for name,mine,other in(("only before",a,b),("only after",b,a)):
    for s in sorted(set(mine)-set(other),key=len): print(name,len(s),"decodes a color in the shader" if re.search(r"#define ISGAMMA",s) else "no decode")
