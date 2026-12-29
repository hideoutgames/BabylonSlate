// node make-checker.mjs <folder> [size=512] [shift=3]   writes checker.gltf, check.png and gray.png. Squares are 2^shift texels.
// `4096 0` makes one-texel squares that must shrink to be stored, for the resize.
import fs from "node:fs"; import zlib from "node:zlib";
const crcT=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0});
const crc=(b)=>{let c=~0;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return ~c>>>0};
const chunk=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),o=Buffer.alloc(b.length+8);o.writeUInt32BE(d.length,0);b.copy(o,4);o.writeUInt32BE(crc(b),b.length+4);return o};
const png=(n,f)=>{const raw=Buffer.alloc(n*(n*3+1));for(let y=0;y<n;y++)for(let x=0;x<n;x++)raw.fill(f(x,y),y*(n*3+1)+1+x*3,y*(n*3+1)+4+x*3);const h=Buffer.alloc(13);h.writeUInt32BE(n,0);h.writeUInt32BE(n,4);h[8]=8;h[9]=2;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",h),chunk("IDAT",zlib.deflateSync(raw)),chunk("IEND",Buffer.alloc(0))])};
const dir=process.argv[2], size=Number(process.argv[3]??512), shift=Number(process.argv[4]??3);
fs.writeFileSync(dir+"/check.png",png(size,(x,y)=>((x>>shift)+(y>>shift))%2?255:0)); fs.writeFileSync(dir+"/gray.png",png(64,()=>188));
const quads=[]; // corners, uv repeat, material
const wall=(x0,x1,m)=>quads.push([[x0,0,0],[x1,0,0],[x1,1.6,0],[x0,1.6,0],(x1-x0)*8,1.6*8,m]);
const floor=(x0,x1,m)=>quads.push([[x0,0,4],[x1,0,4],[x1,0,0],[x0,0,0],(x1-x0)*2,4*2,m]);
wall(-1.5,-.5,0);wall(-.5,.5,2);wall(.5,1.5,1);floor(-1.5,-.5,0);floor(-.5,.5,2);floor(.5,1.5,1);
const f=[],idx=[0,1,2,0,2,3],bv=[],acc=[],prims=[];let off=0;const parts=[];const add=(a,type,ct,extra={})=>{const b=Buffer.from(a.buffer);parts.push(b);bv.push({buffer:0,byteOffset:off,byteLength:b.length});acc.push({bufferView:bv.length-1,componentType:ct,type,count:a.length/{SCALAR:1,VEC2:2,VEC3:3}[type],...extra});off+=b.length;return acc.length-1};
const ii=add(new Uint32Array(idx),"SCALAR",5125);
for(const [a,b,c,d,u,v,m] of quads){const p=[a,b,c,d];prims.push({indices:ii,material:m,attributes:{POSITION:add(new Float32Array(p.flat()),"VEC3",5126,{min:[0,1,2].map(i=>Math.min(...p.map(q=>q[i]))),max:[0,1,2].map(i=>Math.max(...p.map(q=>q[i])))}),TEXCOORD_0:add(new Float32Array([0,v,u,v,u,0,0,0]),"VEC2",5126)}})}
const mat=(name,index)=>({name,doubleSided:true,extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index}}});
fs.writeFileSync(dir+"/checker.gltf",JSON.stringify({asset:{version:"2.0"},extensionsUsed:["KHR_materials_unlit"],scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:prims}],materials:[mat("Check",0),mat("Gray",1),mat("Hard",2)],images:[{uri:"check.png"},{uri:"gray.png"}],samplers:[{},{magFilter:9728,minFilter:9987}],textures:[{source:0,sampler:0},{source:1,sampler:0},{source:0,sampler:1}],buffers:[{byteLength:off,uri:"data:application/octet-stream;base64,"+Buffer.concat(parts).toString("base64")}],bufferViews:bv,accessors:acc}));
