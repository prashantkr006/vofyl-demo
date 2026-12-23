// Calls in the browser: the microphone, a call between two browsers, a recording that survives a bad network, and talking with the AI
let CTX;const ctx=()=>{CTX??=new AudioContext();if(CTX.state=='suspended')CTX.resume();return CTX};
async function mic(){if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('This browser can\'t use a microphone here. Use a current version of Chrome, Edge, Firefox or Safari.');
 try{return await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){throw new Error(e.name=='NotFoundError'?'No microphone was found. Plug one in and try again.':e.name=='NotReadableError'?'Another app is using the microphone. Close it and try again.':'The microphone is blocked. Allow it from the icon beside the web address, then try again.')}}
const hush=s=>s?.getTracks().forEach(t=>t.stop());

// Parts of a recording wait here until the server has them, even if this page is closed
const store={open:()=>new Promise((ok,no)=>{const r=indexedDB.open('calls',1);r.onupgradeneeded=()=>r.result.createObjectStore('parts');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)}),
 async do(mode,f){try{const d=await store.open();return await new Promise((ok,no)=>{const t=d.transaction('parts',mode),r=f(t.objectStore('parts'));t.oncomplete=()=>{d.close();ok(r.result)};t.onerror=()=>{d.close();no(t.error)}})}catch{return null}},
 put:(k,v)=>store.do('readwrite',s=>s.put(v,k)),del:k=>store.do('readwrite',s=>s.delete(k)),keys:()=>store.do('readonly',s=>s.getAllKeys()),get:k=>store.do('readonly',s=>s.get(k))};

class Recording{ // left: this side, right: the other side
 constructor(cid,n,note=()=>{}){Object.assign(this,{cid,n,note,count:0,left:[],going:false,mem:new Map()});const c=ctx();this.mix=c.createChannelMerger(2);this.out=c.createMediaStreamDestination();this.out.channelCount=2;this.gains=[0,1].map(i=>{const g=c.createGain();g.connect(this.mix,0,i);return g});this.mix.connect(this.out);this.nodes=[]}
 side(i,stream){const c=ctx();this.nodes[i]?.disconnect();const src=c.createMediaStreamSource(stream),one=c.createGain();one.channelCount=1;one.channelCountMode='explicit';src.connect(one).connect(this.gains[i]);this.nodes[i]=one}
 begin(){const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));this.rec=new MediaRecorder(this.out.stream,{mimeType:type,audioBitsPerSecond:64000});
  this.rec.ondataavailable=async e=>{if(!e.data.size)return;const i=this.count++;this.mem.set(i,e.data);this.left.push(i);await store.put([this.cid,this.n,i],e.data);this.push()};this.rec.start(3000)}
 alive(){pulse.beat(this.cid,this.n);this.beat=setInterval(()=>pulse.beat(this.cid,this.n),3000)}
 pause(on){this.gains.forEach(g=>g.gain.value=on?0:1)}
 async push(){if(this.going)return;this.going=true;try{while(this.left.length){const i=this.left[0];await firmly(()=>upload('part',{call:this.n,n:i},this.mem.get(i),20000),this.closing?6:1000,this.note);this.left.shift();this.mem.delete(i);store.del([this.cid,this.n,i])}}catch(e){this.dead=e.code==410||e.code==404;if(this.dead)this.left=[];else this.note('Reconnecting')}finally{this.going=false}}
 async end(result){this.closing=true;try{return await this.finish(result)}finally{clearInterval(this.beat);if(!this.left.length)pulse.stop(this.cid,this.n)}}
 async finish(result){if(this.rec&&this.rec.state!='inactive')await new Promise(ok=>{this.rec.onstop=ok;this.rec.stop()});await zz(80);for(let t=0;t<40&&(this.going||this.left.length)&&!this.dead;t++){this.push();await zz(300)}this.nodes.forEach(x=>x?.disconnect());
  if(this.left.length)throw new Offline();return firmly(()=>api('call_stop',{id:this.cid,call:this.n,parts:this.count,result,anyway:true}),6,this.note)}}
// A small sign of life for each call this browser is recording, so another tab, or this page after a crash, knows whether it's still going
const pulse={mine:new Set(),beat:(cid,n)=>{pulse.mine.add(cid+'/'+n);try{localStorage.setItem(`call/${cid}/${n}`,Date.now())}catch{}},stop:(cid,n)=>{pulse.mine.delete(cid+'/'+n);try{localStorage.removeItem(`call/${cid}/${n}`)}catch{}},all:()=>{try{return Object.keys(localStorage).filter(k=>k.startsWith('call/')).map(k=>[k.slice(5),+localStorage[k]])}catch{return[]}}};
// After a crash, a reload or a dead battery: send what was kept, and close the call. Calls that are still going are left alone.
addEventListener('pagehide',()=>{for(const k of pulse.mine)try{localStorage['call/'+k]=1}catch{}});
let rescuing=false;
async function rescue(){if(rescuing)return 0;rescuing=true;let saved=0;try{const calls=new Map(),live=new Set();for(const[k,t]of pulse.all())Date.now()-t<15000?live.add(k):calls.set(k,[]);for(const p of await store.keys()||[]){const k=p[0]+'/'+p[1];if(live.has(k))continue;calls.has(k)||calls.set(k,[]);calls.get(k).push(p)}
 for(const[k,parts]of calls){const[cid,n]=k.split('/').map(Number);try{for(const p of parts){const b=await store.get(p);try{await upload('part',{call:n,n:p[2]},b,30000)}catch(e){if(e.offline||e.code==401)throw e}await store.del(p)}const r=await api('call_stop',{id:cid,call:n,result:'dropped',anyway:true});if(['reading','cut off'].includes(r.state))saved++}catch(e){if(e.offline||e.code==401)return saved}pulse.stop(cid,n)}}finally{rescuing=false}return saved}

// Two browsers in one call. send and listen carry the small messages that let them find each other.
class Line{
 constructor({who,ice,send,listen,on}){Object.assign(this,{who,ice,send,listen,on,after:0,open:true,late:0})}
 async start(stream){this.mine=stream;this.poll()}
 fresh(){this.pc?.close();const pc=this.pc=new RTCPeerConnection({iceServers:this.ice});this.wait=[];this.mine.getTracks().forEach(t=>pc.addTrack(t,this.mine));pc.onicecandidate=e=>e.candidate&&this.tell({ice:e.candidate.toJSON()});pc.ontrack=e=>this.on.sound(e.streams[0]||new MediaStream([e.track]));
  pc.onconnectionstatechange=()=>{if(pc!=this.pc)return;const s=pc.connectionState;this.on.state(s);clearTimeout(this.again);if(this.who=='agent'&&this.open&&(s=='failed'||s=='disconnected'))this.again=setTimeout(()=>this.open&&pc==this.pc&&pc.connectionState!='connected'&&this.offer(),s=='failed'?500:4000)};return pc}
 tell(b){return firmly(()=>this.send(b),6).catch(()=>{})}
 async offer(){const pc=this.fresh();await pc.setLocalDescription(await pc.createOffer());await this.tell({offer:pc.localDescription.sdp});this.again=setTimeout(()=>this.open&&pc==this.pc&&pc.connectionState!='connected'&&this.offer(),15000)}
 async got(b){if(b.join){this.on.join(b);if(this.who=='agent')await this.offer()}else if(b.offer){const pc=this.fresh();await pc.setRemoteDescription({type:'offer',sdp:b.offer});await pc.setLocalDescription(await pc.createAnswer());await this.tell({answer:pc.localDescription.sdp});this.flush()}
  else if(b.answer){if(this.pc?.signalingState=='have-local-offer'){await this.pc.setRemoteDescription({type:'answer',sdp:b.answer});this.flush()}}
  else if(b.ice){if(this.pc?.remoteDescription)await this.pc.addIceCandidate(b.ice).catch(()=>{});else(this.wait??=[]).push(b.ice)}else if(b.bye)this.on.bye()}
 flush(){for(const i of this.wait.splice(0))this.pc.addIceCandidate(i).catch(()=>{})}
 async poll(){while(this.open){try{const r=await this.listen(this.after,this.lost);this.lost=false;this.on.net(true);if(!this.open)return;for(const m of r.new){this.after=m.n;try{await this.got(m.body)}catch(e){console.warn(e.name)}}this.on.other(r.other);if(!['waiting','live'].includes(r.state)){this.open=false;return this.on.over(r.state)}}catch(e){if(e.code==404||e.code==410){this.open=false;return this.on.over('gone')}this.lost=true;this.on.net(false);await zz(1500)}}}
 async swap(stream){this.mine=stream;const t=stream.getAudioTracks()[0],s=this.pc?.getSenders().find(x=>x.track?.kind=='audio'||!x.track);if(s)await s.replaceTrack(t)}
 close(){this.open=false;clearTimeout(this.again);this.pc?.close()}}

// A talk with the AI: it speaks, you answer by just talking, and you can cut in. Typing always works too.
class Talk{
 constructor(o){Object.assign(this,{at:0,on:true,fill:0,hands:false},o)} // turn(d), sound(i), listen(blob), line(x,i), status(s), over(result)
 async begin(lines){for(const x of lines)this.add(x);if(lines.length)await this.speak(this.at-1);this.idle()}
 add(x){this.line(x,this.at++)}
 async speak(i){if(!this.on)return;this.status('speaking');const a=this.audio=new Audio(this.sound(i));let done;this.cut=()=>{a.pause();done?.()};if(this.hands)this.ear(true);
  await new Promise(ok=>{done=ok;const t=setTimeout(ok,45000);a.onended=()=>{clearTimeout(t);ok()};a.onerror=()=>{clearTimeout(t);setTimeout(ok,1200)};a.play().catch(e=>{if(e.name!='NotAllowedError')return;this.status('press');document.addEventListener('click',()=>{this.status('speaking');a.play().catch(ok)},{once:true})})});this.cut=null}
 idle(){if(!this.on||this.busy)return;if(this.hands){if(!this.talking)this.ear(false);this.status('listening')}else this.status('your turn')}
 async take(d){if(!this.on||this.busy)return;this.busy=true;this.cut?.();this.deaf();this.status('thinking');const f=setTimeout(()=>{if(this.busy&&this.on&&d.what!='quiet'&&!d.pretend){const a=new Audio('/filler/'+(this.fill++%4));this.small=a;a.play().catch(()=>{})}},1300);let r;
  try{r=await firmly(()=>this.turn({...d,at:this.at}),7,s=>this.status(s?'reconnecting':'thinking'))}catch(e){clearTimeout(f);this.busy=false;if(e.code==410||e.code==404)return this.finish('over');if(e.code==402||e.code==429){say(e.message,true);return this.finish('stop')}this.status('lost');throw e}
  clearTimeout(f);this.small?.pause();if(!this.on)return;const mine=r.lines.filter((x,j)=>r.from+j>=this.at);for(const x of mine){this.add(x);if(x.who=='Agent'||d.pretend){if(d.pretend&&x.who=='Customer')this.status('customer');await this.speak(this.at-1)}if(!this.on)return}
  this.busy=false;if(r.end!='go on')return this.finish(r.end);this.idle();return true}
 finish(result){if(!this.on)return;this.on=false;this.cut?.();this.deaf();hush(this.stream);this.over(result)}
 // Hands-free listening: a steady look at how loud it is, against how loud the room is
 async handsFree(on){if(on){this.stream=await mic();const c=ctx();this.level=c.createAnalyser();this.level.fftSize=1024;c.createMediaStreamSource(this.stream).connect(this.level);this.room=.008;this.hands=true;this.stream.getAudioTracks()[0].onended=()=>{this.handsFree(false);say('The microphone went away. Type your answers, or turn it on again.',true)};if(!this.busy&&!this.cut)this.idle()}else{this.hands=false;this.deaf();hush(this.stream);this.stream=null;this.idle()}}
 loud(){const b=this.buf??=new Float32Array(1024);this.level.getFloatTimeDomainData(b);let s=0;for(const x of b)s+=x*x;return Math.sqrt(s/b.length)}
 deaf(){clearInterval(this.watch);this.watch=null;this.talking=false;if(this.rec&&this.rec.state!='inactive'){this.rec.onstop=null;this.rec.stop()}this.rec=null}
 tape(){if(this.rec&&this.rec.state!='inactive'){this.rec.onstop=null;this.rec.stop()}const parts=[],r=this.rec=new MediaRecorder(this.stream);r.ondataavailable=e=>parts.push(e.data);r.parts=parts;r.start(250)}
 ear(over){ // over: the AI is still speaking, so only clear speech counts as cutting in
  if(!this.stream)return;if(!over&&this.watch&&this.talking)return;clearInterval(this.watch);this.tape();let hot=0,cold=0,from=Date.now(),began=0;
  this.watch=setInterval(()=>{if(!this.hands||!this.on)return this.deaf();const v=this.loud(),bar=Math.max(.012,this.room*3)*(over&&!this.talking?2.2:1),t=Date.now();if(!this.talking&&v<bar)this.room=this.room*.97+v*.03;
   if(v>bar){hot+=50;cold=0;if(!this.talking&&hot>=(over?300:150)){this.talking=true;began=t;if(over&&this.cut){this.cut();over=false}this.status('hearing')}}else{hot=0;cold+=50}
   if(this.talking&&(cold>=1000||t-began>60000)){clearInterval(this.watch);this.watch=null;this.talking=false;const r=this.rec;r.onstop=()=>this.heard(new Blob(r.parts,{type:r.mimeType}));r.stop();this.rec=null}
   else if(!over&&!this.talking&&!this.busy&&t-from>12000){this.deaf();this.take({what:'quiet'}).catch(()=>{})}},50)}
 async heard(blob){if(!this.on)return;this.status('thinking');try{const r=await firmly(()=>this.listen(blob),6,s=>this.status(s?'reconnecting':'thinking'));await this.take({text:r.text,voice:true})}catch(e){if(e.code==410)return this.finish('over');say(e.message,true);this.busy=false;this.idle()}}
 async type(t){for(let i=0;this.on&&this.busy&&i<400;i++){this.cut?.();await zz(100)}this.deaf();await this.take({text:t})}}
