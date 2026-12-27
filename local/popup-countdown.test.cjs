// 거탐 안내창의 "N초 후" 숫자 읽기와 남은 시간 문구. 숫자 자료는 모양을 만들 때 쓰지 않은 실제 영상에서 숫자 자리만 점으로 옮긴 것이다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const {readSeconds, caption, PANELS, PopupCountdown} = require('../js/popupCountdown.js');
const digits = JSON.parse(read('local/countdown-digits.json'));

function image(kind, hex) {
  const [width, height] = PANELS[kind].size, data = new Uint8ClampedArray(width * height * 4);
  const [ink, paper] = kind.startsWith('mushroom') ? [[250, 190, 20], [10, 50, 85]] : [[110, 112, 114], [234, 234, 234]];
  for (let i = 0; i < width * height; i++) {
    const on = parseInt(hex[i >> 2], 16) >> (3 - i % 4) & 1;
    data.set([...(on ? ink : paper), 255], i * 4);
  }
  return {width, height, data};
}
function screen(kind, hex) {
  const calls = [];
  const document = {createElement: () => ({getContext: () => ({
    drawImage: (...a) => calls.push(a), getImageData: () => image(kind, hex),
  })})};
  return {document, calls};
}
const video = {videoWidth: 1920, videoHeight: 1080, readyState: 4};
const evidence = kind => ({templateEvidence: kind, analysisBox: {x: 192, y: 75, width: 43, height: 40}, analysisSize: {width: 240, height: 135}});

test('버섯 안내창 0~14초와 도형 선택창 0~9초를 모두 맞게 읽는다', () => {
  for (const [kind, max] of [['mushroom-color-layout', 14], ['shape-panel-layout', 9]]) {
    assert.equal(Object.keys(digits[kind]).length, max + 1);
    for (const [seconds, hex] of Object.entries(digits[kind])) assert.equal(readSeconds(image(kind, hex), kind), Number(seconds));
  }
});

test('숫자가 없거나 범위를 넘거나 다른 유형이면 추측하지 않는다', () => {
  const kind = 'mushroom-color-layout';
  assert.equal(readSeconds(image(kind, '0'.repeat(2000)), kind), null);
  assert.equal(readSeconds(image(kind, 'f'.repeat(2000)), kind), null);
  assert.equal(readSeconds(image(kind, digits[kind][3]), 'activation-banner'), null);
  // 배경이 지저분한 자리
  let seed = 7; const noise = () => (seed = seed * 48271 % 2147483647) % 16;
  for (let n = 0; n < 200; n++) assert.equal(readSeconds(image(kind, Array.from({length: 1300}, () => noise().toString(16)).join('')), kind), null);
});

test('감지한 순간의 숫자로 마감 시각을 정하고 화면의 초가 줄어든다', t => {
  const kind = 'mushroom-color-layout', {document, calls} = screen(kind, digits[kind][14]);
  global.document = document; t.after(() => delete global.document);
  const now = Date.UTC(2026, 11, 27, 0, 12, 18), timer = new PopupCountdown();
  const info = timer.begin(video, evidence(kind), now);
  assert.deepEqual(info, {at: now, seconds: 14, deadline: now + 14000});
  assert.deepEqual(calls[0].slice(1, 5).map(Math.round), [1502, 610, 83, 61]);
  assert.equal(caption(info), '⏱ 감지 09:12:18 · 미니게임 시작까지 약 14초 남음(마감 09:12:32)');
  assert.equal(timer.text(now), '미니게임 시작까지 약 14초');
  assert.equal(timer.text(now + 9500), '미니게임 시작까지 약 5초');
  assert.equal(timer.text(now + 14000), '미니게임 시작됨 · 감지한 지 14초 지남');
  assert.equal(timer.text(now + 60001), '');
  timer.stop();
  assert.equal(timer.text(now), '');
});

test('숫자를 못 읽는 유형과 읽기 오류는 지난 시간만 보여 주고 알림을 막지 않는다', () => {
  const now = Date.UTC(2026, 11, 26, 15, 0, 0), timer = new PopupCountdown();
  for (const [v, e] of [[video, evidence('activation-banner')], [null, undefined], [video, evidence('shape-panel-layout')]]) {
    const info = timer.begin(v, e, now); // document가 없어 읽기 자체가 실패하는 경우도 포함한다.
    assert.equal(info.deadline, null);
    assert.equal(timer.text(now + 7900), '감지한 지 7초 지남');
    timer.stop();
    assert.equal(caption(info), '⏱ 감지 00:00:00 · 남은 시간 모름(이 시각부터 세어 보세요)');
  }
  timer.stop();
});

test('텔레그램 사진 설명 앞쪽에 남은 시간이 들어가고 분류 자료와 다른 알림은 그대로다', async () => {
  const sent = [];
  const window = {}, box = {window, document: {}, Intl, URL, URLSearchParams, FormData, Blob, TextEncoder, crypto, AbortSignal, Uint8Array,
    localStorage: {getItem: () => JSON.stringify({botToken: '123:fixture', chatId: '2468'}), setItem() {}},
    fetch: async (url, options) => {
      if (String(url).includes('/getChat')) return Response.json({ok: true, result: {id: 2468, type: 'private'}});
      if (String(url).includes('/sendPhoto')) sent.push(Object.fromEntries(options.body));
      return Response.json({ok: true, result: {chat: {id: 2468}, message_id: 1}});
    }};
  vm.createContext(box);
  vm.runInContext(read('js/popupCountdown.js') + '\nglobalThis.popupCountdown = window.popupCountdown;\n' + read('js/telegramNotifier.js'), box);
  const at = Date.UTC(2026, 11, 27, 0, 12, 18), snapshot = Promise.resolve(new Blob(['x'], {type: 'image/jpeg'}));
  const text = '🚨 [메이플] 버섯 안내창형 거짓말 탐지기가 감지되었습니다. 화면을 확인하세요!';
  const send = (message, category, countdown) => window.telegramNotifier.sendDetectionPhoto(message, category, {sampledAt: at, snapshot, countdown, reviewId: 'a'.repeat(24), detectorVersion: '2026-12-26.1'});
  await send(text, 'popup', {at, seconds: 14, deadline: at + 14000});
  await send(text + '2', 'popup', {at, seconds: null, deadline: null});
  await send('미니맵에서 룬이 감지됐어요.', 'rune');
  const [known, unknown, rune] = sent.map(x => x.caption.split('\n'));
  assert.equal(known[2], '⏱ 감지 09:12:18 · 미니게임 시작까지 약 14초 남음(마감 09:12:32)');
  assert.match(known.join('\n'), /발생 시각 [^\n]+\(한국 시간\)\n사건 a{24}\n감지 근거 2026-12-26\.1\n\[/, '설명이 잘리지 않는다');
  assert.match(unknown[2], /남은 시간 모름/);
  // 대화를 확인하는 사이에 읽은 숫자도 설명에 들어간다.
  const late = {at, seconds: null, deadline: null};
  const sending = send(text + '3', 'popup', late);
  Object.assign(late, {seconds: 9, deadline: at + 9300});
  await sending;
  assert.match(sent.at(-1).caption, /약 9초 남음\(마감 09:12:27\)/);
  assert.equal(rune.some(line => line.includes('⏱')), false);
  assert.equal(JSON.parse(sent[0].reply_markup).inline_keyboard[0].length, 3);
});
