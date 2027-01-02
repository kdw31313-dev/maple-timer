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

  function phase(frame,tracking=false) {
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
    // A near sprite can cover one pool of light. Keep the same crop when
    // the trimmed header, inactive buttons and three other cones persist.
    const cones=slots.filter(x=>count(frame,x-12,212,24,22,white)>70).length;
    if(floor<4050 && (cones===4 || (tracking && cones===3))) return 'mix';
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

  // The cones strongly affect luminance. The yellow bow against the purple cap
  // has a local G-B maximum even in the shadows. Sample at half scale and use
  // a summed-area table for the three stacked rectangles at each location.
  function bowPeaks({ data: d }) {
    const w = 211,
      a = new Int32Array(w * 123);
    for (let y = 38; y < 122; y++) {
      let sum = 0;
      for (let x = 0; x < 210; x++) {
        const i = (y * 420 + x) * 8;
        sum += d[i + 1] - d[i + 2];
        const j = (y + 1) * w + x + 1;
        a[j] = sum + a[j - w];
      }
    }
    const rect = (x, y, r, h) =>
      a[(y + h) * w + x + r] - a[(y + h) * w + x - r] - a[y * w + x + r] + a[y * w + x - r];
    const peaks = [];
    for (let y = 57; y <= 105; y++) {
      const r = Math.round(8 + (y - 83) * 0.1),
        h = Math.round(r * 0.85);
      for (let x = 18; x <= 191; x++) {
        const v = y - (h >> 1);
        const m = rect(x, v, r, h);
        const above = m - rect(x, v - h, r, h),
          below = m - rect(x, v + h, r, h);
        const s = (above * 0.7 + below * 0.3) / (2 * r * h);
        if (s > 19 && above > 0 && below > 0) peaks.push({ x: x * 2, y: y * 2, s });
      }
    }
    peaks.sort((a, b) => b.s - a.s);
    const out = [];
    for (let p of peaks) {
      if (out.every((q) => Math.abs(p.x - q.x) > 45 || Math.abs(p.y - q.y) > 35)) out.push(p);
      if (out.length === 8) break;
    }
    return out;
  }

  // A turn shows the bow in several consecutive frames. Merge each burst so
  // that the left/right offsets of the rotating sprite don't become velocity.
  function turns(frames) {
    const groups = [];
    for (const { t, p } of frames) {
      if (p.length < 2 || p[0].s < 36 || p[1].s < 27) continue;
      let g = groups.at(-1);
      if (!g || t - g.end > 150 || t - g.t > 300) groups.push((g = { t, pts: [], n: 0 }));
      g.end = t;
      g.n++;
      for (const { x, y, s } of p) {
        const match = g.pts.find((q) => q.last !== t && Math.abs(q.x - x) < 42 && Math.abs(q.y - y) < 22);
        if (!match) g.pts.push({ x, y, s, n: 1, last: t });
        else {
          match.n++;
          match.last = t;
          match.x += (x - match.x) / match.n;
          match.y += (y - match.y) / match.n;
          match.s += (s - match.s) / match.n;
        }
      }
    }
    // A bow seen only once during a turn may have slipped behind another.
    // Retain it only if two neighbouring turns before the choice support
    // its depth and the interpolated x falls within half a bow width.
    function supported(o, group) {
      const i = groups.indexOf(group);
      const left = groups[i - 1], right = groups[i + 1];
      if (!left || !right || right.t - left.t > 1300) return false;
      const fraction = (group.t - left.t) / (right.t - left.t);
      return left.pts.some(a => a.n >= left.n * 0.45 && Math.abs(a.y - o.y) < 20 &&
        right.pts.some(b => b.n >= right.n * 0.45 && Math.abs(b.y - o.y) < 20 &&
          Math.abs(b.x - a.x) < 200 && Math.abs(a.x + (b.x - a.x) * fraction - o.x) < 16));
    }
    return groups
      // An isolated flash within the same turn must not become a second
      // velocity sample. Compare burst midpoints, not the frame indices.
      .filter((g, i) => g.pts.some(o => o.n > 1) || !groups.some((neighbor, j) =>
        i !== j && neighbor.n > 1 && Math.abs((neighbor.t + neighbor.end - g.t - g.end) / 2) < 300))
      .map((g) => ({
        t: (g.t + g.end) / 2,
        p: g.pts
          .filter((o) => (o.n >= g.n * 0.45 || supported(o, g)) && o.s >= 21)
          .sort((a, b) => b.n - a.n || b.s - a.s)
          .slice(0, 4)
          .sort((a, b) => a.x - b.x),
      }))
      .filter((g) => g.p.length >= 2);
  }

  function permutations(items) {
    return items.length
      ? items.flatMap((i, k) => permutations(items.filter((j) => j !== i)).map((p) => [i, ...p]))
      : [[]];
  }
  const orders = permutations([0, 1, 2, 3]);

  // Keep competing one-to-one assignments through crossings. Empty observations
  // leave that track at its last known timestamp. Reacquisition uses elapsed
  // time, horizontal velocity and depth (screen y), not left-to-right order.
  function trajectory(frames, end, target) {
    const groups = turns(frames);
    // Ignore isolated READY/START effects well before the periodic rotations.
    if (groups.length > 1 && groups[1].t - groups[0].t > 1200) groups.shift();
    const fail = (reason) => ({ slot: null, reason });
    if (!target) return fail('identity');
    if (groups.length < 5 || groups.length > 18 || end - groups[0].t < 1600 || end - groups.at(-1).t > 650)
      return fail('coverage');
    const begin = groups[0].t;
    if (
      groups.some((g, i) => i && g.t - groups[i - 1].t > 1100) ||
      frames.some((f, i) => i && f.t >= begin && f.t - frames[i - 1].t > 225) ||
      end - frames.at(-1).t > 225
    )
      return fail('gap');
    let beam = [{ tracks: slots.map((x) => ({ x, y: 166, t: begin - 450, v: 0, miss: 0 })), cost: 0 }];
    for (let gi = 0; gi <= groups.length; gi++) {
      // The enabled buttons mark the four possible destinations. No data after
      // the first choice frame is used. Allow a short deceleration at the slots.
      const terminal = gi === groups.length;
      const { p, t } = terminal ? { p: slots.map((x) => ({ x, y: 166 })), t: end } : groups[gi];
      const next = [];
      for (const path of beam) {
        const trans = path.tracks.map((tr) =>
          [0, 1, 2, 3].map((j) => {
            const o = p[j];
            // At the edges a sprite can move partially behind a curtain.
            if (!o)
              return {
                cost: tr.miss && tr.x > 90 && tr.x < 330 ? 2 : 0,
                track: { ...tr, miss: tr.miss + 1 },
              };
            const dt = Math.max(0.05, (t - tr.t) / 1000);
            const uncertaintyTime = Math.max(0.25, dt);
            const dx = o.x - tr.x,
              dy = o.y - tr.y;
            const v = dx / dt;
            // A sprite brakes on arrival. Integrate exponentially decaying
            // velocity over the actual interval to the button transition.
            const travelTime = terminal ? 0.14 * (1 - Math.exp(-dt / 0.14)) : Math.min(dt, 1.1);
            const xErr = dx - tr.v * travelTime;
            // Depth diverges on departure, stays fairly level during travel,
            // and converges again as the four sprites settle.
            const edge = Math.min(t - begin, end - t);
            const yWeight = terminal ? 0 : 1 + 3 * Math.max(0, Math.min(1, (edge - 470) / 350));
            // Reversals of meaningful speed are unlikely during an occlusion.
            const reverse = !terminal && tr.v * v < 0 ? Math.min(Math.abs(tr.v), Math.abs(v)) : 0;
            const cost =
              (tr.miss && !terminal ? (dy / 8) ** 2 : 0) +
              (reverse / 32) ** 2 +
              (xErr / (15 + uncertaintyTime * 43)) ** 2 +
              ((yWeight * dy) / 22) ** 2 +
              (dx / (uncertaintyTime * 260)) ** 2;
            // A highlight can occupy the fourth peak while two bows overlap.
            // Treat an impossible jump as clutter and keep the predicted path.
            if (!terminal && cost > 12) return { cost: 12, track: { ...tr, miss: tr.miss + 1 } };
            // A long disappearance followed by a different position makes
            // identity unsafe, even if the other three paths are plausible.
            const blind = tr.blind || (dt > 1.45 && Math.abs(dx) > 60);
            return { cost, track: { blind, x: o.x, y: o.y, t, v: gi === 0 ? 0 : 0.8 * v + 0.2 * tr.v, miss: 0 } };
          }),
        );
        for (const perm of orders) {
          if (p.length === 2 && perm.indexOf(2) > perm.indexOf(3)) continue;
          const tracks = perm.map((j, i) => trans[i][j].track);
          const cost = path.cost + perm.reduce((a, j, i) => a + trans[i][j].cost, 0);
          next.push({
            tracks,
            cost,
            perm,
            hasEndpoint: !terminal || path.tracks.every((tr) => end - tr.t <= 850),
          });
        }
      }
      next.sort((a, b) => a.cost - b.cost);
      if (terminal) {
        const best = next[0],
          winner = best.perm[target - 1];
        const runner = next.find((path) => path.perm[target - 1] !== winner);
        const margin = runner.cost - best.cost;
        const residual = best.cost / groups.length;
        // Reject both a globally poor fit and a near tie on the target,
        // even when the most likely permutation itself is unique.
        // A destination inferred entirely from missing observations is unsafe.
        const observed = best.hasEndpoint && !best.tracks[target - 1].blind;
        const reason = !observed ? 'endpoint' : residual > 7 ? 'fit' : margin < 2 ? 'ambiguous' : null;
        return { slot: reason ? null : winner + 1, margin, residual, reason, turns: groups.length };
      }
      // Bound memory while retaining alternatives for each assignment.
      const seen = new Map();
      beam = [];
      for (const path of next) {
        const k = path.perm;
        if ((seen.get(k) || 0) >= 3) continue;
        seen.set(k, (seen.get(k) || 0) + 1);
        beam.push(path);
        if (beam.length >= 48) break;
      }
    }
  }

  class Session {
    constructor(send) { this.send=send; this.window=0; this.motion=[]; this.faces=[]; }
    finish(time) {
      if(this.revealAt!=null && !this.finalSent) {
        this.finalSent=true;
        this.send('final',null,this.window,time);
      }
    }
    step(frame,time) {
      const stage=phase(frame,this.stage==='mix');
      // A cone can darken enough to fail the stage test during a crossing.
      // Retain only the peaks, never the image or any chosen answer.
      if((stage==='mix' || (!stage && this.stage==='mix')) && this.target) {
        this.motion.push({t:time,p:bowPeaks(frame)});
        if(this.motion.length>240) this.motion.shift();
      }
      if(!stage) {
        if(time-this.last>3500) this.finish(time);
        return;
      }
      const gap=time-this.last;
      if(this.finalSent && stage!=='final') return;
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
        this.motion=[];
      } else if(stage==='mix') {
        this.slot=null;
      }
      // Do not reopen a window for a single dropped/grey button frame.
      if(stage==='mix') {
        this.mixAt ??= time;
        if(time-this.mixAt>=250) this.inChoice=false;
      } else this.mixAt=null;
      if(stage==='choice') {
        if(!this.inChoice) {
          this.inChoice=true;
          this.decision=trajectory(this.motion,time,this.target);
          this.slot=this.target=this.decision.slot;
          this.motion=[];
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
  function slotPoint(rect,slot,target='button') {
    if(!rect || !Number.isInteger(slot) || slot<1 || slot>slots.length) return null;
    const y=target==='sprite' ? 175 : 263;
    return {nx:rect.x+(slots[slot-1]/420)*rect.w, ny:rect.y+(y/300)*rect.h};
  }
  function caption(stage,slot,round) {
    const label=stage==='final' ? '정답' : '선택 '+round+' · 지금';
    return '🎯 화장한 비올레타: '+label+' '+(slot ? slot+'번' : '판단 어려움');
  }
  if(typeof module!=='undefined') {
    module.exports={trajectory,bowPeaks,possibleHeader,locate,phase,oddFace,Session,caption,slots,slotPoint};
    return;
  }

  const status=document.getElementById('violetta-status');
  let canvas,ctx,session,sessionId=null,sessionSeq=0,box,misses=0,lastFrame=-Infinity;
  function stop() {
    session=box=sessionId=null;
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
      if(!session) {
        sessionId='browser-'+(++sessionSeq);
        const activeId=sessionId;
        session=new Session((stage,slot,round,eventTime)=>{
          const detectedAt=performance.now();
          const rect=box ? {...box} : null;
          try {
            window.violetta.onEvent?.({
              stage,
              slot,
              round,
              sessionId:activeId,
              box:rect,
              point:slotPoint(rect,slot),
              decision:stage==='choice' ? session?.decision ?? null : null,
              detectedAt,
              eventTime,
              wallTime:Date.now(),
            });
          } catch {}
          window.violetta.send?.(caption(stage,slot,round));
        });
      }
      session.last ??= time;
    }
    frame(video,time);
  }
  window.violetta={scan,frame,stop,slotPoint};
})();
