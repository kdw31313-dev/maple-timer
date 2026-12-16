const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
async function sign(secret, data) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(data)));
}
const hex = bytes => Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
function match(a,b) {
  if (!a || a.length!==b.length) return false;
  let diff=0;
  for (let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function token(env,nonce) {
  const out=new Uint8Array(32);
  out.set(nonce);
  out.set((await sign(env.DEVICE_SECRET,'device:'+b64(nonce))).slice(0,16),16);
  return b64(out);
}
export async function watchTicket(env,id,until=Date.now()+600000) {
  const tag=hex((await sign(env.DEVICE_SECRET,'watch:'+id+':'+until)).slice(0,16));
  return 'mt1.'+id+'.'+until+'.'+tag;
}
export async function validDevice(header,env) {
  if (!env.DEVICE_SECRET || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header||'')) return false;
  const raw=header.slice(7);
  const nonce=Uint8Array.from(atob(raw.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0)).slice(0,16);
  return match(raw,await token(env,nonce)) && new DataView(nonce.buffer).getUint32(0)>Date.now()/1000;
}
// 단일 객체에서 코드 발급 및 소진 순서를 보장한다. 사진이나 코드 원문을 디스크에 쓰지 않는다.
export class Pairing {
  constructor(state,env) { this.env=env; this.state=state; }
  async alarm() {
    const entry=await this.state.storage.get('pending');
    if (entry && entry.until<=Date.now()) await this.state.storage.delete('pending');
    await this.state.storage.delete('proofs');
  }
  webSocketClose(ws,code) { ws.close(code===1000?1000:1001); }
  webSocketError(ws) { ws.close(1011); }
  webSocketMessage(ws) { ws.close(1008); }
  async fetch(request) {
    const id=request.headers.get('X-Event');
    if (id && /^[a-f0-9]{24}$/.test(id)) {
      if (request.headers.get('Upgrade')==='websocket') {
        const [client,server]=Object.values(new WebSocketPair());
        this.state.acceptWebSocket(server,[id]);
        return new Response(null,{status:101,webSocket:client});
      }
      for(const socket of this.state.getWebSockets(id)){
        try{socket.send('unsure');socket.close(1000);}catch{}
      }
      return Response.json({ok:true});
    }
    if (new URL(request.url).pathname==='/issue') {
      const proof=request.headers.get('X-Proof');
      if(proof){
        const seen=(await this.state.storage.get('proofs')||[]).filter(x=>x.until>Date.now());
        if(seen.length>=30||seen.some(x=>x.proof===proof))return Response.json({ok:false},{status:403});
        await this.state.storage.put('proofs',[...seen,{proof,until:Date.now()+150000}]);
      }
      const code=hex(crypto.getRandomValues(new Uint8Array(10)));
      const until=Date.now()+300000;
      const digest=hex(await sign(this.env.DEVICE_SECRET,'code:'+code));
      await this.state.storage.put('pending',{until,digest});
      await this.state.storage.setAlarm(until);
      return Response.json({code});
    }
    const input=await request.text();
    const digest=hex(await sign(this.env.DEVICE_SECRET,'code:'+input));
    const granted=await this.state.blockConcurrencyWhile(async()=>{
      const entry=await this.state.storage.get('pending');
      if(!entry || Date.now()>=entry.until || !match(digest,entry.digest)) return false;
      return this.state.storage.delete('pending');
    });
    if(!granted)return Response.json({ok:false},{status:403});
    const nonce=crypto.getRandomValues(new Uint8Array(16));
    new DataView(nonce.buffer).setUint32(0,Math.floor(Date.now()/1000)+365*86400);
    return Response.json({ok:true,relayKey:await token(this.env,nonce)});
  }
}
export async function attachButtons(outgoing,env,id,caption) {
  const tag=hex((await sign(env.TELEGRAM_BOT_TOKEN,'mt1:'+env.TELEGRAM_CHAT_ID+':'+caption)).slice(0,12));
  const buttons=['실제 거탐','오탐','애매함'].map((text,i)=>({text,callback_data:'mt1:'+id+':'+i+':'+tag}));
  outgoing.set('reply_markup',JSON.stringify({inline_keyboard:[buttons]}));
  const offset=caption.indexOf('감지 근거 ');
  if(offset>=0)outgoing.set('caption_entities',JSON.stringify([{type:'expandable_blockquote',offset,length:caption.length-offset}]));
}
