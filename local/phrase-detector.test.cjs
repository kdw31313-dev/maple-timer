// 안내 문구 판독 시험. 글자는 글꼴로 그린 판이고 바탕은 계산으로 만든다. 실제 게임 화면은 쓰지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
require('./popup-trail.cjs');

const MASKS = require('./phrase-masks.json').map(({name, mask}) => ({
  name, alpha: zlib.inflateSync(Buffer.from(mask, 'base64'))
}));
const phrases = MASKS.filter(m => m.name.startsWith('안내'));
const others = MASKS.filter(m => m.name.startsWith('다른'));
const TYPE = '발동 안내형 거짓말 탐지기';

// 물결 무늬 바탕 위에 반투명 원과 글자를 올린다. mask가 없으면 바탕뿐이다.
function frame({mask, x = 90, y = 190, color = [250,205,20], bubble = [90,70,130], seed = 0, width = 480}) {
  const height = 270, data = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    const p = (py * width + px) * 4;
    const wave = Math.sin((px + seed * 3) / 17) * 22 + Math.cos((py - seed) / 23) * 18;
    const ring = Math.max(0, Math.min(.8, (52 - Math.hypot(px - x, py - y)) / 5));
    const mx = px - x + 64, my = py - y + 64;
    const a = mask && mx >= 0 && mx < 128 && my >= 0 && my < 128 ? mask.alpha[my * 128 + mx] / 255 : 0;
    [60, 82, 112].forEach((base, c) => {
      const back = (base + wave) * (1 - ring) + bubble[c] * ring;
      data[p + c] = back * (1 - a) + color[c] * a;
    });
    data[p + 3] = 255;
  }
  const small = new Uint8ClampedArray(width * height);
  for (let py = 0; py < height / 2; py++) for (let px = 0; px < width / 2; px++) for (let c = 0; c < 4; c++) {
    const at = (py * 2 * width + px * 2) * 4 + c;
    small[(py * width / 2 + px) * 4 + c] = (data[at] + data[at + 4] + data[at + width * 4] + data[at + width * 4 + 4]) / 4;
  }
  return {width: width / 2, height: height / 2, data: small, textImage: {width, height, data}};
}
function play(frames, prepare) {
  const analyzer = new imageAnalyzer.constructor(), original = Date.now, alerts = [];
  global.audioNotifier = {notify(message, category, options) {
    if (!options?.repeat) alerts.push({message, at: Date.now() - 100000, evidence: options?.evidence});
  }};
  try {
    Date.now = () => 100000;
    prepare?.(analyzer);
    frames.forEach((image, i) => { Date.now = () => 100000 + i * 300; if (image) analyzer.processPopupStructureFrame(image); });
  } finally { Date.now = original; }
  return alerts;
}

const COLORS = {노랑:[250,205,20], 흰색:[245,245,245], 연두:[120,235,60], 하늘:[90,215,250], 분홍:[255,120,200]};
for (const [k, [name, color]] of Object.entries(COLORS).entries()) {
  test(`${name} 글자 안내가 떠다녀도 1.5초 안에 한 번 알린다`, () => {
    // 색마다 문구 세 개씩 돌아가며 써서 다섯 문구를 모두 거친다.
    for (const mask of [0, 1, 3].map(n => phrases[(k + n) % phrases.length])) {
      const frames = Array.from({length: 7}, (_, i) => frame({mask, color, x: 90 + i * 4, y: 190 - i * 2, seed: i}));
      const alerts = play([frame({}), frame({seed: 1}), ...frames]);
      assert.equal(alerts.length, 1, `${mask.name} ${name}`);
      assert.ok(alerts[0].message.includes(TYPE));
      assert.ok(alerts[0].at - 600 <= 1500, `${mask.name} ${name} ${alerts[0].at - 600}ms`);
      assert.equal(alerts[0].evidence.structuralEvidence, 'activation-banner');
      assert.equal(alerts[0].evidence.recentEvidenceCount, 2);
    }
  });
}

test('창 비율이 4:3이어도 읽는다', () => {
  const frames = Array.from({length: 8}, (_, i) => frame({mask: phrases[0], width: 360, x: 200 + i, seed: i}));
  assert.equal(play(frames).length, 1);
});

// 이 크기에서는 낱글자보다 '숫자 + 네 줄 안내' 모양을 본다. 숫자가 잘릴 수 있어 같은 네 줄 모양은
// 글이 달라도 알릴 수 있다(놓침보다 낫다). 줄 수·정렬이 다른 글은 알리지 않아야 한다.
test('한 장에만 스친 안내, 빈 바탕, 채팅·목록·보스 문구는 알리지 않는다', () => {
  assert.equal(play([frame({}), frame({mask: phrases[0]}), ...Array.from({length: 12}, (_, i) => frame({seed: i}))]).length, 0);
  assert.equal(play(Array.from({length: 12}, (_, i) => frame({seed: i}))).length, 0);
  for (const mask of others) {
    assert.equal(play(Array.from({length: 12}, (_, i) => frame({mask, x: 90 + i * 4, seed: i}))).length, 0, mask.name);
  }
});

test('오탐으로 시작된 사건이 남아 있어도 뒤에 뜬 진짜 안내를 알린다', () => {
  const started = analyzer => Object.assign(analyzer.popupState, {
    popupEventActive: true, popupEventStartedAt: 99000, popupEventLastEvidenceAt: 100000,
    lastAlertAt: 99000, repeatAlertCount: 2, isDetected: true
  });
  const frames = Array.from({length: 50}, (_, i) => i < 34 ? frame({seed: i}) : frame({mask: phrases[1], x: 90 + i, seed: i}));
  const alerts = play(frames, started);
  assert.equal(alerts.length, 1);
  assert.ok(alerts[0].at <= 34 * 300 + 1500);
});

// ── 두 배 해상도 확인 ──────────────────────────────────────────────
const ZOOM = require('./phrase-zoom-masks.json').map((item) => ({
  ...item, rgba: zlib.inflateSync(Buffer.from(item.rgba, 'base64'))
}));
const zoomPhrases = ZOOM.filter(m => m.name.startsWith('안내'));
const nameTags = ZOOM.filter(m => m.name.startsWith('이름표'));

// 960x540 화면을 그려 운영 화면처럼 절반·4분의 1 화면과 192x224 조각을 함께 준다.
function bigFrame(items, seed = 0) {
  const width = 960, height = 540, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const wave = Math.sin((x + seed * 6) / 34) * 22 + Math.cos((y - seed * 2) / 46) * 18;
    data[p] = 60 + wave; data[p + 1] = 82 + wave; data[p + 2] = 112 + wave; data[p + 3] = 255;
  }
  for (const {item, x, y, color, bubble} of items) for (let j = 0; j < item.height; j++) for (let i = 0; i < item.width; i++) {
    const px = x - item.width / 2 + i, py = y - item.height / 2 + j;
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    const p = (py * width + px) * 4, q = (j * item.width + i) * 4, a = item.rgba[q + 3] / 252;
    const ring = bubble ? Math.max(0, Math.min(.8, (104 - Math.hypot(px - x, py - y)) / 10)) : 0;
    for (let c = 0; c < 3; c++) {
      const back = data[p + c] * (1 - ring) + (bubble ? bubble[c] : 0) * ring;
      data[p + c] = back * (1 - a) + (color ? color[c] : item.rgba[q + c]) * a;
    }
  }
  const shrink = (image) => {
    const w = image.width / 2, h = image.height / 2, out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
      const at = (y * 2 * image.width + x * 2) * 4 + c, row = image.width * 4;
      out[(y * w + x) * 4 + c] = (image.data[at] + image.data[at + 4] + image.data[at + row] + image.data[at + row + 4]) / 4;
    }
    return {width: w, height: h, data: out};
  };
  const textImage = shrink({width, height, data}), result = shrink(textImage);
  result.textImage = textImage;
  result.zooms = 0;
  result.phraseZoom = (centerX, centerY) => {
    result.zooms++;
    const out = new Uint8ClampedArray(192 * 224 * 4), left = Math.round(centerX * width - 96), top = Math.round(centerY * height - 112);
    for (let y = 0; y < 224; y++) for (let x = 0; x < 192; x++) {
      if (x + left < 0 || y + top < 0 || x + left >= width || y + top >= height) continue;
      const p = ((y + top) * width + x + left) * 4;
      for (let c = 0; c < 4; c++) out[(y * 192 + x) * 4 + c] = data[p + c];
    }
    return {width: 192, height: 224, data: out};
  };
  return result;
}

for (const [name, color] of Object.entries(COLORS)) test(`두 배 해상도 확인을 거쳐도 ${name} 안내를 1.5초 안에 알린다`, () => {
  for (const item of zoomPhrases) {
    const frames = Array.from({length: 6}, (_, i) => bigFrame([{item, color, bubble: [90, 70, 130], x: 300 + i * 8, y: 280 - i * 4}], i));
    const alerts = play(frames);
    assert.equal(alerts.length, 1, item.name);
    assert.ok(alerts[0].at <= 1500, `${item.name} ${alerts[0].at}ms`);
  }
});

test('이름표·칭호가 1차에서 안내처럼 읽혀도 두 배 해상도에서 걸러 알리지 않는다', () => {
  for (const [index, item] of nameTags.entries()) {
    const frames = Array.from({length: 10}, (_, i) => bigFrame([{item, x: index ? 392 : 404, y: index ? 262 : 258}], i));
    if (!index) {
      const seen = frames.map(image => imageAnalyzer.scoreActivationPhrase(image.textImage).probability);
      assert.ok(Math.min(...seen) >= .88, `1차 문턱을 계속 넘는 시험이어야 한다 ${Math.min(...seen)}`);
      // 조각을 주지 않으면 예전처럼 알린다. 막는 것이 두 배 해상도 확인임을 보인다.
      assert.equal(play(frames.map(({phraseZoom, zooms, ...image}) => ({...image, textImage: {...image.textImage}}))).length, 1);
      frames.forEach((image) => { delete image.textImage.phrase; });
    }
    assert.equal(play(frames).length, 0, item.name);
    if (!index) assert.ok(frames.some(image => image.zooms > 0));
  }
});

test('이름표가 안내보다 먼저 읽혀도 다른 자리의 진짜 안내를 놓치지 않는다', () => {
  for (const tag of nameTags.slice(0, 2)) {
    const frames = Array.from({length: 8}, (_, i) => bigFrame([
      {item: tag, x: 660, y: 258}, {item: zoomPhrases[0], color: COLORS.노랑, bubble: [90, 70, 130], x: 240 + i * 6, y: 270}
    ], i));
    const alerts = play(frames);
    assert.equal(alerts.length, 1, tag.name);
    assert.ok(alerts[0].evidence.analysisBox.x < 100, '상자는 진짜 안내 자리여야 한다');
  }
});
