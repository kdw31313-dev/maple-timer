// node local/violetta-replay.cjs <directory with vid_*.mp4> [fps|jitter|drop|offset] [baseline.cjs]
const {spawn}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const {Session,locate,possibleHeader}=require('../js/violetta.js');
// Optional second detector loaded from a local checkout. It receives the
// exact same timestamp and pixels before the decoder advances.
const Baseline=process.argv[4] && require(path.resolve(process.argv[4])).Session;
const dir=process.argv[2], cadence=process.argv[3]||'15';
const patterns={
  offset:[2,6,10,14,18,22,26,30,34,38,42,46,50,54,58],
  jitter:[0,4,9,12,18,22,30,35,39,44,48,54],
  drop:[0,4,8,12,16,20,24,36,40,44,48,52,56],
};
const fps=Number(cadence);
const offsets=patterns[cadence] || (Number.isInteger(60/fps) && fps>0 &&
  Array.from({length:fps},(_,i)=>i*60/fps));
if(!offsets) throw Error('Use a positive divisor of 60, jitter, drop or offset');
const timestamp=n=>Math.round((Math.floor(n/offsets.length)+offsets[n%offsets.length]/60)*1000);
function detector(Engine) {
  const events=[],times=[];
  const session=new Engine((stage,slot,round,time)=>events.push({stage,round,slot,time:time/1000,...(stage==='choice'?session.decision:{})}));
  return {
    session,step(crop,time) {
      const start=performance.now();
      const result=session.step(crop,time);
      times.push(performance.now()-start);
      return result;
    },
    stats() {
      times.sort((a,b)=>a-b);
      return {events,frames:times.length,meanMs:times.reduce((a,b)=>a+b,0)/times.length,
        p95Ms:times[Math.floor(times.length*.95)]};
    }
  };
}
function resize(src,width,height,box={x:0,y:0,w:1,h:1}) {
  const data=Buffer.alloc(width*height*4);
  const a=new Uint32Array(src.buffer,src.byteOffset,src.length/4);
  const b=new Uint32Array(data.buffer,data.byteOffset,width*height);
  for(let y=0;y<height;y++) {
    const row=1280*Math.floor(720*(box.y+(y+.5)*box.h/height));
    for(let x=0;x<width;x++) b[y*width+x]=a[row+Math.floor(1280*(box.x+(x+.5)*box.w/width))];
  }
  return {data,width,height};
}
async function replay(file) {
  // The four reference videos are 60 fps. Select actual source frames;
  // do not interpolate, round timestamps backwards or seek past a choice.
  const filter='select='+offsets.map(i=>'eq(mod(n\\,60)\\,'+i+')').join('+')+',scale=1280:720';
  const video=spawn('ffmpeg',['-loglevel','error','-i',path.join(dir,file),'-vf',filter,'-fps_mode','passthrough','-pix_fmt','rgba','-f','rawvideo','-'],{stdio:['ignore','pipe','inherit']});
  const done=new Promise((resolve,reject)=>{video.on('error',reject);video.on('close',code=>code?reject(Error('ffmpeg '+code)):resolve());});
  const frame=Buffer.alloc(1280*720*4);
  let n=0,fill=0,box,last,first,missing=0;
  const active=detector(Session),base=Baseline && detector(Baseline);
  for await(const chunk of video.stdout) {
    for(let offset=0;offset<chunk.length;) {
      const bytes=chunk.copy(frame,fill,offset);
      fill+=bytes;offset+=bytes;
      if(fill<frame.length) continue;
      fill=0;
      const time=timestamp(n++);
      if(!box && n%4===1) {
        const preview=resize(frame,480,270);
        if(possibleHeader(preview)) box=locate(preview);
      }
      if(!box) { if(time-active.session.last>3500) {active.session.finish(time);base?.session.finish(time);} continue; }
      const crop=resize(frame,420,300,box);
      // Alternate invocation order to reduce warm-cache timing bias.
      if(n%2) base?.step(crop,time);
      const result=active.step(crop,time);
      if(!(n%2)) base?.step(crop,time);
      if(!result) {if(++missing>=5) {box=null;missing=0;} continue;}
      missing=0;
      if(result.stage==='intro' && result.slot && !first) first={slot:result.slot,time:time/1000};
      const key=result.stage+' '+result.slot;
      if(process.env.DEBUG_VIOLETTA && key!==last) console.error(file,time,key,box.x.toFixed(3),box.w.toFixed(3));
      last=key;
    }
  }
  await done;
  active.session.finish(timestamp(n));
  base?.session.finish(timestamp(n));
  console.log(JSON.stringify({file,cadence,first,...active.stats(),baseline:base?.stats()}));
}
(async()=>{for(const file of fs.readdirSync(dir).filter(f=>/^vid_.*\.mp4$/.test(f))) await replay(file);})();
