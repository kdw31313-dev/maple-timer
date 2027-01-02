'use strict';
// 메이플스토리 거짓말탐지기 전 유형 알림 전용 확장 테스트 (합성 UI 픽스처 기반).
// 실제 게임 화면/실제 텔레그램 발송은 사용하지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const variants = require('../js/lieDetectorVariants.js');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const mainSrc = read('js/monitors/main.js');
const notifierSrc = read('js/telegramNotifier.js');
const variantSrc = read('js/lieDetectorVariants.js');
const htmlSrc = read('index.html');
const slice = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end));

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
const errJson = (status, body) => ({ ok: false, status, json: async () => body });
const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

// ── 합성 게임 화면 & 모달 픽스처 빌더 ────────────────────────────────
function makeHuntingBackground(width = 480, height = 270, seed = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const wave = Math.sin((x + seed * 11) / 21) * 18 + Math.cos((y - seed * 7) / 19) * 14;
      data[i] = Math.max(0, Math.min(255, Math.round(78 + wave)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(108 + wave * 0.8)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(88 - wave * 0.5)));
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

function fillRect(frame, x, y, w, h, r, g, b) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(frame.width, Math.ceil(x + w));
  const y1 = Math.min(frame.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const i = (py * frame.width + px) * 4;
      frame.data[i] = r;
      frame.data[i + 1] = g;
      frame.data[i + 2] = b;
      frame.data[i + 3] = 255;
    }
  }
}

function strokeRect(frame, x, y, w, h, r, g, b, thickness = 2) {
  fillRect(frame, x, y, w, thickness, r, g, b);
  fillRect(frame, x, y + h - thickness, w, thickness, r, g, b);
  fillRect(frame, x, y, thickness, h, r, g, b);
  fillRect(frame, x + w - thickness, y, thickness, h, r, g, b);
}

// 한글/문장 느낌의 가로 획 패턴 그리기
function drawTextStrokes(frame, x, y, w, h, r, g, b, glyphStep = 5) {
  for (let gx = x; gx < x + w - 2; gx += glyphStep) {
    const gw = Math.max(2, glyphStep - 2);
    fillRect(frame, gx, y + 1, gw, 2, r, g, b);
    fillRect(frame, gx, y + Math.floor(h / 2), gw, 2, r, g, b);
    fillRect(frame, gx + 1, y + 1, 1, Math.max(3, h - 2), r, g, b);
  }
}

function drawModalShell(frame, x, y, w, h, bodyColor = [34, 44, 62]) {
  // 바깥 밝은 테두리 + 어두운 모달 본체 + 상단 헤더 바
  fillRect(frame, x, y, w, h, ...bodyColor);
  const hdrH = Math.round(h * 0.14);
  fillRect(frame, x + 2, y + 2, w - 4, hdrH, 24, 52, 82);
  drawTextStrokes(frame, x + 14, y + 6, Math.round(w * 0.55), Math.max(6, hdrH - 10), 245, 224, 120, 6);
  strokeRect(frame, x, y, w, h, 180, 200, 225, 2);
}

// 1) 일반 문장 입력 거탐 합성 화면
function makeTextInputScene({ width = 480, height = 270, x = 130, y = 45, w = 210, h = 155, seed = 0 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  drawModalShell(frame, x, y, w, h);
  // 상단 제시 문구 박스 (밝은 양피지/회백색 바탕 + 진한 문구 획)
  const px = x + Math.round(w * 0.08);
  const py = y + Math.round(h * 0.22);
  const pw = Math.round(w * 0.84);
  const ph = Math.round(h * 0.30);
  fillRect(frame, px, py, pw, ph, 228, 225, 214);
  strokeRect(frame, px, py, pw, ph, 110, 120, 138, 1);
  drawTextStrokes(frame, px + 10, py + 8, pw - 20, 12, 32, 36, 48, 5);
  drawTextStrokes(frame, px + 16, py + 24, pw - 32, 12, 48, 30, 56, 6);
  // 아래 1줄 입력창 (깨끗한 흰색 1줄)
  const ix = x + Math.round(w * 0.08);
  const iy = y + Math.round(h * 0.60);
  const iw = Math.round(w * 0.84);
  const ih = Math.round(h * 0.13);
  fillRect(frame, ix, iy, iw, ih, 246, 248, 252);
  strokeRect(frame, ix, iy, iw, ih, 120, 150, 190, 1);
  // 하단 확인 버튼
  const bx = x + Math.round(w * 0.34);
  const by = y + Math.round(h * 0.80);
  fillRect(frame, bx, by, Math.round(w * 0.32), Math.round(h * 0.13), 26, 165, 185);
  return { frame, box: { x, y, w, h } };
}

// 2) 올바른 문장 찾기 합성 화면 (5개 문장 행)
function makeCorrectSentenceScene({ width = 480, height = 270, x = 120, y = 32, w = 240, h = 190, seed = 1 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  drawModalShell(frame, x, y, w, h);
  const rx = x + Math.round(w * 0.07);
  const rw = Math.round(w * 0.86);
  const startY = y + Math.round(h * 0.19);
  const rowH = Math.round(h * 0.10);
  const gap = Math.round(h * 0.032);
  for (let i = 0; i < 5; i++) {
    const ry = startY + i * (rowH + gap);
    fillRect(frame, rx, ry, rw, rowH, 212, 222, 236);
    strokeRect(frame, rx, ry, rw, rowH, 120, 140, 165, 1);
    drawTextStrokes(frame, rx + 12, ry + 4, rw - 24, Math.max(6, rowH - 8), 28, 36, 48, 5);
  }
  // 하단 확인 버튼
  fillRect(frame, x + Math.round(w * 0.36), y + Math.round(h * 0.87), Math.round(w * 0.28), Math.round(h * 0.09), 34, 158, 186);
  return { frame, box: { x, y, w, h } };
}

// 3a) 클릭 거탐 합성 화면 (반투명 이동형 사각 창)
function makeClickRectScene({ width = 480, height = 270, x = 170, y = 78, w = 124, h = 76, seed = 2 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  // 반투명 청보라 내부 + 선명한 청록 발광 테두리 + 클릭 안내 문구
  for (let py = y + 2; py < y + h - 2; py++) {
    for (let px = x + 2; px < x + w - 2; px++) {
      const i = (py * width + px) * 4;
      frame.data[i] = Math.round(frame.data[i] * 0.3 + 38 * 0.7);
      frame.data[i + 1] = Math.round(frame.data[i + 1] * 0.3 + 72 * 0.7);
      frame.data[i + 2] = Math.round(frame.data[i + 2] * 0.3 + 158 * 0.7);
    }
  }
  strokeRect(frame, x, y, w, h, 96, 225, 255, 2);
  drawTextStrokes(frame, x + 16, y + 18, w - 32, 10, 255, 232, 110, 5);
  drawTextStrokes(frame, x + 24, y + 36, w - 48, 10, 245, 250, 255, 5);
  return { frame, box: { x, y, w, h } };
}

// 3b) 클릭 거탐 합성 화면 (반투명 이동형 원형 창)
function makeClickCircleScene({ width = 480, height = 270, cx = 290, cy = 132, r = 36, seed = 3 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  for (let py = cy - r - 2; py <= cy + r + 2; py++) {
    for (let px = cx - r - 2; px <= cx + r + 2; px++) {
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const dist = Math.hypot(px - cx, py - cy);
      const i = (py * width + px) * 4;
      if (Math.abs(dist - r) <= 1.6) {
        frame.data[i] = 110; frame.data[i + 1] = 235; frame.data[i + 2] = 255;
      } else if (dist < r - 1.6) {
        frame.data[i] = Math.round(frame.data[i] * 0.25 + 42 * 0.75);
        frame.data[i + 1] = Math.round(frame.data[i + 1] * 0.25 + 76 * 0.75);
        frame.data[i + 2] = Math.round(frame.data[i + 2] * 0.25 + 162 * 0.75);
      }
    }
  }
  drawTextStrokes(frame, cx - 20, cy - 8, 40, 12, 255, 232, 110, 5);
  return { frame, box: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 } };
}

// 4) 투명 도형 찾기 합성 화면 (어두운 게임 영역 + 내부 반투명 발광 도형 윤곽 + 진행 게이지)
function makeTransparentShapeScene({ width = 480, height = 270, x = 130, y = 34, w = 220, h = 185, shapeDx = 0, seed = 4 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  drawModalShell(frame, x, y, w, h);
  // 어두운 균일 아레나
  const ax = x + Math.round(w * 0.08);
  const ay = y + Math.round(h * 0.19);
  const aw = Math.round(w * 0.84);
  const ah = Math.round(h * 0.61);
  fillRect(frame, ax, ay, aw, ah, 18, 26, 38);
  strokeRect(frame, ax, ay, aw, ah, 68, 92, 122, 1);
  // 내부 반투명 발광 마름모/원형 윤곽선 (빈 내부)
  const scx = ax + Math.round(aw * 0.5) + shapeDx;
  const scy = ay + Math.round(ah * 0.5);
  const sr = Math.round(Math.min(aw, ah) * 0.24);
  for (let py = scy - sr - 2; py <= scy + sr + 2; py++) {
    for (let px = scx - sr - 2; px <= scx + sr + 2; px++) {
      const d = Math.abs(px - scx) + Math.abs(py - scy);
      if (Math.abs(d - sr) <= 2) {
        const i = (py * width + px) * 4;
        frame.data[i] = 125; frame.data[i + 1] = 228; frame.data[i + 2] = 248;
      }
    }
  }
  // 하단 진행 게이지 바
  const gx = x + Math.round(w * 0.10);
  const gy = y + Math.round(h * 0.85);
  const gw = Math.round(w * 0.80);
  const gh = Math.round(h * 0.07);
  fillRect(frame, gx, gy, gw, gh, 40, 48, 60);
  fillRect(frame, gx + 1, gy + 1, Math.round(gw * 0.55), gh - 2, 48, 210, 145);
  return { frame, box: { x, y, w, h } };
}

// 5) 생성형 AI 거짓말 탐지기 합성 화면 (고엔트로피 다채색 생성 이미지 + 질문 + 보기 버튼)
function makeGenerativeAiScene({ width = 480, height = 270, x = 135, y = 30, w = 215, h = 195, seed = 5 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  drawModalShell(frame, x, y, w, h);
  // 다채로운 생성 이미지 뷰포트 (4사분면에 서로 다른 색조와 텍스처 배치)
  const vx = x + Math.round(w * 0.10);
  const vy = y + Math.round(h * 0.20);
  const vw = Math.round(w * 0.80);
  const vh = Math.round(h * 0.52);
  const palette = [
    [225, 72, 66],   // 빨강
    [238, 188, 48],  // 노랑
    [52, 196, 108],  // 초록
    [66, 140, 236],  // 파랑
    [196, 86, 224],  // 보라
    [245, 134, 48],  // 주황
  ];
  for (let py = vy; py < vy + vh; py++) {
    for (let px = vx; px < vx + vw; px++) {
      const cell = (Math.floor((px - vx) / 14) + Math.floor((py - vy) / 14) * 3) % palette.length;
      const base = palette[cell];
      const tex = (((px * 7 + py * 13) % 29) - 14) * 2;
      const i = (py * width + px) * 4;
      frame.data[i] = Math.max(0, Math.min(255, base[0] + tex));
      frame.data[i + 1] = Math.max(0, Math.min(255, base[1] - tex));
      frame.data[i + 2] = Math.max(0, Math.min(255, base[2] + tex));
      frame.data[i + 3] = 255;
    }
  }
  strokeRect(frame, vx, vy, vw, vh, 210, 220, 235, 1);
  // 하단 선택지 버튼 3개
  const by = y + Math.round(h * 0.79);
  const bh = Math.round(h * 0.13);
  const bw = Math.round(w * 0.24);
  for (let k = 0; k < 3; k++) {
    const bx = x + Math.round(w * (0.09 + k * 0.29));
    fillRect(frame, bx, by, bw, bh, 38, 152, 196);
    drawTextStrokes(frame, bx + 6, by + 5, bw - 12, Math.max(6, bh - 10), 255, 255, 255, 5);
  }
  return { frame, box: { x, y, w, h } };
}

// 6) 음성 거짓말 탐지기 합성 화면 (재생 버튼 + 4칸 숫자 슬롯 + 3x4 키패드 격자)
function makeVoiceDetectorScene({ width = 480, height = 270, x = 140, y = 32, w = 200, h = 192, seed = 6 } = {}) {
  const frame = makeHuntingBackground(width, height, seed);
  drawModalShell(frame, x, y, w, h);
  // 상단 왼쪽 재생 버튼 (선명한 청록 원/알약형 버튼)
  fillRect(frame, x + Math.round(w * 0.10), y + Math.round(h * 0.22), Math.round(w * 0.18), Math.round(h * 0.16), 34, 190, 150);
  // 상단 오른쪽 4칸 숫자 슬롯
  const slotW = Math.round(w * 0.12);
  const slotH = Math.round(h * 0.14);
  const slotY = y + Math.round(h * 0.23);
  for (let s = 0; s < 4; s++) {
    const sx = x + Math.round(w * (0.34 + s * 0.15));
    fillRect(frame, sx, slotY, slotW, slotH, 232, 238, 245);
    strokeRect(frame, sx, slotY, slotW, slotH, 100, 120, 145, 1);
  }
  // 하단 3x4 숫자 키패드 격자
  const cols = 3;
  const rows = 4;
  const padX = x + Math.round(w * 0.12);
  const padY = y + Math.round(h * 0.46);
  const keyW = Math.round(w * 0.22);
  const keyH = Math.round(h * 0.09);
  const gapX = Math.round(w * 0.05);
  const gapY = Math.round(h * 0.025);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const kx = padX + c * (keyW + gapX);
      const ky = padY + r * (keyH + gapY);
      fillRect(frame, kx, ky, keyW, keyH, 196, 206, 220);
      // 중앙 숫자 점/획
      fillRect(frame, kx + Math.round(keyW * 0.42), ky + Math.round(keyH * 0.3), Math.max(3, Math.round(keyW * 0.16)), Math.max(3, Math.round(keyH * 0.4)), 25, 32, 44);
    }
  }
  return { frame, box: { x, y, w, h } };
}

// 비올레타 합성 화면 (오분류 배제 검증용)
function makeViolettaScene(width = 480, height = 270) {
  const frame = makeHuntingBackground(width, height, 9);
  const x = 110, y = 40, w = 252, h = 180;
  fillRect(frame, x, y, w, h, 28, 34, 46);
  // 비올레타 특유 청록 헤더 + 흰 테두리 + 하단 4개 동일 간격 버튼
  fillRect(frame, x + 8, y + 12, w - 16, 22, 240, 240, 240);
  fillRect(frame, x + 8, y + 15, w - 16, 17, 8, 59, 84);
  const slots = [65 / 420, 162 / 420, 259 / 420, 356 / 420];
  for (const su of slots) {
    fillRect(frame, x + Math.round(su * w) - 20, y + Math.round(0.83 * h), 40, 18, 20, 178, 190);
  }
  strokeRect(frame, x, y, w, h, 210, 220, 230, 2);
  return frame;
}

// ── 1. 6개 신규 거탐 유형 분류·교차 오탐 방지 테스트 ─────────────────
test('6개 거탐 유형 합성 픽스처를 각각 정확한 유형·문구로 첫 프레임에 분류한다', () => {
  const cases = [
    ['textInput', makeTextInputScene().frame, /📝 거짓말탐지기: 문장 입력/],
    ['correctSentence', makeCorrectSentenceScene().frame, /📚 거짓말탐지기: 올바른 문장 찾기/],
    ['clickDetector', makeClickRectScene().frame, /🖱️ 거짓말탐지기: 클릭 거탐/],
    ['clickDetector', makeClickCircleScene().frame, /🖱️ 거짓말탐지기: 클릭 거탐/],
    ['transparentShape', makeTransparentShapeScene().frame, /🔷 거짓말탐지기: 투명 도형 찾기/],
    ['generativeAi', makeGenerativeAiScene().frame, /🤖 거짓말탐지기: 생성형 AI 퀴즈/],
    ['voiceDetector', makeVoiceDetectorScene().frame, /🔊 거짓말탐지기: 음성 거탐/],
  ];
  for (const [expected, frame, pattern] of cases) {
    const hit = variants.detectFrame(frame);
    assert.ok(hit, `${expected} 미감지`);
    assert.equal(hit.variant, expected, `${expected} 오분류 -> ${hit.variant}`);
    assert.match(hit.alertText, pattern);
    assert.ok(hit.score >= 0.72, `${expected} score=${hit.score}`);
    assert.ok(hit.normalizedBox && hit.normalizedBox.w > 0.1 && hit.normalizedBox.h > 0.1);
  }
});

test('올바른 문장 찾기는 임의 정답 추측을 포함하지 않고, 음성 거탐은 숫자 자동 판별을 주장하지 않는다', () => {
  const cs = variants.detectFrame(makeCorrectSentenceScene().frame);
  const csCaption = variants.formatVariantCaption(cs);
  assert.doesNotMatch(csCaption, /정답\s*[1-5]번|추천\s*[1-5]번/);

  const vo = variants.detectFrame(makeVoiceDetectorScene().frame);
  const voCaption = variants.formatVariantCaption(vo);
  assert.match(voCaption, /직접 입력/);
  assert.match(voCaption, /음성 판별 불가/);
  assert.doesNotMatch(voCaption, /인식된 숫자/);
});

test('일반 사냥 화면·빈 화면·화장한 비올레타 화면에서는 오탐을 내지 않는다', () => {
  // 빈 검은 화면
  assert.equal(variants.detectFrame({ width: 480, height: 270, data: new Uint8ClampedArray(480 * 270 * 4) }), null);
  // 일반 사냥 배경 여러 시드
  for (let seed = 0; seed < 5; seed++) {
    const bg = makeHuntingBackground(480, 270, seed);
    // 미니맵/채팅/HP바 같은 일반 HUD 추가
    fillRect(bg, 4, 20, 72, 42, 24, 34, 52);
    fillRect(bg, 100, 242, 280, 22, 30, 34, 42);
    assert.equal(variants.detectFrame(bg), null, `seed=${seed}에서 오탐`);
  }
  // 화장한 비올레타 팝업은 기존 violetta.js 전담 -> 제외되어야 함
  assert.equal(variants.detectFrame(makeViolettaScene()), null);
});

test('위치·해상도가 달라져도 감지되고 비활성화한 유형만 정확히 제외된다', () => {
  // 640x360 해상도 + 오른쪽으로 이동된 위치
  const moved = makeTextInputScene({ width: 640, height: 360, x: 280, y: 70, w: 260, h: 200 });
  const hit = variants.detectFrame(moved.frame);
  assert.equal(hit?.variant, 'textInput');

  // 특정 유형 끄기
  const disabled = { ...variants.defaultSettings(), textInput: false };
  assert.equal(variants.detectFrame(moved.frame, disabled), null);
  assert.equal(variants.detectFrame(makeVoiceDetectorScene().frame, disabled)?.variant, 'voiceDetector');
});

// ── 2. 이벤트 단위 중복 방지 + 클릭 창 이동 비스팸 + 재등장 재알림 ───
test('첫 프레임 즉시 발송, 동일 이벤트 중복 차단(클릭 창 이동 포함), 사라진 뒤 재등장 시 새 이벤트 발송', () => {
  const fired = [];
  const tracker = new variants.VariantTracker({
    onDetect: (ev) => fired.push(ev),
  });
  const bg = makeHuntingBackground();

  // 클릭 거탐 창 등장 -> 첫 프레임 즉시 발송
  const e1 = tracker.observe(makeClickRectScene({ x: 80, y: 60 }).frame, 1000);
  assert.ok(e1 && !e1.duplicate);
  assert.equal(fired.length, 1);

  // 클릭 후 창이 다른 좌표로 이동 (2회/5회 클릭) -> 같은 이벤트이므로 중복 알림 없음!
  const e2 = tracker.observe(makeClickRectScene({ x: 280, y: 120 }).frame, 1600);
  assert.ok(e2 && e2.duplicate);
  assert.equal(e2.eventId, e1.eventId);
  assert.equal(fired.length, 1);

  // 잠깐 1초 사라졌다가 다시 보여도(깜빡임/가림) 같은 이벤트 유지
  tracker.observe(bg, 2200);
  tracker.observe(bg, 3000);
  const e3 = tracker.observe(makeClickRectScene({ x: 180, y: 90 }).frame, 3400);
  assert.ok(e3 && e3.duplicate);
  assert.equal(fired.length, 1);

  // 완전히 사라짐 (>= absentResetMs 4500ms) -> 이벤트 해제
  tracker.observe(bg, 4000);
  tracker.observe(bg, 9000);

  // 나중에 새 클릭 거탐 등장 -> 새 이벤트로 즉시 발송!
  const e4 = tracker.observe(makeClickRectScene({ x: 140, y: 80 }).frame, 9500);
  assert.ok(e4 && !e4.duplicate);
  assert.notEqual(e4.eventId, e1.eventId);
  assert.equal(fired.length, 2);
});

test('비올레타 활성 상태(violettaActive=true)에서는 다른 유형 감지를 보류한다', () => {
  const fired = [];
  const tracker = new variants.VariantTracker({ onDetect: (ev) => fired.push(ev) });
  const res = tracker.observe(makeTextInputScene().frame, 1000, { violettaActive: true });
  assert.equal(res, null);
  assert.equal(fired.length, 0);
});

// ── 3. 크롭 사진 생성(PNG/JPEG data URL -> Blob) 및 폴백 ─────────────
test('cropVariantPhoto가 패딩 포함 크롭 영역과 PNG data URL·Blob을 생성한다', () => {
  const fakePngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]).toString('base64');
  const draws = [];
  const fakeDoc = {
    createElement() {
      const ctx = {
        imageSmoothingQuality: 'low',
        drawImage(...args) { draws.push(args); },
        putImageData() {},
      };
      return {
        width: 0,
        height: 0,
        getContext: () => ctx,
        toDataURL: (mime) => `data:${mime};base64,${fakePngBase64}`,
      };
    },
  };
  const video = { videoWidth: 1920, videoHeight: 1080 };
  const photo = variants.cropVariantPhoto(video, { x: 0.25, y: 0.20, w: 0.40, h: 0.50 }, { document: fakeDoc });

  assert.match(photo.dataUrl, /^data:image\/png;base64,/);
  assert.equal(photo.mimeType, 'image/png');
  assert.ok(photo.blob instanceof Blob);
  assert.ok(photo.blob.size > 0);
  assert.equal(photo.cropRect.isFullFrame, false);
  assert.ok(photo.cropRect.x < 1920 * 0.25 && photo.cropRect.y < 1080 * 0.20, '8% 패딩 적용');
  assert.equal(draws.length, 1);

  // box가 없으면 전체 화면 폴백
  const full = variants.cropVariantPhoto(video, null, { document: fakeDoc });
  assert.equal(full.cropRect.isFullFrame, true);
  assert.equal(full.cropRect.w, 1920);
  assert.equal(full.cropRect.h, 1080);
});

// ── 4. 텔레그램 전송·사진 실패 텍스트 폴백·기존 파이프라인 공존 테스트 ─
function makeTelegramHarness(t, { fetchImpl, savedConfig } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  t.mock.timers.setTime(2_000_000);
  const button = {
    hidden: true,
    listeners: {},
    addEventListener(event, cb) { this.listeners[event] = cb; },
    click() { this.listeners.click?.(); },
  };
  const popup = { enabled: true, telegram: true, sound: 'siren', volume: 100 };
  const captureManager = { isStreaming: true, videoEl: {}, mediaStream: null };
  const calls = [];
  let sounds = 0;
  let playing = false;
  const cfg = savedConfig ?? { enabled: true, botToken: '123:fake_token', chatId: '12345', threadId: '' };
  const windowObj = {
    document: { getElementById: (id) => (id === 'popup-ack' ? button : null) },
    audioNotifier: { presentAlert() {}, notify() {} },
    violetta: {},
    lieDetectorVariants: {
      formatVariantCaption: variants.formatVariantCaption,
      stop() {},
    },
  };
  const context = vm.createContext({
    window: windowObj,
    localStorage: { getItem: () => JSON.stringify(cfg), setItem() {}, removeItem() {} },
    fetch: async (url, options = {}) => {
      const endpoint = new URL(url);
      if (endpoint.pathname === '/copy') return okJson({ ok: true });
      let method = endpoint.pathname.split('/').at(-1);
      const body = options.body;
      if (endpoint.pathname === '/telegram') {
        if (typeof body === 'string') method = JSON.parse(body).method;
        else if (body?.get) method = body.get('method') || 'sendPhoto';
      }
      calls.push({ url: String(url), method, body });
      if (fetchImpl) return fetchImpl({ url: String(url), method, body, calls });
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      if (method === 'sendPhoto') return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 10 + calls.length } });
      if (method === 'sendMessage') return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 50 + calls.length } });
      return okJson({ ok: true, result: true });
    },
    URL, URLSearchParams, FormData, AbortSignal, Blob, TextEncoder, Uint8Array, Buffer, atob,
    crypto, Intl, Date, Map, Set, Promise, console,
    setInterval, clearInterval, setTimeout, clearTimeout,
    config: { items: { popup } },
    captureManager,
    LABELS: { popup: '거탐', rune: '룬', buff: '버프', exp: '경험치' },
    popupRecording: { record: () => ({}) },
    play() { sounds++; playing = true; return () => { playing = false; }; },
    setStatus() {},
  });
  vm.runInContext(notifierSrc, context);
  windowObj.telegramNotifier.capturePhoto = async () => new Blob(['frame'], { type: 'image/jpeg' });
  vm.runInContext(slice(mainSrc, 'function notify(', 'function emit('), context);
  vm.runInContext(slice(mainSrc, 'if (window.violetta) window.violetta.send', 'const originalStop ='), context);
  windowObj.lieDetectorVariants.send = (ev, photo) => context.enqueueVariantAlert(ev, photo);
  const methodCalls = (name) => calls.filter((c) => c.method === name);
  return {
    window: windowObj,
    context,
    button,
    popup,
    captureManager,
    calls,
    methodCalls,
    notifier: windowObj.telegramNotifier,
    stop: () => { context.stopPopupAlarm(); context.clearViolettaQueue(); context.clearVariantQueue(); },
    get sounds() { return sounds; },
    get playing() { return playing; },
  };
}

test('유형 알림은 크롭 PNG data URL을 sendPhoto로 전송하고 확인 버튼·1초 알람과 정상 연동한다', async (t) => {
  const h = makeTelegramHarness(t);
  const event = {
    variant: 'textInput',
    label: '문장 입력 거탐',
    alertText: '📝 거짓말탐지기: 문장 입력 — 제시 문구를 확인하세요',
    eventId: 'ldv_text_001',
    detectedAt: Date.now(),
  };
  const dataUrl = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64');

  h.window.lieDetectorVariants.send(event, { dataUrl, mimeType: 'image/png' });
  await flush();

  const photos = h.methodCalls('sendPhoto');
  assert.equal(photos.length, 1);
  assert.match(photos[0].body.get('caption'), /📝 거짓말탐지기: 문장 입력 — 제시 문구를 확인하세요/);
  assert.ok(photos[0].body.get('photo').size > 0);
  const markup = JSON.parse(photos[0].body.get('reply_markup'));
  assert.equal(markup.inline_keyboard[0][0].text, '✅ 확인 (알람 끄기)');
  assert.equal(h.button.hidden, false);
  assert.equal(h.sounds, 1);

  // PC 확인 버튼 클릭 시 1초 반복 알람 즉시 정지
  h.button.click();
  assert.equal(h.playing, false);
  assert.equal(h.button.hidden, true);
});

test('사진 크롭 실패(null) 시 최소한 텍스트 알림으로 자동 폴백한다', async (t) => {
  const h1 = makeTelegramHarness(t);
  h1.window.lieDetectorVariants.send({
    variant: 'voiceDetector',
    label: '음성 거탐',
    alertText: '🔊 거짓말탐지기: 음성 거탐 — 재생 후 숫자 4개를 직접 입력',
    eventId: 'ldv_voic_001',
    detectedAt: Date.now(),
  }, null);
  await flush();
  assert.equal(h1.methodCalls('sendPhoto').length, 0);
  assert.equal(h1.methodCalls('sendMessage').length, 1);
  assert.match(h1.methodCalls('sendMessage')[0].body.get('text'), /🔊 거짓말탐지기: 음성 거탐/);
  h1.stop();
});

test('sendPhoto API 실패(HTTP 400) 시 텍스트 알림으로 자동 폴백한다', async (t) => {
  const h2 = makeTelegramHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'sendPhoto') return errJson(400, { ok: false, error_code: 400, description: 'Bad Request: wrong file' });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 99 } });
    },
  });
  h2.window.lieDetectorVariants.send({
    variant: 'generativeAi',
    label: '생성형 AI 거탐',
    alertText: '🤖 거짓말탐지기: 생성형 AI 퀴즈 — 문제 사진을 확인하세요',
    eventId: 'ldv_gen_001',
    detectedAt: Date.now(),
  }, { dataUrl: 'data:image/jpeg;base64,' + Buffer.from('bad').toString('base64') });
  await flush();
  assert.equal(h2.methodCalls('sendPhoto').length, 1);
  assert.equal(h2.methodCalls('sendMessage').length, 1);
  assert.match(h2.methodCalls('sendMessage')[0].body.get('text'), /🤖 거짓말탐지기: 생성형 AI 퀴즈/);
  h2.stop();
});

test('기존 1초 거탐 반복 알람·비올레타 우선순위·HTTP 429 백오프와 충돌하지 않는다', async (t) => {
  let variantPhotoAttempts = 0;
  const order = [];
  const h = makeTelegramHarness(t, {
    fetchImpl: ({ method, body }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      if (method === 'sendPhoto') {
        const cap = body.get('caption') || '';
        if (cap.includes('클릭 거탐')) {
          variantPhotoAttempts++;
          order.push('variant-photo-' + variantPhotoAttempts);
          if (variantPhotoAttempts === 1) {
            return errJson(429, { ok: false, error_code: 429, parameters: { retry_after: 3 } });
          }
        } else {
          order.push('legacy-photo');
        }
        return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 30 } });
      }
      if (method === 'sendMessage') {
        const text = body.get('text') || '';
        order.push(text.includes('비올레타') ? 'violetta-msg' : 'repeat-ping');
        return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 40 } });
      }
      return okJson({ ok: true, result: true });
    },
  });

  // 기존 거탐 알람 먼저 시작
  h.context.notify('popup', '발동 안내형 감지', h.popup);
  await flush();
  assert.deepEqual(order, ['legacy-photo']);

  // 400ms 뒤 클릭 거탐 유형 알림 -> 1차 429 발생 -> 텍스트 폴백 스팸 없이 3초 백오프!
  t.mock.timers.tick(400);
  h.window.lieDetectorVariants.send({
    variant: 'clickDetector',
    label: '클릭 거탐',
    alertText: '🖱️ 거짓말탐지기: 클릭 거탐 — 지금 떠 있는 창을 클릭!',
    eventId: 'ldv_click_429',
    detectedAt: Date.now(),
  }, { dataUrl: 'data:image/png;base64,' + Buffer.from('img').toString('base64') });
  await flush();
  assert.equal(variantPhotoAttempts, 1);
  assert.equal(order.includes('repeat-ping'), false);

  // 백오프 중 비올레타 우선 알림은 막히지 않고 즉시 발송됨
  t.mock.timers.tick(600);
  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 4번');
  await flush();
  assert.ok(order.includes('violetta-msg'));

  // 백오프 3초 경과 후 클릭 거탐 사진 정상 재전송
  t.mock.timers.tick(2500);
  await flush();
  assert.equal(variantPhotoAttempts, 2);

  h.stop();
});

// ── 5. 자동 입력 금지·기존 비올레타 UI 무충돌·설정 영속성 검증 ──────
test('새 모듈에는 자동 입력 코드가 없으며 UI 체크박스가 비올레타 자동클릭과 충돌하지 않는다', () => {
  // 자동 입력 금지 검증
  assert.doesNotMatch(variantSrc, /SendInput|mouse_event|keybd_event|violettaAutoClick|\/violetta\/event|win32-input|clickDirect|dispatchEvent\s*\(\s*new\s+(?:Mouse|Keyboard)Event/);
  // index.html에 비올레타 자동클릭(기본 OFF) 유지 + 새 6개 유형 체크박스 존재
  assert.ok(htmlSrc.includes('id="toggle-violetta-autoclick"'));
  assert.doesNotMatch(htmlSrc, /id="toggle-violetta-autoclick"[^>]*checked/);
  for (const id of variants.VARIANT_ORDER) {
    assert.ok(htmlSrc.includes(`id="toggle-variant-${id}"`), `UI 체크박스 누락: ${id}`);
  }
  assert.ok(htmlSrc.includes('js/lieDetectorVariants.js'));

  // 설정 저장/복원
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  assert.equal(variants.saveSettings({ ...variants.defaultSettings(), transparentShape: false }, mockStorage), true);
  const loaded = variants.loadSettings(mockStorage);
  assert.equal(loaded.transparentShape, false);
  assert.equal(loaded.textInput, true);
  assert.equal(loaded.voiceDetector, true);
});

test('중계 모드(relayUrl)에서 getChat 개인 대화 확인 후 sendPhoto를 보내고 두 번째 이벤트는 캐시를 재사용한다', async (t) => {
  const h = makeTelegramHarness(t, {
    savedConfig: { enabled: true, relayUrl: 'https://maple-test.workers.dev/telegram', relayKey: 'B'.repeat(43) },
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { type: 'private' } });
      return okJson({ ok: true, result: { message_id: 101 } });
    },
  });
  const dataUrl = 'data:image/png;base64,' + Buffer.from('relay-png').toString('base64');
  h.window.lieDetectorVariants.send({
    variant: 'correctSentence',
    label: '올바른 문장 찾기',
    alertText: '📚 거짓말탐지기: 올바른 문장 찾기 — 보기 5개 중 직접 선택',
    eventId: 'ldv_rel_1',
    detectedAt: Date.now(),
  }, { dataUrl, mimeType: 'image/png' });
  await flush();
  assert.equal(h.methodCalls('getChat').length, 1);
  assert.equal(h.methodCalls('sendPhoto').length, 1);
  assert.equal(h.methodCalls('getUpdates').length, 0);

  // 두 번째 이벤트는 getChat 캐시 재사용
  h.window.lieDetectorVariants.send({
    variant: 'transparentShape',
    label: '투명 도형 찾기',
    alertText: '🔷 거짓말탐지기: 투명 도형 찾기 — 도형을 마우스로 따라가세요',
    eventId: 'ldv_rel_2',
    detectedAt: Date.now() + 500,
  }, { dataUrl, mimeType: 'image/png' });
  await flush();
  assert.equal(h.methodCalls('getChat').length, 1);
  assert.equal(h.methodCalls('sendPhoto').length, 2);
  h.stop();
});

test('유형 알림 사진의 텔레그램 확인 버튼(pack:) 클릭 시 PC·반복 알람이 즉시 정지한다', async (t) => {
  let pendingUpdates = [];
  const h = makeTelegramHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const out = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result: out });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 77 } });
    },
  });
  const dataUrl = 'data:image/png;base64,' + Buffer.from('ack-png').toString('base64');
  h.window.lieDetectorVariants.send({
    variant: 'generativeAi',
    label: '생성형 AI 거탐',
    alertText: '🤖 거짓말탐지기: 생성형 AI 퀴즈 — 문제 사진을 확인하세요',
    eventId: 'ldv_ack_1',
    detectedAt: Date.now(),
  }, { dataUrl, mimeType: 'image/png' });
  await flush();

  const photo = h.methodCalls('sendPhoto')[0];
  const ackData = JSON.parse(photo.body.get('reply_markup')).inline_keyboard[0][0].callback_data;
  assert.match(ackData, /^pack:[a-zA-Z0-9_-]+$/);
  assert.equal(h.playing, true);

  pendingUpdates = [{
    update_id: 901,
    callback_query: {
      id: 'cq-variant-ack',
      from: { id: 12345 },
      data: ackData,
      message: { message_id: 77, chat: { id: 12345 }, reply_markup: { inline_keyboard: [[{ text: '✅ 확인 (알람 끄기)', callback_data: ackData }]] } },
    },
  }];
  t.mock.timers.tick(1000);
  await flush(16);

  assert.equal(h.playing, false);
  assert.equal(h.button.hidden, true);
  assert.equal(h.notifier.polling, false);
  assert.equal(h.methodCalls('answerCallbackQuery').length, 1);
});

test('브라우저 런타임 scan()은 첫 프레임에 배너 갱신·크롭 사진 전달 후 중복을 막고 stop()으로 초기화한다', () => {
  const statusBanner = { hidden: true, textContent: '' };
  const summaryEl = { textContent: '' };
  const lastEl = { textContent: '' };
  const toggles = {};
  for (const id of variants.VARIANT_ORDER) {
    toggles['toggle-variant-' + id] = { checked: true, addEventListener() {} };
  }
  const fakePngBase64 = Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString('base64');
  const windowObj = {};
  const documentObj = {
    readyState: 'complete',
    getElementById: (id) => {
      if (id === 'lie-detector-variant-status') return statusBanner;
      if (id === 'lie-detector-variants-summary') return summaryEl;
      if (id === 'lie-detector-variants-last') return lastEl;
      return toggles[id] || null;
    },
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {}, putImageData() {}, imageSmoothingQuality: 'high' }),
      toDataURL: (mime) => `data:${mime};base64,${fakePngBase64}`,
    }),
  };
  vm.runInNewContext(variantSrc, {
    window: windowObj,
    document: documentObj,
    localStorage: { getItem: () => null, setItem() {} },
    Blob, Buffer, atob, Intl, Date, Map, Set, Math, Uint8Array, Uint32Array, Float32Array, Uint8ClampedArray,
  });

  const sent = [];
  windowObj.lieDetectorVariants.send = (ev, photo) => sent.push({ ev, photo });
  const scene = makeTextInputScene().frame;
  const video = { videoWidth: 1280, videoHeight: 720 };

  windowObj.lieDetectorVariants.scan(scene, video);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].ev.variant, 'textInput');
  assert.match(sent[0].photo.dataUrl, /^data:image\/png;base64,/);
  assert.equal(statusBanner.hidden, false);
  assert.match(statusBanner.textContent, /문장 입력/);

  // 동일 팝업 후속 프레임 -> 중복 발송 없음
  windowObj.lieDetectorVariants.scan(scene, video);
  assert.equal(sent.length, 1);

  // stop() 후 초기화되어 다시 뜨면 새 이벤트 발송
  windowObj.lieDetectorVariants.stop();
  assert.equal(statusBanner.hidden, true);
  windowObj.lieDetectorVariants.scan(scene, video);
  assert.equal(sent.length, 2);
});
