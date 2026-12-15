// 게임 창의 최근 10초만 메모리에 둔다. 평소에는 파일을 만들지 않는다.
const WINDOW_MS = 10000;
export class ReplayBuffer {
  constructor() { this.reset(); }
  reset() { this.frames=[]; this.event=null; }
  push(at, jpeg) {
    this.frames.push({at,jpeg});
    this.frames=this.frames.filter(f=>f.at>=at-WINDOW_MS).slice(-60);
    if(this.event && at>this.event.at && at<=this.event.at+3000) this.event.frames.push({at,jpeg});
    if(this.event && at-this.event.at>600000)this.event=null;
  }
  since(at,ms) { return this.frames.filter(f=>f.at>=at-ms && f.at<=at); }
  mark(at,id) {
    this.event={at,id,frames:this.since(at,3000)};
    return this.event;
  }
}
async function openDB() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('maple-local-reviews',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('clips',{keyPath:'id'});
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function clips(write) {
  const db=await openDB();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('clips',write?'readwrite':'readonly');
      const store=tx.objectStore('clips');
      const req=write?store.put(write):store.getAll();
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally { db.close(); }
}

export function bindPopupReview(panel, manager, enabled) {
  const ring=new ReplayBuffer(), canvas=document.createElement('canvas');
  const status=panel.querySelector('[data-review-status]');
  const missed=panel.querySelector('[data-missed]');
  const unsure=panel.querySelector('[data-unsure]');
  const gallery=panel.querySelector('[data-clips]');
  const photo=panel.querySelector('[data-photo]');
  const show=text=>{status.textContent=text;};
  let busy=false, epoch=0, playing=0, latest=null, socket;
  const saveAs=(blob,name)=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob); a.download=name;
    a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  function stop(){
    epoch++; ring.reset(); missed.disabled=unsure.disabled=true;
    socket?.close(); socket=null;
  }
  async function refresh(){
    const list=await clips();
    gallery.replaceChildren();
    for (const item of list.sort((a,b)=>b.at-a.at)){
      const row=document.createElement('div');
      const play=document.createElement('button'), download=document.createElement('button');
      play.type=download.type='button';
      play.className=download.className='btn btn-small btn-secondary';
      play.textContent=item.label+' · '+new Date(item.at).toLocaleString('ko-KR')+' 재생';
      download.textContent='선택 영상 저장';
      play.onclick=async()=>{
        const id=++playing;
        const target=panel.querySelector('[data-playback]');
        target.hidden=false;
        for(const [i,f] of item.frames.entries()){
          if(id!==playing)return;
          const bitmap=await createImageBitmap(f.jpeg);
          target.width=bitmap.width; target.height=bitmap.height;
          target.getContext('2d').drawImage(bitmap,0,0); bitmap.close();
          await new Promise(resolve=>setTimeout(resolve,Math.min(1000,(item.frames[i+1]?.at-f.at)||200)));
        }
      };
      download.onclick=()=>saveAs(new Blob(item.frames.map(f=>f.jpeg),{type:'video/x-motion-jpeg'}),
        '메이플-'+item.label+'-'+item.at+'.mjpeg');
      row.append(play,download); gallery.append(row);
    }
    if(!list.length)gallery.textContent='보관한 사례가 없습니다.';
  }
  async function preserve(item,label){
    if(!item?.frames.length)return show('공유한 게임 창의 프레임이 아직 없습니다.');
    try{
      await clips({...item,label});
      const span=(item.frames.at(-1).at-item.frames[0].at)/1000;
      show(label+' · '+span.toFixed(1)+'초를 이 브라우저에 보관했습니다.');
      await refresh();
    }catch{show('브라우저에 저장하지 못했습니다. 사이트 저장 공간과 권한을 확인하세요.');}
  }
  missed.onclick=()=>{
    const at=Date.now();
    if(!ring.frames.length)return;
    const id='miss-'+ring.frames.at(-1).at;
    void preserve({id,at,frames:ring.since(at,WINDOW_MS)},'놓쳤어요');
  };
  function uncertain(event){
    if(!event || event.saved)return;
    event.saved=true; unsure.disabled=true;
    setTimeout(()=>void preserve(event,'애매함'),Math.max(0,event.at+3100-Date.now()));
  }
  unsure.onclick=()=>uncertain(ring.event);
  photo.onclick=()=>{if(latest)saveAs(latest.blob,'메이플-거탐-'+latest.at+'.jpg');};
  panel.querySelector('details').ontoggle=e=>{
    if(e.target.open)void refresh().catch(()=>show('이 브라우저의 보관함을 열 수 없습니다.'));
    else playing++;
  };
  function sample() {
    const video=manager.videoEl;
    const track=manager.mediaStream?.getVideoTracks()[0];
    if(!enabled() || !manager.isStreaming || !track || track.getSettings?.().displaySurface!=='window') {
      if(ring.frames.length||ring.event)stop();
      return;
    }
    if(busy || !video?.videoWidth || video.readyState<2)return;
    const at=Date.now(), current=epoch;
    busy=true;
    try{
      canvas.width=640; canvas.height=Math.max(1,Math.min(640,Math.round(640*video.videoHeight/video.videoWidth)));
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      canvas.toBlob(jpeg=>{
        busy=false;
        if(current!==epoch || !jpeg)return;
        ring.push(at,jpeg);missed.disabled=false;
        if(!ring.event)unsure.disabled=true;
      },'image/jpeg',0.76);
    }catch{busy=false;}
  }
  setInterval(sample,200);
  window.addEventListener('pagehide',()=>{stop();playing++;});
  function record(stream,video,evidence){
    const at=Date.now(), id=crypto.randomUUID().replaceAll('-','').slice(0,24);
    const event=ring.mark(at,id);
    unsure.disabled=event.frames.length===0;
    const notifier=window.telegramNotifier;
    latest=null; photo.disabled=true;
    const preview=panel.querySelector('[data-preview]');
    if(preview.src)URL.revokeObjectURL(preview.src);
    preview.hidden=true;
    try {
      const snapshot=notifier.capturePhoto('popup',new Date(at),{...evidence,video});
      snapshot.then(blob=>{
        if(event!==ring.event)return;
        latest={blob,at};photo.disabled=false;
        preview.src=URL.createObjectURL(blob);preview.hidden=false;
        show('최초 감지 사진 1장 · 평소에는 파일을 내려받지 않습니다.');
      }).catch(()=>show('감지 영역 사진을 만들지 못했습니다.'));
      const watch=(url,ticket)=>{
        if(event!==ring.event || !ticket.startsWith('mt1.'+id+'.') || !event.frames.length)return;
        socket?.close();
        const address=new URL('/watch',url); address.protocol='wss:';
        const ws=new WebSocket(address,ticket); socket=ws;
        ws.onmessage=e=>{if(e.data==='unsure' && ring.event===event)uncertain(event);};
        setTimeout(()=>ws.close(),600000);
      };
      return {...evidence,reviewId:id,sampledAt:at,snapshot,watch};
    }catch{show('감지 영역 사진을 만들지 못했습니다.');return evidence;}
  }
  return {record,stop};
}
