// node --max-old-space-size=12000 compare-types.mjs <a.heapsnapshot> <b.heapsnapshot>: self size by type and constructor
import {readFileSync} from "node:fs";
// file may be close to 512MB string limit; fine at 340MB
function load(f){const s=JSON.parse(readFileSync(f,"latin1"));const m=s.snapshot.meta,nf=m.node_fields,n=s.nodes,w=nf.length;
 const T=m.node_types[0],iT=nf.indexOf("type"),iN=nf.indexOf("name"),iS=nf.indexOf("self_size"),by=new Map(),ty=new Map();
 for(let i=0;i<n.length;i+=w){const t=T[n[i+iT]],sz=n[i+iS];let name=s.strings[n[i+iN]];
  if(t==="string"||t==="concatenated string"||t==="sliced string")name=`len~${2**Math.round(Math.log2(name.length+1))}`;
  if(t==="number")name="";
  const k=t+" | "+name.slice(0,90).replace(/\n/g," ");const a=by.get(k)??[0,0];a[0]+=sz;a[1]++;by.set(k,a);const b=ty.get(t)??[0,0];b[0]+=sz;b[1]++;ty.set(t,b)}
 return {by,ty}}
const A=load(process.argv[2]),B=load(process.argv[3]);
function diff(a,b,n){const ks=new Set([...a.keys(),...b.keys()]);return [...ks].map(k=>{const x=a.get(k)??[0,0],y=b.get(k)??[0,0];return[k,y[0]-x[0],x[0],y[0],x[1],y[1]]}).sort((p,q)=>Math.abs(q[1])-Math.abs(p[1])).slice(0,n)}
for(const [m,n] of [["ty",14],["by",60]]){console.log("==",m);for(const r of diff(A[m],B[m],n))console.log((r[1]/1024).toFixed(0).padStart(7)+" KB",(r[2]/1024).toFixed(0),"->",(r[3]/1024).toFixed(0),`n ${r[4]}->${r[5]}`,r[0])}
