/**
 * 거탐 남은 시간 표시.
 * 안내창에 적힌 "N초 후 거짓말 탐지 미니게임이 시작됩니다"의 숫자만 읽어 시작 시각을 계산한다.
 * 읽지 못하면 제한 시간을 추측하지 않고 감지한 뒤 지난 시간만 보여 준다.
 * 미니게임 화면은 읽지 않으며 답 찾기나 입력과는 관계가 없다.
 */
(() => {
  const GLYPH_W = 12, GLYPH_H = 16;
  // 감지 상자에 대한 숫자 자리의 비율, 1920×1080에서의 크기, 숫자 색, 숫자 높이, 숫자 모양.
  const PANELS = {
    'mushroom-color-layout': {
      area: [-0.10, 0.03, 0.24, 0.19], size: [83, 61], max: 14, height: [20, 36],
      ink: (r, g, b) => r > 150 && g > 90 && r - b > 80,
      glyphs: /*M*/{
        '0':'01599dea951006effffffd403dffdbbfffd14fff6008ffe15fff2000dfe15fff2000dfe15fff2000dfe15fff2000dfe35fff2000dff55fff2000dff45fff2000dff35fff2000dff35fff5004eff32dffeddefff106effffffe80005aeffe9400',
        '1':'000149def8000029effffa00007ffffffa00007ffffffb00001667effb00000000effb00000000effb00000000effb00000000effb00000000effb00000000effb00000000effb00000000dffb00000000dffb00000000cffb000000007ff900',
        '2':'026afed863000afffffffc2005dddddfff700000002dff8000000009ff700000000aff700000003eff60000002cffd2000001afff70000009fff91000003effd1000002dffe4000002cfffd3000007fffffedb6009ffffffffc006efeddfff70',
        '3':'029ccddcb50003fffffffd1002a888cfff400000004fff400000001eff400001004eff50008daaeffe2001dffffffa0000cfeefffc10002856aefe300000001dff800000000cff800000004eff8005eeedeffe5008ffffffe81004ffffdb6100',
        '4':'0000026bf81000001bfffd2000019ffffe200006ffffff30001affefff30007ff97eff3001cfd12dfd2005ef702dff301cfe302dff307ffc535eff60cfffdcdffff5effffffffff85accccdfffe90132136eff500000001cff300000000cfc10',
        '5':'0268efff960008ffffffff0009fffedddd0009ffb300000009ff4000000009ff6000000009ffdb22100009ffffffc40007ffffffff00018bbbdfff000000002dff100000000dff900000008fff5007ddddeffd0009ffffffd20004dffffd6000',
        '6':'0002999dfa30004effffff8004dfffcbbb5006ffc41000000aff700000001effa10000001effec9333001efffffffd301effffffff801efffaadffd01dff9003ffc01aff8001ffc01affc127ffc006fffdeeffa003dffffffb300037ffffb100',
        '7':'29dffffedf604fffffffffc119eeeeffffe40000003effd30000000cffa00000004eff400000006ffc10000003eff70000000affe10000003fff600000008ffe40000000cffb00000002dff70000000bffe20000000eff800000000efa000000',
        '8':'00069e766000009ffffff91005efeddfff8006ffb02dffb006ff900bffb006ff600bffb006ff934cff7001efffffff2003efffffff6006fffeefffb008ff9338ffd11efd2002ffe11eff800bffe108ffeddeffb006effffffe40004dfffb8200',
        '9':'00368ff8610001effffffd201affdddfffb12fff4018fff22fff4004fff22ffe3004fff22fff6006fff21cffe99efff207fffffffff2018ddecefff200022317fff200000004fff20000003effc1028dddefffb109ffffffea2004fffffb5000',
      }/*M*/,
    },
    'shape-panel-layout': {
      area: [0.08, 0.08, 0.30, 0.18], size: [190, 101], max: 9, height: [20, 34],
      ink: (r, g, b) => r + g + b < 510,
      glyphs: /*S*/{
        '0':'0004a9cfe300006dfffffd3005ffffddffe518ff7327fff75efd3004eff77ffd3003dff77ffd3003dff77ffd3003dff77ffd3003dff77ffd3003dff77ffd3003dff77ffd3003dfe55eff9005efc11dffd98bffc009effffffd200048fffda300',
        '1':'000028afe3000002aefff800006efffff600007fffffe40000277cffe400000005ffe400000005ffe400000004efe400000002dfe400000002dfe400000002dfe400000002dfe400000002dfb400000002dff600000003dfe400000003dff600',
        '2':'027adaab800005dffffff800039baccffe400011113dff600000000cff500000000cff500000000cfd300000006ef800000003efd20000003dfe60000005dff91000002dffa10000008eff91100005fffffcc91005dfffffd920028defdaa920',
        '3':'006adaac740001effffffd1000688cdfff500000012dff500000000dff500000000dff500023005efd40005feeffe500005fffffe20000399bbefc000000011dff400000000bff5000000009ff500188889efe3005fffffff80002bffffa5100',
        '4':'0000048bf800000008effb0000005dfffa000001affffa000006feaefa00002ef81dfa00005ff50dfa0001df900dfa0007fe6009ca000bfe836bfc203effedffffc13bffffffffe3147777befe6000000008fb400000000dfb300000000dfa00',
        '5':'0149adffda2004ceffffff6006fffa88ab200affc10001000bffb00000000bffb000000007ffebba620006fffffffd1005eccccefe4000100008fed100000007ffe100000007ffe10111111affa109cdcccefe5019aefffed6000134bfd53100',
        '6':'00016ccfba50006cffffffa003fffb889c500affa10001003dfe400000005ffe300000005fffcba666105fffffffff105fffffdfff505fff721affd55ffe3005eff53dff6006fff50aff9119ffc106ffdccdff60018affffc7100014aad83000',
        '7':'06efffffaa201bffffffffa117cb97afffc10111011dff900000003efe200000004ffd00000000afe500000003ef8100000005ff5000000007fe100000004efb00000000dfe400000001dfb100000006ef8000000019ff200000002cea000000',
        '8':'0117affda320069ffffffdb009fffd9bffe00dfff302dfe00dffd003dfe00effa003efd005eff337ff9001bffffffe7001affffffc3006dfd63dff800cff9005efb00eff9003dfb008ffb004dfe004fff69defe0006ffffffd700005bffd7310',
        '9':'05cfffffc4300ffffffffed70fffc00cfffa7fff5005fffaafff5005fffaafff5005fffa7ffffffffffa08fffffffffa007ffdaffffa00055308fffa00000005fff000000005fff000000038fff00003aadfff80003fffffca30003ffff52000',
      }/*S*/,
    },
  };
  const MATCH_LIMIT = 0.17, MATCH_MARGIN = 0.03;
  const SHOW_MS = 60000, RETRY_MS = 6000;

  // 이어진 점 덩어리를 찾는다.
  function components(mask, width, height) {
    const seen = new Uint8Array(mask.length), found = [];
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || seen[start]) continue;
      const stack = [start], points = [];
      seen[start] = 1;
      let left = width, right = 0, top = height, bottom = 0;
      while (stack.length) {
        const at = stack.pop(), x = at % width, y = (at - x) / width;
        points.push(at);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
            const next = ny * width + nx;
            if (mask[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
          }
        }
      }
      found.push({points, left, top, w: right - left + 1, h: bottom - top + 1});
    }
    return found;
  }

  // 높이를 맞추고 가로 비율은 지킨 12×16 모양. 값은 칸이 채워진 정도(0~1)다.
  function shapeOf(part, width) {
    const scale = GLYPH_H / part.h, shift = (GLYPH_W - part.w * scale) / 2;
    const cells = new Float32Array(GLYPH_W * GLYPH_H);
    for (const at of part.points) {
      const x = at % width - part.left, y = Math.floor(at / width) - part.top;
      const x0 = x * scale + shift, x1 = x0 + scale, y0 = y * scale, y1 = y0 + scale;
      for (let cy = Math.floor(y0); cy < Math.min(GLYPH_H, y1); cy++) {
        const dy = Math.min(y1, cy + 1) - Math.max(y0, cy);
        for (let cx = Math.max(0, Math.floor(x0)); cx < Math.min(GLYPH_W, x1); cx++) {
          const dx = Math.min(x1, cx + 1) - Math.max(x0, cx);
          if (dx > 0 && dy > 0) cells[cy * GLYPH_W + cx] += dx * dy;
        }
      }
    }
    return cells;
  }

  function digitParts(image, panel) {
    const {data, width, height} = image, mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = panel.ink(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) ? 1 : 0;
    const [low, high] = panel.height;
    // 자리 가장자리에 닿은 덩어리는 창 테두리나 배경이다.
    return components(mask, width, height)
      .filter(p => p.h >= low && p.h <= high && p.w >= 4 && p.w <= p.h && p.points.length >= p.h * 3 &&
        p.left > 0 && p.top > 0 && p.left + p.w < width && p.top + p.h < height)
      .sort((a, b) => a.left - b.left);
  }

  function readDigit(cells, glyphs) {
    const scores = Object.entries(glyphs).map(([digit, text]) => {
      let sum = 0;
      for (let i = 0; i < cells.length; i++) sum += Math.abs(cells[i] - parseInt(text[i], 16) / 15);
      return [sum / cells.length, digit];
    }).sort((a, b) => a[0] - b[0]);
    return scores.length > 1 && scores[0][0] <= MATCH_LIMIT && scores[1][0] - scores[0][0] >= MATCH_MARGIN
      ? scores[0][1] : null;
  }

  // 숫자를 확실히 읽었을 때만 초를 돌려준다.
  function readSeconds(image, kind) {
    const panel = PANELS[kind];
    if (!panel) return null;
    const parts = digitParts(image, panel);
    if (parts.length < 1 || parts.length > 2) return null;
    if (parts.length === 2) {
      const [a, b] = parts;
      if (b.left - (a.left + a.w) > a.h * 0.6 || Math.abs(a.top - b.top) > 4 || Math.abs(a.h - b.h) > 4) return null;
    }
    const digits = parts.map(p => readDigit(shapeOf(p, image.width), panel.glyphs));
    if (digits.includes(null) || (digits.length === 2 && digits[0] === '0')) return null;
    const seconds = Number(digits.join(''));
    return seconds <= panel.max ? seconds : null;
  }

  let canvas;
  function readFrame(video, evidence) {
    const kind = evidence?.templateEvidence || evidence?.structuralEvidence, panel = PANELS[kind];
    const box = evidence?.analysisBox, base = evidence?.analysisSize;
    if (!panel || !box || !base || !video?.videoWidth || video.readyState < 2) return null;
    const sx = video.videoWidth / base.width, sy = video.videoHeight / base.height;
    const [x, y, w, h] = panel.area, [width, height] = panel.size;
    canvas ||= document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, (box.x + x * box.width) * sx, (box.y + y * box.height) * sy,
      w * box.width * sx, h * box.height * sy, 0, 0, width, height);
    return readSeconds(ctx.getImageData(0, 0, width, height), kind);
  }

  const clock = at => new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(at);

  class PopupCountdown {
    constructor() { this.state = null; }

    // 새 거탐을 감지한 순간 한 번 부른다. 어떤 오류도 원래 알림을 막지 않는다.
    begin(video, evidence, now = Date.now()) {
      const state = this.state = {at: now, seconds: null, deadline: null};
      const read = at => {
        try {
          const seconds = readFrame(video, evidence);
          if (seconds !== null) { state.seconds = seconds; state.deadline = at + seconds * 1000; }
        } catch { /* 읽지 못하면 지난 시간만 보여 준다. */ }
      };
      read(now);
      // 효과에 가려 못 읽었으면 잠깐 더 읽어 본다. 화면 표시만 바뀌고 알림은 다시 보내지 않는다.
      const retry = () => {
        const at = Date.now();
        if (this.state !== state || state.deadline !== null || at - state.at > RETRY_MS) return;
        read(at);
        setTimeout(retry, 100);
      };
      if (state.deadline === null && PANELS[evidence?.templateEvidence || evidence?.structuralEvidence]) setTimeout(retry, 100);
      return state; // 곧바로 다시 읽어 성공하면 전송 직전의 설명에도 반영된다.
    }

    stop() { this.state = null; }

    // 타이머 화면과 작은 창에 보일 문구. 감지하고 1분이 지나면 사라진다.
    text(now = Date.now()) {
      const s = this.state;
      if (!s || now - s.at > SHOW_MS || now < s.at) return '';
      const passed = '감지한 지 ' + Math.floor((now - s.at) / 1000) + '초 지남';
      if (s.deadline === null) return passed;
      const left = Math.ceil((s.deadline - now) / 1000);
      return left > 0 ? '미니게임 시작까지 약 ' + left + '초' : '미니게임 시작됨 · ' + passed;
    }
  }

  // 알림에 넣을 한 줄.
  function caption(info) {
    if (!info) return '';
    return info.deadline === null
      ? '⏱ 감지 ' + clock(info.at) + ' · 남은 시간 모름(이 시각부터 세어 보세요)'
      : '⏱ 감지 ' + clock(info.at) + ' · 미니게임 시작까지 약 ' + info.seconds + '초 남음(마감 ' + clock(info.deadline) + ')';
  }

  const api = {PopupCountdown, readSeconds, caption, PANELS, digitParts, shapeOf};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'object') return;
  const timer = window.popupCountdown = Object.assign(new PopupCountdown(), {caption});
  // 타이머 화면의 거탐 시간. 작은 창(PIP)은 스스로 같은 문구를 읽는다.
  const box = typeof document === 'object' ? document.getElementById?.('popup-countdown') : null;
  if (box) setInterval(() => {
    const text = timer.text();
    if (box.textContent === text) return;
    box.textContent = text;
    box.hidden = !text;
  }, 200);
})();
