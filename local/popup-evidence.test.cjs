// 확정에 쓰인 화면이 보관 이력과 텔레그램 근거에서 빠지지 않는지 재생한다. 외부로 보내지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
require('./popup-trail.cjs');

const STEP = 150;
const structure = (extra) => ({ meanLineGap:4, meanLowerSpan:26, lowerBandUniformity:1.5556,
  topToLowerCountRatio:0.3556, topSpan:9, horizontalWarmRatio:0.4321, bandCounts:[8,30,34,36,30], ...extra });
const floating = (x, extra = {}) => ({ found:true, verified:true, type:'거짓말 탐지기 팝업',
  detectedType:'발동 안내형 거짓말 탐지기', structuralEvidence:'floating-activation-text',
  confidence:0.9123, evidenceBox:{x, y:30, width:38, height:36}, structure:structure(extra) });
const shape = { found:true, verified:true, type:'거짓말 탐지기 팝업', detectedType:'도형 선택형 거짓말 탐지기',
  templateEvidence:'shape-panel-layout', score:10, normalizedScore:0.625, confidence:0.375,
  x:100, y:40, width:57, height:57, evidenceBox:{x:100, y:40, width:64, height:56} };

// frames[i]는 i×150ms의 판정 결과이며 null은 미확인 화면이다.
function play(frames) {
  const analyzer = new imageAnalyzer.constructor();
  const original = Date.now, alerts = [];
  global.audioNotifier = { notify(message, category, options) { alerts.push({message, at:Date.now() - 100000, evidence:options?.evidence}); } };
  analyzer.findPopupTemplateMatch = () => ({});
  try {
    frames.forEach((match, i) => {
      Date.now = () => 100000 + i * STEP;
      analyzer.verifyPopupTemplateMatch = () => match || {found:false, verified:false, type:''};
      analyzer.processPopupStructureFrame({width:240, height:135, data:new Uint8ClampedArray(240*135*4)});
    });
  } finally { Date.now = original; }
  return {alerts, state:analyzer.popupState};
}
async function caption(evidence, text = '감지') {
  const window = {};
  const context = vm.createContext({window, localStorage:{getItem:()=>null}, crypto, TextEncoder, URL, AbortSignal, FormData, console});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/telegramNotifier.js'),'utf8') + '\nwindow.attach = attachPopupReview;', context);
  const form = new FormData(); form.set('caption', text);
  await window.attach(form, {botToken:'1:test', chatId:'2'}, evidence);
  const full = form.get('caption');
  const meta = /\n감지 근거 ([.\d-]{0,16})\n(\[.*\])$/.exec(full);
  assert.ok(meta && full.length <= 1024);
  const rows = JSON.parse(meta[2]);
  assert.ok(rows.length <= 8 && rows.every(r => r.every(v => v === null || Number.isFinite(v))));
  return rows;
}
const gap = n => Array(n).fill(null);

test('확정 화면 사이에 미확인 화면이 많아도 근거 세 장이 모두 남는다', async () => {
  const {alerts, state} = play([floating(40), null, floating(43), ...gap(12), floating(46)]);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].at, 15 * STEP);
  const {evidence} = alerts[0];
  assert.equal(evidence.recentEvidenceCount, 3);
  assert.deepEqual(evidence.triggerTrail.filter(f => f.verified).map(f => f.offsetFromAlertMs), [-2250, -1950, 0]);
  assert.equal(state.preAlertHistory.length, 8);
  assert.equal(evidence.preAlertFrames.length, 8);
  assert.deepEqual((await caption(evidence)).map(r => r[0]), [-2250, -1950, 0]);
});

test('길이 제한에서는 확정에 쓰이지 않은 확인 화면부터 뺀다', async () => {
  // 다른 형태의 확인 화면 다섯 장 뒤에 확정 화면 세 장이 이어진다.
  const other = Array.from({length:5}, (_, i) => floating(100 + i * 2, {bandCounts:i % 2 ? [40,8,40,8,40] : [8,40,8,40,8]}));
  const {alerts} = play([...other, floating(40), floating(43), floating(46)]);
  assert.equal(alerts.length, 1);
  const rows = await caption(alerts[0].evidence, '가'.repeat(230));
  assert.deepEqual(rows.slice(-3).map(r => r[0]), [-300, -150, 0]);
});

test('확정 화면 뒤에 확정에 쓰이지 않은 화면이 끼어도 확정 화면을 먼저 지킨다', async () => {
  const {alerts} = play([floating(40), floating(43), floating(46)]);
  const base = alerts[0].evidence, [a, b, c] = base.triggerTrail;
  const extra = [-140, -130, -120, -110, -100, -90].map(offsetFromAlertMs => ({...b, offsetFromAlertMs, confirming:false}));
  const rows = await caption({...base, triggerTrail:[a, b, ...extra, c]}, '가'.repeat(230));
  const offsets = rows.map(r => r[0]);
  for (const t of [-300, -150, 0]) assert.ok(offsets.includes(t), '빠진 화면 ' + t);
});

test('확정 표시가 없는 이전 형식은 가장 오래된 화면부터 뺀다', async () => {
  const {alerts} = play([floating(40), floating(43), floating(46)]);
  const base = alerts[0].evidence, {confirming, ...frame} = base.triggerTrail[2];
  const rows = await caption({...base, triggerTrail:Array.from({length:10}, (_, i) => ({...frame, offsetFromAlertMs:i - 9}))});
  assert.deepEqual(rows.map(r => r[0]), Array.from({length:rows.length}, (_, i) => i + 1 - rows.length));
});

test('두 장 빠른 확정과 연속 두 장 유형도 사용한 화면이 모두 남는다', async () => {
  const strong = {lowerBandUniformity:1.2, topToLowerCountRatio:0.3};
  const pair = play([floating(40, strong), ...gap(10), floating(44, strong)]).alerts;
  assert.equal(pair.length, 1);
  assert.deepEqual((await caption(pair[0].evidence)).map(r => r[0]), [-11 * STEP, 0]);
  const panel = play([...gap(12), shape, shape]).alerts;
  assert.equal(panel.length, 1);
  assert.equal(panel[0].evidence.triggerTrail.length, 8);
  assert.deepEqual((await caption(panel[0].evidence)).map(r => r[0]), [-STEP, 0]);
});

test('보관한 확정 근거에는 화면 픽셀이 없다', () => {
  const {state} = play([floating(40), ...gap(9), floating(43)]);
  assert.equal(state.recentPopupEvidence.length, 2);
  assert.ok(state.recentPopupEvidence.every(entry => entry.trace.data === null));
});
