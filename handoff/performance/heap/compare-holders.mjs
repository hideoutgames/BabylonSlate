// node --max-old-space-size=12000 compare-holders.mjs <a.heapsnapshot> <b.heapsnapshot> [depth 4]: size by what holds it
import {readFileSync} from "node:fs";
function load(f){const s=JSON.parse(readFileSync(f,"latin1"));const m=s.snapshot.meta,nf=m.node_fields,ef=m.edge_fields,n=s.nodes,e=s.edges,w=nf.length,ew=ef.length;
 const ET=m.edge_types[0],T=m.node_types[0],iS=nf.indexOf("self_size"),iC=nf.indexOf("edge_count"),N=n.length/w;
 const start=new Uint32Array(N+1);let p=0;for(let i=0;i<N;i++){start[i]=p;p+=n[i*w+iC]}start[N]=p;
 const par=new Int32Array(N).fill(-1),pe=new Int32Array(N).fill(-1),q=new Uint32Array(N);let h=0,t=0;q[t++]=0;par[0]=0;
 while(h<t){const u=q[h++];for(let k=start[u];k<start[u+1];k++){const ty=ET[e[k*ew]];if(ty==="weak"||ty==="shortcut")continue;const v=e[k*ew+2]/w;if(par[v]<0){par[v]=u;pe[v]=k;q[t++]=v}}}
 // subtree by BFS tree
 const sub=new Float64Array(N);for(let i=0;i<N;i++)sub[i]=n[i*w+iS];
 for(let i=t-1;i>0;i--)sub[par[q[i]]]+=sub[q[i]];
 const label=v=>{const k=pe[v],ty=ET[e[k*ew]],x=e[k*ew+1];return ty==="element"||ty==="hidden"?"[]":s.strings[x].replace(/part of key.*|\/ .*|\d{3,}|@\d+/g,"#").slice(0,40)};
 const agg=new Map();
 for(let i=1;i<t;i++){const v=q[i];const sz=n[v*w+iS];if(!sz)continue;const names=[];let u=v;let last="";while(u!==0){const l=label(u);u=par[u];if(l.length<=2&&l!=="[]")continue;if(l===last)continue;last=l;if(/^(context|map|table|elements|properties|shared|code|__proto__|system)$/.test(l))continue;names.push(l)}
  const segs=names.slice(0,Number(process.argv[4]??4)).reverse().join(".");const a=agg.get(segs)??[0,0];a[0]+=sz;a[1]++;agg.set(segs,a)}
 return agg}
const a=load(process.argv[2]),b=load(process.argv[3]);
for(const r of [...new Set([...a.keys(),...b.keys()])].map(k=>{const x=a.get(k)??[0,0],y=b.get(k)??[0,0];return[k,y[0]-x[0],x,y]}).sort((p,q)=>Math.abs(q[1])-Math.abs(p[1])).slice(0,45))console.log((r[1]/1024).toFixed(0).padStart(7),"KB",(r[2][0]/1024).toFixed(0),"->",(r[3][0]/1024).toFixed(0),`n ${r[2][1]}->${r[3][1]}`,r[0]);
