// node --max-old-space-size=12000 disposed-meshes.mjs <a.heapsnapshot>: disposed Babylon meshes still held, and by whom
import {readFileSync} from "node:fs";
const s=JSON.parse(readFileSync(process.argv[2],"latin1"));const m=s.snapshot.meta,nf=m.node_fields,n=s.nodes,e=s.edges,w=nf.length,ew=m.edge_fields.length,ET=m.edge_types[0],NT=m.node_types[0],N=n.length/w,iC=nf.indexOf("edge_count");
const st=new Uint32Array(N+1);for(let i=0,p=0;i<N;i++){st[i]=p;p+=n[i*w+iC];st[i+1]=p}
const P=(i,name)=>{if(i<0)return -1;for(let k=st[i];k<st[i+1];k++)if((ET[e[k*ew]]==="property"||ET[e[k*ew]]==="internal")&&s.strings[e[k*ew+1]]===name)return e[k*ew+2]/w;return -1};
const dead=new Set();for(let i=0;i<N;i++){if(P(i,"_internalAbstractMeshDataInfo")<0)continue;const d=P(P(i,"_nodeDataStorage"),"_isDisposed");if(d>=0&&s.strings[n[d*w+1]]==="true")dead.add(i)}
console.log("dead",dead.size);
// BFS from root, avoiding passing through dead meshes; report how each dead mesh is first reached
const par=new Int32Array(N).fill(-1),pe=new Int32Array(N),q=new Uint32Array(N);let h=0,t=0;q[t++]=0;par[0]=0;
while(h<t){const u=q[h++];if(dead.has(u))continue;for(let k=st[u];k<st[u+1];k++){const ty=ET[e[k*ew]];if(ty==="weak")continue;const v=e[k*ew+2]/w;if(par[v]<0){par[v]=u;pe[v]=k;q[t++]=v}}}
const lab=v=>{const k=pe[v],ty=ET[e[k*ew]],x=e[k*ew+1];return ty==="element"||ty==="hidden"?"[]":s.strings[x].slice(0,70)};
const c=new Map();let direct=0;for(const d of dead){if(par[d]<0)continue;direct++;const parts=[];let u=d;for(let i=0;i<13&&u!==0;i++){parts.push(lab(u)+"<"+s.strings[n[par[u]*w+1]].slice(0,18)+">");u=par[u]}const k=parts.reverse().join(" . ").replace(/\d{3,}/g,"#");c.set(k,(c.get(k)??0)+1)}
console.log("reached without passing another dead one",direct);for(const[k,v]of[...c].sort((a,b)=>b[1]-a[1]).slice(0,8))console.log(v,k);
