// 420 × 300 reference crop. Never derive a number from the cursor or answer history.
(() => {
  const slots = [65,162,259,356];
  const header = (r,g,b) => r < 50 && g >= 32 && g <= 110 && b-g >= 9 && g-r >= 24;
  const teal = (r,g,b) => r < 104 && g > 130 && b > 140 && g-r > 69;
  const gray = (r,g,b) => r > 61 && r < 183 && Math.abs(g-r)<22 && Math.abs(g-b)<22;
  const yellow = (r,g,b) => r>125 && g>90 && r-b>60 && g-b>30;
  const white = (r,g,b) => Math.min(r,g,b)>182;
  function pixel(frame,x,y,rule) {
    const i = (Math.round(y)*frame.width+Math.round(x))*4, d=frame.data;
    return rule(d[i],d[i+1],d[i+2]);
  }

  // Find the unlettered upper edge of the header. Validate the separated
  // buttons and the pale trim before requesting a full-resolution crop.
  // Cheap mid-game entry check when sharing starts after the initial alert.
  function possibleHeader(frame) {
    for(let y=2;y<frame.height-30;y+=2) {
      let run=0;
      for(let x=0;x<frame.width;x+=16) {
        run=pixel(frame,x,y,header) ? run+1 : 0;
        if(run>=4) return true;
      }
    }
    return false;
  }

  function locate(frame) {
    const {width:w,height:h}=frame;
    let candidate;
    for(let y=2;y<h-30;y++) {
      for(let x=0;x<w;x++) {
        if(!pixel(frame,x,y,header)) continue;
        const start=x;
        while(x<w && pixel(frame,x,y,header)) x++;
        const s=(x-start)/394;
        if(s<0.16 || y+252*s>=h) continue;
        const at=(u,v,fn)=>pixel(frame,start+(u-14)*s,y+(v-26)*s,fn);
        if(![40,110,310,380].every(u=>at(u,48,header)||at(u,45,header))) continue;
        if(![60,340].every(u=>[19,20,21,22,56,57,58].some(v=>at(u,v,white)))) continue;
        const buttons=slots.filter(u=>[255,262,269].some(v=>at(u-18,v,teal)||at(u-18,v,gray)));
        if(buttons.length>=3 && (!candidate || 420*s/w>candidate.w)) candidate={x:(start-14*s)/w,y:(y-26*s)/h,w:420*s/w,h:300*s/h};
      }
    }
    return candidate;
  }

  function count(frame,x,y,w,h,rule) {
    let n=0;
    for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) if(pixel(frame,i,j,rule)) n++;
    return n;
  }

  function phase(frame) {
    if(count(frame,30,25,360,27,header)<5400) return null;
    const cyan=slots.filter(x=>count(frame,x-36,250,72,26,teal)>760).length;
    const inactive=slots.filter(x=>count(frame,x-36,250,72,26,gray)>700).length;
    const gold=count(frame,96,30,95,18,yellow);
    const reveal=count(frame,245,30,84,18,yellow);
    const floor=count(frame,30,217,360,16,white);
    if(cyan>=3 && gold>32) return 'choice';
    if(inactive<3) return null;
    // Some result screens retain the previous heading over the spotlights.
    const results=[181,201,221,240].every(x=>count(frame,x-8,65,17,23,
      (r,g,b)=>r>130 && r-b>65 && g<155)>8);
    if(gold>32 && results && count(frame,170,87,80,12,(r,g,b)=>r>160&&g<80)<20) return 'final';
    if(reveal>45 && gold<25) return 'final';
    if(gold>45 && floor>4100) return 'intro';
    if(floor<4050 && slots.every(x=>count(frame,x-12,212,24,22,white)>70)) return 'mix';
    return null;
  }

  // A pair of dark, cool-coloured eyes surrounded by a light face.
  // Compare the best pairs across all four slots, allowing vertical bobbing.
  function faceScore(frame,cx) {
    const d=frame.data;
    let best=0;
    for(let y=141;y<210;y+=2) for(let x=cx-42;x<cx+10;x+=2) {
      const i=(y*420+x)*4;
      const eye=(p)=>{
        let n=0;
        for(let v=-1;v<=1;v++) for(let u=-1;u<=1;u++) {
          const k=p+v*1680+u*4;
          if(d[k+2]>d[k]+2 && d[k]<137 && d[k+1]<153) n++;
        }
        return n;
      };
      if(d[i+2]<d[i]+2 || d[i]>136) continue;
      if(count(frame,x-2,y+4,20,5,(r,g,b)=>r>177&&g>150&&r>b+8)<58) continue;
      const left=eye(i);
      for(let gap=12;gap<=18;gap+=2) best=Math.max(best,Math.min(left,eye(i+4*gap)));
    }
    return best;
  }
  // In a tinted reveal, use two local dark spots against the brighter
  // skin below and between them. A single dark edge cannot win a slot.
  function tintedScore(frame,cx) {
    const d=frame.data;
    let best=0;
    for(let y=150;y<205;y++) for(let x=cx-39;x<cx+4;x++) {
      const i=(y*420+x)*4;
      const spot=k=>{
        const below=k+1680*6;
        if(d[below+1]<175 || d[below+2]<165 || d[k+2]<d[k]-5) return 0;
        return Math.min(d[below+1]-d[k+1],d[below+2]-d[k+2]);
      };
      const left=spot(i);
      if(left<45 || d[i+29]<195) continue;
      for(let gap=13;gap<=18;gap++) {
        const q=i+4*gap;
        const score=Math.min(left,spot(q),d[i+29]-Math.max(d[i+1],d[q+1]));
        best=Math.max(best,score);
      }
    }
    return best;
  }
  function oddFace(frame) {
    if(count(frame,30,217,360,16,white)<4100) {
      const scores=slots.map(x=>tintedScore(frame,x));
      const best=Math.max(...scores), index=scores.indexOf(best);
      return best>=57 && scores.every((v,i)=>i===index || v<=best-20) ? index+1 : null;
    }
    const scores=slots.map(x=>faceScore(frame,x));
    const best=Math.max(...scores), index=scores.indexOf(best);
    return best>=5 && scores.every((v,i)=>i===index || v<=best-3) ? index+1 : null;
  }

  // Track local vertical edges (less sensitive to changing cone colours).
  // Once identities can have crossed, only a fresh face observation can relock.
  function edges(frame) {
    const a=new Int16Array(210*150), d=frame.data;
    for(let y=92;y<226;y+=2) for(let x=10;x<410;x+=2) {
      const i=(y*420+x)*4;
      a[(y*210+x)/2]=d[i+3360]+d[i+3361]-d[i-3360]-d[i-3359];
    }
    return a;
  }
  function follow(track,prev,next) {
    const px=Math.round(track.x+track.dx), py=Math.round(track.y+track.dy);
    let best=Infinity, second=Infinity, found;
    const costs=[];
    for(let y=Math.max(61,py-6);y<=Math.min(98,py+6);y++)
      for(let x=Math.max(18,px-10);x<=Math.min(191,px+10);x++) {
        let cost=0;
        for(let j=-12;j<=12;j+=2) for(let i=-12;i<=12;i+=2) {
          cost+=Math.min(100,Math.abs(prev[(track.y+j)*210+track.x+i]-next[(y+j)*210+x+i]));
        }
        costs.push({x,y,cost});
        if(cost<best){best=cost;found={x,y};}
      }
    if(!found) return null;
    for(const c of costs) if(Math.abs(found.x-c.x)>5) second=Math.min(second,c.cost);
    if(best>5000 || second<best*1.08) return null;
    return {...found,dx:found.x-track.x,dy:found.y-track.y};
  }

  class Session {
    constructor(send) { this.send=send; this.window=0; this.faces=[]; }
    finish(time) {
      if(this.revealAt!=null && !this.finalSent) {
        this.finalSent=true;
        this.send('final',null,this.window,time);
      }
    }
    step(frame,time) {
      const stage=phase(frame);
      if(!stage) {
        if(time-this.last>3500) this.finish(time);
        return;
      }
      const gap=time-this.last;
      if(this.finalSent && stage!=='final') return;
      if(stage==='choice' && this.stageBefore!=='mix' && this.stageBefore!=='choice') this.tracks=null;
      if(gap>150) this.faces=[];
      this.last=time;
      if(stage!==this.stage) { this.faces=[]; this.stage=stage; }
      if(stage==='intro'||stage==='final') {
        this.faces.push(count(frame,50,120,325,80,(r,g,b)=>g>175 && r<200 && g-b>90)>500 ? null : oddFace(frame));
        if(this.faces.length>5) this.faces.shift();
        this.slot=slots.map((_,i)=>i+1).find(i=>this.faces.filter(n=>n===i).length>=3) || null;
        if(stage==='final' && this.finalSlot) this.slot=this.finalSlot;
        if(stage==='intro' && this.target) this.slot=this.target;
        if(stage==='intro' && this.slot) this.target=this.slot;
        this.tracks=null;
      } else {
        const next=this.tracks || this.stageBefore==='intro' ? edges(frame) : null;
        if(stage==='mix' && !this.window && this.target && !this.tracks && this.stageBefore==='intro' && gap<200) {
          this.tracks=slots.map(x=>({x:Math.floor(x/2),y:83,dx:0,dy:0}));
        } else if(this.tracks) {
          const tracks=this.tracks.map(t=>follow(t,this.prev,next));
          const target=tracks[this.target-1];
          this.tracks=!target || gap>150 || tracks.some(t=>!t || (t!==target && Math.abs(t.x-target.x)<30)) ? null : tracks;
        }
        this.prev=next;
        const pos=this.tracks?.[this.target-1];
        const index=pos ? slots.findIndex(x=>Math.abs(x-pos.x*2)<29) : -1;
        this.slot=index<0 ? null : index+1;
      }
      this.stageBefore=stage;
      // Do not reopen a window for a single dropped/grey button frame.
      if(stage==='mix') {
        this.mixAt ??= time;
        if(time-this.mixAt>=250) this.inChoice=false;
      } else this.mixAt=null;
      if(stage==='choice') {
        if(!this.inChoice) {
          this.inChoice=true;
          this.send('choice',this.slot,++this.window,time);
        }
      }
      if(stage==='final' && !this.finalSent) {
        this.revealAt ??= time;
        if(this.slot || time-this.revealAt>=3900) {
          this.finalSlot=this.slot;
          this.finalSent=true;
          this.send('final',this.slot,this.window,time);
        }
      }
      return {stage,slot:this.slot};
    }
  }
  function caption(stage,slot,round) {
    const label=stage==='final' ? '정답' : '선택 '+round+' · 지금';
    return '🎯 화장한 비올레타: '+label+' '+(slot ? slot+'번' : '판단 어려움');
  }
  if(typeof module!=='undefined') {
    module.exports={possibleHeader,locate,phase,oddFace,Session,caption};
    return;
  }

  const status=document.getElementById('violetta-status');
  let canvas,ctx,session,box,misses=0,lastFrame=-Infinity;
  function stop() {
    session=box=null;
    misses=0;
    lastFrame=-Infinity;
    status.hidden=true;
  }
  function frame(video,time=performance.now()) {
    if(!box || time-lastFrame<42 || !video.videoWidth || video.readyState<2) return;
    lastFrame=time;
    if(!ctx) {
      canvas=document.createElement('canvas');
      canvas.width=420;
      canvas.height=300;
      ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.imageSmoothingEnabled=false;
    }
    const w=video.videoWidth,h=video.videoHeight;
    ctx.drawImage(video,box.x*w,box.y*h,box.w*w,box.h*h,0,0,420,300);
    const res=session.step(ctx.getImageData(0,0,420,300),time);
    if(!res) {
      if(++misses>=5) { box=null; misses=0; }
      if(time-session.last>250) status.hidden=true;
      return;
    }
    misses=0;
    const label={intro:'처음',choice:'선택',final:'공개',mix:'추적 중'}[res.stage];
    const text='화장한 비올레타 · '+label+' · '+(res.slot ? res.slot+'번' : '판단 어려움');
    if(status.textContent!==text) status.textContent=text;
    status.hidden=false;
  }
  function scan(preview,video,active) {
    const time=performance.now();
    if(session && time-session.last>3500) {
      session.finish(time);
      stop();
    }
    // Reuse the detector preview. Never read another full-screen canvas.
    if(!active && !session && !possibleHeader(preview)) return;
    if(!box) {
      box=locate(preview);
      if(!box) return;
      session ??= new Session((stage,slot,round)=>window.violetta.send?.(caption(stage,slot,round)));
      session.last ??= time;
    }
    frame(video,time);
  }
  window.violetta={scan,frame,stop};
})();
