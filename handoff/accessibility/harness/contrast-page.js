// Runs in the page of the Vite dev server: pairs every text, icon, pin and wire token with every surface of the two Haptic themes.
window.__contrast = async()=>{
const m=await import('/src/lib/editor-themes.ts');
const cv=document.createElement('canvas');cv.width=cv.height=1;const cx=cv.getContext('2d',{willReadFrequently:true});
const out=[];
for(const id of ['default','haptic-white','white','light']){const t=m.BUILT_IN_EDITOR_THEMES.find(x=>x.id===id)||null;if(!t)continue;out.push(t.name)}
const names=m.BUILT_IN_EDITOR_THEMES.map(t=>t.id+':'+t.name);
const rows=[];
const themes=m.BUILT_IN_EDITOR_THEMES.filter(t=>/^(default|haptic)/i.test(t.id)||/Haptic/.test(t.name));
for(const t of themes){const dark=m.themeColorScheme(t.colors)==='dark';
 const host=document.createElement('div');host.className=dark?'dark':'';document.body.append(host);
 // light tokens live on :root of a document; use an iframe for each
 const fr=document.createElement('iframe');document.body.append(fr);const d=fr.contentDocument;for(const s of document.querySelectorAll('style,link[rel=stylesheet]'))d.head.append(s.cloneNode(true));await new Promise(r=>setTimeout(r,600));
 d.documentElement.className=dark?'dark':'';for(const[k,v]of Object.entries(m.themeCssVariables(t.colors)))d.documentElement.style.setProperty(k.startsWith('--')?k:'--'+k,v);
 const el=d.createElement('span');d.body.append(el);
 const rgba=c=>{el.style.color='';el.style.color=c;const s=d.defaultView.getComputedStyle(el).color;cx.clearRect(0,0,1,1);cx.fillStyle=s;cx.fillRect(0,0,1,1);const p=cx.getImageData(0,0,1,1).data;return[p[0],p[1],p[2],p[3]/255]};
 const over=(a,b)=>[0,1,2].map(i=>a[i]*a[3]+b[i]*(1-a[3])).concat(1);
 const L=c=>{const f=c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*f[0]+.7152*f[1]+.0722*f[2]};
 const V=x=>x.startsWith('#')||x.includes('(')?x:`var(--${x})`;
 const cr=(fg,bgs)=>{let b=[0,0,0,1];for(const g of [].concat(bgs))b=over(rgba(V(g)),b);const c=over(rgba(V(fg)),b);const a=L(c),z=L(b);return (Math.max(a,z)+.05)/(Math.min(a,z)+.05)};
 const mix=(c,p)=>`color-mix(in oklab, var(--${c}) ${p}%, transparent)`;
 const S=['background','sidebar','card','panel-header','popover','control','muted','secondary','accent'];
 const add=(kind,min,fg,label,bg,bl)=>{const v=cr(fg,bg);rows.push([t.name,kind,label,bl,Math.round(v*100)/100,min])};
 for(const s of S){for(const[f,l]of[['foreground','Text'],['muted-foreground','Muted Text'],['destructive','Error Text'],['warning','Warning Text'],['success','Success Text'],['primary','Link']])add('text',4.5,f,l,s,s);
  add('text',4.5,mix('muted-foreground',80),'Muted Text 80%',s,s);add('text',4.5,mix('muted-foreground',60),'Muted Text 60%',s,s);add('text',4.5,mix('foreground',74),'Row Label 75%',s,s);add('text',4.5,mix('foreground',60),'Text 60%',s,s);
  for(const f of['selection','ring','brand-red','brand-amber','axis-x','axis-y','axis-z','input','border'])add('icon',3,f,f,s,s)}
 for(const[a,b]of[['primary-foreground','primary'],['destructive-foreground','destructive'],['play-foreground','play'],['stop-foreground','stop']])add('text',4.5,a,a,b,b);
 for(const b of['destructive','warning','success'])for(const s of['background','card','popover','sidebar'])add('text',4.5,b,b+' badge text',[s,mix(b,b==='destructive'?(dark?20:10):15)],b+' badge on '+s);
 const all=[...new Set([...Object.keys(m.themeCssVariables(t.colors)).map(k=>k.replace(/^--/,''))])];
 for(const n of all.filter(k=>/^node-(?!title)/.test(k)&&!/tape|stripe/.test(k)))add('text',4.5,'node-title-foreground','Node title',n,n);
 for(const n of all.filter(k=>/^pin-/.test(k)))add('icon',3,n,n,'graph-node','graph-node');
 for(const n of all.filter(k=>/^pin-/.test(k)))add('icon',3,n,n,'graph-canvas','graph-canvas (wire)');
 for(const n of all.filter(k=>/^asset-/.test(k)))for(const s of['sidebar','card','popover'])add('icon',3,n,n,s,s);
 for(const n of all.filter(k=>/^code-(?!bracket)/.test(k)))add('text',4.5,n,n,'background','background');
 for(const n of all.filter(k=>/^trace-/.test(k)))add('icon',3,n,n,'card','card');
 add('text',4.5,'foreground','Pin label','graph-node','graph-node');add('text',4.5,'muted-foreground','Muted Text','graph-node','graph-node');
 fr.remove();host.remove()}
return{names,rows}};
