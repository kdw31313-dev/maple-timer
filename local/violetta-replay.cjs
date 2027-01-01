// node local/violetta-replay.cjs <directory with vid_*.mp4> [fps]
const {spawn}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const {Session,locate,possibleHeader}=require('../js/violetta.js');
const dir=process.argv[2], fps=Number(process.argv[3]||15);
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
  if(!Number.isInteger(60/fps) || fps<=0) throw Error('Use a positive divisor of 60');
  const filter='select=not(mod(n\\,'+(60/fps)+')),scale=1280:720';
  const video=spawn('ffmpeg',['-loglevel','error','-i',path.join(dir,file),'-vf',filter,'-fps_mode','passthrough','-pix_fmt','rgba','-f','rawvideo','-'],{stdio:['ignore','pipe','inherit']});
  const done=new Promise((resolve,reject)=>{video.on('error',reject);video.on('close',code=>code?reject(Error('ffmpeg '+code)):resolve());});
  const frame=Buffer.alloc(1280*720*4);
  let n=0,fill=0,box,last,first,missing=0;
  const events=[],session=new Session((stage,slot,round,time)=>events.push({stage,round,slot,time:time/1000,...(stage==='choice'?session.decision:{})}));
  for await(const chunk of video.stdout) {
    for(let offset=0;offset<chunk.length;) {
      const bytes=chunk.copy(frame,fill,offset);
      fill+=bytes;offset+=bytes;
      if(fill<frame.length) continue;
      fill=0;
      const time=Math.round(n++*1000/fps);
      if(!box && n%4===1) {
        const preview=resize(frame,480,270);
        if(possibleHeader(preview)) box=locate(preview);
      }
      if(!box) { if(time-session.last>3500) session.finish(time); continue; }
      const crop=resize(frame,420,300,box);
      const result=session.step(crop,time);
      if(!result) {if(++missing>=5) {box=null;missing=0;} continue;}
      missing=0;
      if(result.stage==='intro' && result.slot && !first) first={slot:result.slot,time:time/1000};
      const key=result.stage+' '+result.slot;
      if(process.env.DEBUG_VIOLETTA && key!==last) console.error(file,time,key,box.x.toFixed(3),box.w.toFixed(3));
      last=key;
    }
  }
  await done;
  session.finish(Math.round(n*1000/fps));
  console.log(JSON.stringify({file,first,events}));
}
(async()=>{for(const file of fs.readdirSync(dir).filter(f=>/^vid_.*\.mp4$/.test(f))) await replay(file);})();
