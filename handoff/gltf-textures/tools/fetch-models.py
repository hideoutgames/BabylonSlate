# python3 fetch-models.py <model>[@variant] ...   fetches Khronos sample models into .cache/handoff/models (ignored by git).
# Never commit them or pictures of them: their licenses differ and this repository is public.
import json,os,sys,urllib.parse,subprocess,concurrent.futures as cf
root=os.path.join(os.environ.get('HANDOFF_WORK','.cache/handoff'),'models'); wanted=sys.argv[1:]
B='https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/'
def get(rel):
    out=os.path.join(root,rel)
    if os.path.exists(out) and os.path.getsize(out): return True
    os.makedirs(os.path.dirname(out),exist_ok=True)
    r=subprocess.run(['curl','-sSf','--retry','3','--max-filesize','80000000','-o',out,B+urllib.parse.quote(rel)],capture_output=True,text=True)
    if r.returncode: print('FAIL',rel,r.stderr.strip()[:120])
    return r.returncode==0
get('model-index.json'); idx={m['name']:m for m in json.load(open(root+'/model-index.json'))}
def one(w):
    name,_,var=w.partition('@'); var=var or 'glTF'
    m=idx[name]; f=m['variants'][var]
    get(f'{name}/{m["screenshot"]}'); get(f'{name}/README.md')
    rel=f'{name}/{var}/{f}'
    if not get(rel): return
    if f.endswith('.gltf'):
        j=json.load(open(os.path.join(root,rel)))
        for x in j.get('images',[])+j.get('buffers',[]):
            u=x.get('uri')
            if u and not u.startswith('data:'):
                p=os.path.normpath(f'{name}/{var}/{urllib.parse.unquote(u)}')
                if p.startswith(name+'/'): get(p)
with cf.ThreadPoolExecutor(8) as ex: list(ex.map(one,wanted))
