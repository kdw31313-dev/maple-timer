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
    const d=frame.data,w=frame.width,h=frame.height;
    for(let y=2;y<h-30;y+=2) {
      let run=0;
      const row=y*w;
      for(let x=0;x<w;x+=16) {
        const i=(row+x)*4;
        run=header(d[i],d[i+1],d[i+2]) ? run+1 : 0;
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
    const d=frame.data, stride=frame.width*4;
    let n=0;
    for(let j=y, je=y+h; j<je; j++) {
      let idx=j*stride+x*4;
      for(let i=0; i<w; i++, idx+=4) {
        if(rule(d[idx],d[idx+1],d[idx+2])) n++;
      }
    }
    return n;
  }

  function phase(frame,tracking=false) {
    // Choice prompts cover a wide strip of the header with gold/white text,
    // so a slight crop offset can dip header pixels just under 5400 even when
    // all four choice buttons are clearly active. Check choice first.
    const hdr=count(frame,30,25,360,27,header);
    if(hdr<4600) return null;
    const gold=count(frame,96,30,95,18,yellow);
    if(gold>32) {
      let cyan=0;
      for(let i=0;i<4;i++) if(count(frame,slots[i]-36,250,72,26,teal)>760) cyan++;
      if(cyan>=3) return 'choice';
    }
    if(hdr<5400) return null;
    let inactive=0;
    for(let i=0;i<4;i++) if(count(frame,slots[i]-36,250,72,26,gray)>700) inactive++;
    if(inactive<3) return null;
    // Some result screens retain the previous heading over the spotlights.
    const results=[181,201,221,240].every(x=>count(frame,x-8,65,17,23,
      (r,g,b)=>r>130 && r-b>65 && g<155)>8);
    if(gold>32 && results && count(frame,170,87,80,12,(r,g,b)=>r>160&&g<80)<20) return 'final';
    const reveal=count(frame,245,30,84,18,yellow);
    if(reveal>45 && gold<25) return 'final';
    const floor=count(frame,30,217,360,16,white);
    if(gold>45 && floor>4100) return 'intro';
    // A near sprite can cover one pool of light. Keep the same crop when
    // the trimmed header, inactive buttons and three other cones persist.
    let cones=0;
    for(let i=0;i<4;i++) if(count(frame,slots[i]-12,212,24,22,white)>70) cones++;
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
  const satBuf = new Int32Array(211 * 123);
  function bowPeaks({ data: d }) {
    const w = 211, a = satBuf;
    a.fill(0, 0, w * 39);
    for (let y = 38; y < 122; y++) {
      let sum = 0;
      const rowOff = (y + 1) * w;
      const prevOff = y * w;
      a[rowOff] = 0;
      for (let x = 0; x < 210; x++) {
        const i = (y * 420 + x) * 8;
        sum += d[i + 1] - d[i + 2];
        a[rowOff + x + 1] = sum + a[prevOff + x + 1];
      }
    }
    const rect = (x, y, r, h) =>
      a[(y + h) * w + x + r] - a[(y + h) * w + x - r] - a[y * w + x + r] + a[y * w + x - r];
    const peaks = [];
    for (let y = 57; y <= 105; y++) {
      const r = Math.round(8 + (y - 83) * 0.1),
        h = Math.round(r * 0.85),
        v = y - (h >> 1),
        invArea = 1 / (2 * r * h);
      for (let x = 18; x <= 191; x++) {
        const m = rect(x, v, r, h);
        const above = m - rect(x, v - h, r, h);
        if (above <= 0) continue;
        const below = m - rect(x, v + h, r, h);
        if (below <= 0) continue;
        const s = (above * 0.7 + below * 0.3) * invArea;
        if (s > 19) peaks.push({ x: x * 2, y: y * 2, s });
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

  function pushRawBurst(groups, t, p) {
    if (p.length < 2 || p[0].s < 36 || p[1].s < 27) return;
    let g = groups.at(-1);
    if (!g || t - g.end > 150 || t - g.t > 300) groups.push((g = { t, end: t, pts: [], n: 0 }));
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
  function supportedAt(o, groups, i) {
    const group = groups[i];
    const left = groups[i - 1], right = groups[i + 1];
    if (!left || !right || right.t - left.t > 1300) return false;
    const fraction = (group.t - left.t) / (right.t - left.t);
    return left.pts.some(a => a.n >= left.n * 0.45 && Math.abs(a.y - o.y) < 20 &&
      right.pts.some(b => b.n >= right.n * 0.45 && Math.abs(b.y - o.y) < 20 &&
        Math.abs(b.x - a.x) < 200 && Math.abs(a.x + (b.x - a.x) * fraction - o.x) < 16));
  }

  function finalizeRawGroup(groups, i) {
    const g = groups[i];
    const gMid = (g.t + g.end) / 2;
    const keepFlash = g.pts.some(o => o.n > 1) || !groups.some((neighbor, j) =>
      i !== j && neighbor.n > 1 && Math.abs((neighbor.t + neighbor.end) / 2 - gMid) < 300);
    if (!keepFlash) return null;
    const p = g.pts
      .filter((o) => (o.n >= g.n * 0.45 || supportedAt(o, groups, i)) && o.s >= 21)
      .sort((a, b) => b.n - a.n || b.s - a.s)
      .slice(0, 4)
      .sort((a, b) => a.x - b.x);
    return p.length >= 2 ? { t: gMid, p } : null;
  }

  // A turn shows the bow in several consecutive frames. Merge each burst so
  // that the left/right offsets of the rotating sprite don't become velocity.
  function turns(frames) {
    const groups = [];
    for (const { t, p } of frames) pushRawBurst(groups, t, p);
    const out = [];
    for (let i = 0; i < groups.length; i++) {
      const entry = finalizeRawGroup(groups, i);
      if (entry) out.push(entry);
    }
    return out;
  }

  function permutations(items) {
    return items.length
      ? items.flatMap((i) => permutations(items.filter((j) => j !== i)).map((p) => [i, ...p]))
      : [[]];
  }
  const orders = permutations([0, 1, 2, 3]);
  const orders2 = orders.filter((perm) => perm.indexOf(2) <= perm.indexOf(3));
  const terminalSlots = slots.map((x) => ({ x, y: 166 }));
  const transCost = new Float64Array(16);
  const transTrack = new Array(16);

  function initialBeam(begin) {
    return [{ tracks: slots.map((x) => ({ x, y: 166, t: begin - 450, v: 0, miss: 0 })), cost: 0 }];
  }

  function advanceBeam(beam, p, t, begin, end, isFirst, terminal) {
    const activeOrders = p.length === 2 ? orders2 : orders;
    const edge = terminal ? 0 : Math.min(t - begin, end - t);
    const yWeight = terminal ? 0 : 1 + 3 * Math.max(0, Math.min(1, (edge - 470) / 350));
    const next = [];
    for (let bi = 0; bi < beam.length; bi++) {
      const path = beam[bi];
      const tracks = path.tracks;
      const hasEndpoint = !terminal || (
        end - tracks[0].t <= 850 && end - tracks[1].t <= 850 &&
        end - tracks[2].t <= 850 && end - tracks[3].t <= 850
      );
      for (let i = 0; i < 4; i++) {
        const tr = tracks[i];
        const base = i * 4;
        for (let j = 0; j < 4; j++) {
          const o = p[j];
          // At the edges a sprite can move partially behind a curtain.
          if (!o) {
            transCost[base + j] = tr.miss && tr.x > 90 && tr.x < 330 ? 2 : 0;
            transTrack[base + j] = { ...tr, miss: tr.miss + 1 };
            continue;
          }
          const dt = Math.max(0.05, (t - tr.t) / 1000);
          const uncertaintyTime = Math.max(0.25, dt);
          const dx = o.x - tr.x, dy = o.y - tr.y;
          const v = dx / dt;
          // A sprite brakes on arrival. Integrate exponentially decaying
          // velocity over the actual interval to the button transition.
          const travelTime = terminal ? 0.14 * (1 - Math.exp(-dt / 0.14)) : Math.min(dt, 1.1);
          const xErr = dx - tr.v * travelTime;
          // Reversals of meaningful speed are unlikely during an occlusion.
          const reverse = !terminal && tr.v * v < 0 ? Math.min(Math.abs(tr.v), Math.abs(v)) : 0;
          const dyMiss = tr.miss && !terminal ? dy / 8 : 0;
          const revTerm = reverse / 32;
          const xTerm = xErr / (15 + uncertaintyTime * 43);
          const yTerm = (yWeight * dy) / 22;
          const dxTerm = dx / (uncertaintyTime * 260);
          const cost = dyMiss * dyMiss + revTerm * revTerm + xTerm * xTerm + yTerm * yTerm + dxTerm * dxTerm;
          // A highlight can occupy the fourth peak while two bows overlap.
          // Treat an impossible jump as clutter and keep the predicted path.
          if (!terminal && cost > 12) {
            transCost[base + j] = 12;
            transTrack[base + j] = { ...tr, miss: tr.miss + 1 };
            continue;
          }
          // A long disappearance followed by a different position makes
          // identity unsafe, even if the other three paths are plausible.
          const blind = tr.blind || (dt > 1.45 && Math.abs(dx) > 60);
          transCost[base + j] = cost;
          transTrack[base + j] = { blind, x: o.x, y: o.y, t, v: isFirst ? 0 : 0.8 * v + 0.2 * tr.v, miss: 0 };
        }
      }
      for (let oi = 0; oi < activeOrders.length; oi++) {
        const perm = activeOrders[oi];
        const j0 = perm[0], j1 = perm[1], j2 = perm[2], j3 = perm[3];
        const cost = path.cost + transCost[j0] + transCost[4 + j1] + transCost[8 + j2] + transCost[12 + j3];
        next.push({
          tracks: [transTrack[j0], transTrack[4 + j1], transTrack[8 + j2], transTrack[12 + j3]],
          cost,
          perm,
          hasEndpoint,
        });
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    if (terminal) return next;
    // Bound memory while retaining alternatives for each assignment.
    const seen = new Map();
    const pruned = [];
    for (let i = 0; i < next.length; i++) {
      const path = next[i];
      const k = path.perm;
      const cnt = seen.get(k) || 0;
      if (cnt >= 3) continue;
      seen.set(k, cnt + 1);
      pruned.push(path);
      if (pruned.length >= 48) break;
    }
    return pruned;
  }

  function resolveTerminal(beam, groupsLen, end, target) {
    const next = advanceBeam(beam, terminalSlots, end, 0, end, false, true);
    const best = next[0],
      winner = best.perm[target - 1];
    const runner = next.find((path) => path.perm[target - 1] !== winner);
    const margin = runner.cost - best.cost;
    const residual = best.cost / groupsLen;
    // Reject both a globally poor fit and a near tie on the target,
    // even when the most likely permutation itself is unique.
    // A destination inferred entirely from missing observations is unsafe.
    const observed = best.hasEndpoint && !best.tracks[target - 1].blind;
    const reason = !observed ? 'endpoint' : residual > 7 ? 'fit' : margin < 2 ? 'ambiguous' : null;
    return { slot: reason ? null : winner + 1, margin, residual, reason, turns: groupsLen };
  }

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
    let beam = initialBeam(begin);
    for (let gi = 0; gi < groups.length; gi++) {
      beam = advanceBeam(beam, groups[gi].p, groups[gi].t, begin, end, gi === 0, false);
    }
    return resolveTerminal(beam, groups.length, end, target);
  }

  // Incremental mix-phase tracker: advances the beam as turns settle during
  // shuffling so the first choice frame only evaluates the trailing <820ms.
  class IncrementalTracker {
    constructor(motionRef) {
      this.motionRef = motionRef;
      this.frameCount = 0;
      this.raw = [];
      this.finalizedRaw = 0;
      this.readyTurns = [];
      this.shiftResolved = false;
      this.begin = null;
      this.beam = null;
      this.beamIndex = 0;
    }

    push(t, p) {
      this.frameCount++;
      pushRawBurst(this.raw, t, p);
      // Finalize raw groups whose neighbours and 300ms flash window are closed.
      while (this.finalizedRaw < this.raw.length - 1) {
        const i = this.finalizedRaw;
        const g = this.raw[i];
        const next = this.raw[i + 1];
        const nextClosed = i + 2 < this.raw.length || t - next.end > 150 || t - next.t > 300;
        const gMid = (g.t + g.end) / 2;
        if (!nextClosed || t - gMid < 300) break;
        const entry = finalizeRawGroup(this.raw, i);
        if (entry) this.readyTurns.push(entry);
        this.finalizedRaw++;
      }
      if (!this.shiftResolved && this.readyTurns.length >= 2) {
        if (this.readyTurns[1].t - this.readyTurns[0].t > 1200) this.readyTurns.shift();
        this.shiftResolved = true;
        this.begin = this.readyTurns[0].t;
        this.beam = initialBeam(this.begin);
      }
      // Once t - turn.t >= 820, yWeight is independent of the future choice timestamp.
      if (this.shiftResolved && this.beam) {
        while (this.beamIndex < this.readyTurns.length && t - this.readyTurns[this.beamIndex].t >= 820) {
          const turn = this.readyTurns[this.beamIndex];
          this.beam = advanceBeam(this.beam, turn.p, turn.t, this.begin, Infinity, this.beamIndex === 0, false);
          this.beamIndex++;
        }
      }
    }

    decide(frames, end, target) {
      const fail = (reason) => ({ slot: null, reason });
      if (!target) return fail('identity');
      // Build full turn list reusing already-finalized prefix.
      const groups = this.readyTurns.slice();
      for (let i = this.finalizedRaw; i < this.raw.length; i++) {
        const entry = finalizeRawGroup(this.raw, i);
        if (entry) groups.push(entry);
      }
      let beam = this.beam;
      let startIdx = this.beamIndex;
      if (!this.shiftResolved) {
        if (groups.length > 1 && groups[1].t - groups[0].t > 1200) groups.shift();
        beam = null;
        startIdx = 0;
      }
      if (groups.length < 5 || groups.length > 18 || end - groups[0].t < 1600 || end - groups.at(-1).t > 650)
        return fail('coverage');
      const begin = groups[0].t;
      if (
        groups.some((g, i) => i && g.t - groups[i - 1].t > 1100) ||
        frames.some((f, i) => i && f.t >= begin && f.t - frames[i - 1].t > 225) ||
        end - frames.at(-1).t > 225
      )
        return fail('gap');
      if (!beam) {
        beam = initialBeam(begin);
        startIdx = 0;
      }
      for (let gi = startIdx; gi < groups.length; gi++) {
        beam = advanceBeam(beam, groups[gi].p, groups[gi].t, begin, end, gi === 0, false);
      }
      return resolveTerminal(beam, groups.length, end, target);
    }
  }

  class Session {
    constructor(send) { this.send=send; this.window=0; this.motion=[]; this.faces=[]; this._tracker=null; }
    resetMotion() {
      this.motion=[];
      this._tracker=null;
    }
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
        const peaks=bowPeaks(frame);
        this.motion.push({t:time,p:peaks});
        if(this.motion.length>240) {
          this.motion.shift();
          this._tracker=null;
        } else {
          if(!this._tracker || this._tracker.motionRef!==this.motion || this._tracker.frameCount!==this.motion.length-1) {
            this._tracker=new IncrementalTracker(this.motion);
            for(let i=0;i<this.motion.length;i++) this._tracker.push(this.motion[i].t,this.motion[i].p);
          } else {
            this._tracker.push(time,peaks);
          }
        }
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
        this.resetMotion();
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
          if(this._tracker && this._tracker.motionRef===this.motion && this._tracker.frameCount===this.motion.length) {
            this.decision=this._tracker.decide(this.motion,time,this.target);
          } else {
            this.decision=trajectory(this.motion,time,this.target);
          }
          this.slot=this.target=this.decision.slot;
          this.resetMotion();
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
  let canvas,ctx,session,sessionId=null,sessionSeq=0,box,misses=0,lastFrame=-Infinity,lastPresented=null,lastRvfcAt=-Infinity;
  let bgWorker=null,bgWorkerUrl=null,trackedVideo=null;

  function stopBackgroundTicker() {
    if(bgWorker) {
      try { bgWorker.terminate(); } catch {}
      bgWorker=null;
    }
    if(bgWorkerUrl) {
      try { URL.revokeObjectURL(bgWorkerUrl); } catch {}
      bgWorkerUrl=null;
    }
  }

  // While a Violetta session is active in a hidden/background tab, Chrome
  // pauses requestVideoFrameCallback and throttles setInterval to 1000ms.
  // A dedicated worker timer keeps sampling the live video at ~15fps only
  // for the short duration of the active minigame, and stops immediately after.
  function ensureBackgroundTicker(video) {
    trackedVideo=video;
    if(bgWorker || !session || !box) return;
    if(typeof Worker!=='function' || typeof Blob!=='function' || typeof URL?.createObjectURL!=='function') return;
    if(!document.hidden && performance.now()-lastRvfcAt<250) return;
    try {
      bgWorkerUrl=URL.createObjectURL(new Blob(
        ['setInterval(()=>postMessage(0),66);'],
        {type:'application/javascript'}
      ));
      bgWorker=new Worker(bgWorkerUrl);
      bgWorker.onmessage=()=>{
        if(!session || !box || !trackedVideo) { stopBackgroundTicker(); return; }
        const now=performance.now();
        if(!document.hidden && now-lastRvfcAt<200) { stopBackgroundTicker(); return; }
        frame(trackedVideo,now,{source:'worker'});
      };
    } catch {
      stopBackgroundTicker();
    }
  }

  function stop() {
    stopBackgroundTicker();
    session=box=sessionId=trackedVideo=null;
    misses=0;
    lastFrame=-Infinity;
    lastPresented=null;
    lastRvfcAt=-Infinity;
    status.hidden=true;
  }

  function isActive() {
    return Boolean(session && !session.finalSent);
  }
  function needsLocate() {
    return Boolean(session && !box && !session.finalSent);
  }

  function frame(video,time=performance.now(),meta=null) {
    if(!box || !video.videoWidth || video.readyState<2) return;
    const isRvfc=meta?.source==='rvfc';
    if(isRvfc) {
      lastRvfcAt=time;
      if(bgWorker && !document.hidden) stopBackgroundTicker();
    }
    const presented=meta?.presentedFrames;
    if(presented!=null && presented===lastPresented) return;
    const dt=time-lastFrame;
    const inMix=session?.stage==='mix';
    // Never drop a fresh frame during mix before checking whether the choice
    // buttons just opened; only throttle repeated non-choice frames.
    if(dt<30 && !inMix) return;
    if(dt<30 && inMix && !isRvfc) return;
    if(!ctx) {
      canvas=document.createElement('canvas');
      canvas.width=420;
      canvas.height=300;
      ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.imageSmoothingEnabled=false;
    }
    const w=video.videoWidth,h=video.videoHeight;
    ctx.drawImage(video,box.x*w,box.y*h,box.w*w,box.h*h,0,0,420,300);
    const img=ctx.getImageData(0,0,420,300);
    if(dt<30 && inMix && phase(img,true)!=='choice') return;
    lastFrame=time;
    if(presented!=null) lastPresented=presented;
    const res=session.step(img,time);
    if(!res) {
      if(++misses>=5) { box=null; misses=0; stopBackgroundTicker(); }
      if(time-session.last>250) status.hidden=true;
      return;
    }
    misses=0;
    if(session.finalSent) stopBackgroundTicker();
    else if(document.hidden) ensureBackgroundTicker(video);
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
    // When requestVideoFrameCallback is actively delivering frames in the
    // foreground, avoid clobbering lastFrame with a stale scan poll.
    if(!document.hidden && time-lastRvfcAt<200 && lastPresented!=null) return;
    frame(video,time,{source:'scan'});
    if(session && box && !session.finalSent && (document.hidden || time-lastRvfcAt>=250)) {
      ensureBackgroundTicker(video);
    }
  }
  window.violetta={scan,frame,stop,slotPoint,isActive,needsLocate};
})();
