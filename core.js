// Small helpers every page uses
const $=s=>document.querySelector(s),zz=ms=>new Promise(r=>setTimeout(r,ms));
const el=(t,a={},...k)=>{const e=document.createElement(t);for(const[n,v]of Object.entries(a)){if(v==null||v===false)continue;n in e&&!['list','type'].includes(n)?e[n]=v:e.setAttribute(n,v)}e.append(...k.flat(Infinity).filter(x=>x!=null&&x!==false));return e};
let timer;
const say=(t,bad)=>{const s=$('#say');s.textContent=t;s.className=bad?'err':'';clearTimeout(timer);timer=setTimeout(()=>s.textContent='',bad?9000:4000)};
class Offline extends Error{constructor(){super("You're offline, or the connection dropped. Nothing is lost. We'll keep trying.");this.offline=true}}
let OUT=()=>{};  // what to do when the session has ended
async function call(url,type,body,ms=300000){const stop=new AbortController(),t=setTimeout(()=>stop.abort(),ms);let r;try{r=await fetch(url,{method:'POST',headers:{'Content-Type':type},body,signal:stop.signal})}catch{throw new Offline()}finally{clearTimeout(t)}
 let j;try{j=await r.json()}catch{throw new Offline()}if(!r.ok){const e=new Error(j.error||'Please try again.');e.code=r.status;if(r.status==401)OUT();throw e}return j}
const api=(what,d={},ms)=>call('/api/'+what,'application/json',JSON.stringify(d),ms);
const upload=(what,q,blob,ms)=>call('/upload/'+what+'?'+new URLSearchParams(q),'application/octet-stream',blob,ms);
// Tries again while the network is away. Only for steps that are safe to send twice.
async function firmly(f,tries=8,note=()=>{}){for(let i=0;;i++)try{const r=await f();note('');return r}catch(e){if(!e.offline&&e.code!=503&&e.code!=502||i>=tries)throw e;note('Reconnecting');await zz(Math.min(8000,600*2**i))}}
const act=async(b,f,wait)=>{const t=b?.textContent;if(b){if(b.disabled)return;b.disabled=true;if(wait)b.textContent=wait}try{return await f()}catch(e){say(e.message,true)}finally{if(b){b.disabled=false;if(wait)b.textContent=t}}};
const btn=(t,f,c='b',wait)=>{const b=el('button',{className:c,type:'button'},t);b.onclick=()=>act(b,f,wait);return b};
const field=(l,i,hint)=>el('label',{},l,hint?el('span',{className:'hint'},hint):null,i);
const inp=(a={})=>el('input',{autocomplete:'off',...a});
const pick=(list,v,a={})=>el('select',a,list.map(x=>{const[k,l]=Array.isArray(x)?x:[x,x];return el('option',{value:k,selected:k==v},l)}));
const form=(kids,go,label,wait)=>{const b=el('button',{className:'b',type:'submit'},label),f=el('form',{noValidate:true},kids,el('p',{className:'noprint'},b));f.onsubmit=e=>{e.preventDefault();act(b,go,wait)};return f};
const tick=(t,on)=>{const c=el('input',{type:'checkbox',checked:!!on});return[c,el('label',{className:'tick'},c,el('span',{},t))]};
const show=(...k)=>{$('#main').replaceChildren(...k.flat(Infinity).filter(Boolean));scrollTo(0,0)};
const card=(t,...k)=>el('div',{className:'card'},t?el('h2',{},t):null,k);
const many=(n,one,more)=>n+' '+(n==1?one:more||one+'s');
const day=d=>new Date(d+'T12:00').toLocaleDateString('en-US',{day:'numeric',month:'short',year:'numeric'});
const tel=p=>p?`(${p.slice(0,3)}) ${p.slice(3,6)}-${p.slice(6)}`:'';
const clock=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
const copy=async t=>{try{await navigator.clipboard.writeText(t);say('Copied.')}catch{say('Select the text and copy it.',true)}};
const linkBox=(url,label)=>{const i=inp({value:url,readOnly:true});i.onfocus=()=>i.select();return el('div',{className:'row'},el('div',{className:'grow'},field(label,i)),btn('Copy',()=>copy(url),'b s'))};
