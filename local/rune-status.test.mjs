// 룬 상태 합성, 기존 콜백 위임, 공유 상태 배지 스타일 회귀 테스트.
// 실행: node --test local/rune-status.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { composeRuneStatus } from '../js/monitors/rune-status.js';

const root = new URL('../', import.meta.url);
const idlePrecision = { active: false, text: '정밀 미니맵 감시 중' };
const idleLegacy = { text: '🟢 미니맵 스캔 중 (인식되지 않음)', detected: false };
const legacyHit = { text: '🚨 룬 감지됨! (마름모 형태, 40픽셀)', detected: true };

test('혼합 모드에서 기존 감지는 정밀 평상시 갱신에 덮이지 않는다', () => {
  // 정밀 tick이 500ms마다 '감시 중'을 보내도 기존 감지가 유지되는 동안 감지 문구와 클래스가 함께 유지된다.
  for (let i = 0; i < 5; i++) {
    const state = composeRuneStatus({ mode: 'combined', precision: idlePrecision, legacy: legacyHit });
    assert.deepEqual(state, { text: legacyHit.text, detected: true, live: true });
  }
  assert.deepEqual(composeRuneStatus({ mode: 'combined', precision: idlePrecision, legacy: idleLegacy }),
    { text: '정밀 미니맵 감시 중', detected: false, live: true });
});

test('정밀 발견이 가장 우선이고, 오류 안내는 감지를 가리지 않는다', () => {
  assert.equal(composeRuneStatus({ mode: 'combined', precision: { active: true, text: '룬 발견' }, legacy: idleLegacy }).text, '룬 발견');
  const withError = composeRuneStatus({ mode: 'combined', precision: null, legacy: legacyHit, notice: '감지 오류 · 모델 응답 시간 초과' });
  assert.equal(withError.detected, true);
  assert.deepEqual(composeRuneStatus({ mode: 'combined', precision: idlePrecision, legacy: idleLegacy, notice: '감지 오류 · x' }),
    { text: '감지 오류 · x', detected: false, live: false });
});

test('단일 모드는 다른 경로의 남은 상태를 무시하고, 꺼짐·대기는 감지로 보이지 않는다', () => {
  assert.equal(composeRuneStatus({ mode: 'precision', precision: idlePrecision, legacy: legacyHit }).detected, false);
  assert.equal(composeRuneStatus({ mode: 'legacy', precision: { active: true, text: '룬 발견' }, legacy: idleLegacy }).detected, false);
  assert.equal(composeRuneStatus({ mode: 'legacy', legacy: idleLegacy }).text, idleLegacy.text);
  assert.deepEqual(composeRuneStatus({ enabled: false, precision: { active: true }, legacy: legacyHit }), { text: '감시 꺼짐', detected: false, live: false });
  assert.deepEqual(composeRuneStatus({}), { text: '화면 공유 대기', detected: false, live: false });
});

function loadApp(windowExtras) {
  const listeners = {}, pill = { textContent: '', className: '' }, ids = { 'rune-status-pill': pill };
  const document = { addEventListener: (name, fn) => { listeners[name] = fn; }, getElementById: id => ids[id] || null };
  const window = {
    storageManager: { loadConfig: () => ({ volume: 0.8, ttsVoice: false, visualFlash: false }) },
    audioNotifier: { setVolume() {}, setTTS() {}, setFlash() {} },
    imageAnalyzer: {}, screenCaptureManager: { isStreaming: true }, ...windowExtras,
  };
  vm.runInNewContext(fs.readFileSync(new URL('js/app.js', root), 'utf8'), { window, document, console });
  listeners.DOMContentLoaded();
  return { window, pill };
}

test('기존 룬 콜백은 감시 도구함이 있으면 합성 경로로 위임하고, 없으면 기존처럼 직접 표시한다', () => {
  const calls = [];
  const delegated = loadApp({ mapleRuneStatus: { legacy: (text, detected) => { calls.push([text, detected]); return true; } } });
  delegated.window.imageAnalyzer.onRuneStatusChange('🟢 미니맵 스캔 중 (룬 형태 없음)', false);
  delegated.window.imageAnalyzer.onRuneStatusChange(legacyHit.text, true);
  assert.deepEqual(calls, [[idleLegacy.text, false], [legacyHit.text, true]]);
  assert.equal(delegated.pill.textContent, '', '위임 시 요소를 직접 덮어쓰지 않는다');

  const direct = loadApp({});
  direct.window.imageAnalyzer.onRuneStatusChange(legacyHit.text, true);
  assert.equal(direct.pill.className, 'status-pill detected');
  assert.equal(direct.pill.textContent, legacyHit.text);
});

test('화면 공유 배지의 live 클래스에도 연결됨 스타일이 적용된다', () => {
  const css = fs.readFileSync(new URL('css/style.css', root), 'utf8');
  const capture = fs.readFileSync(new URL('js/screenCapture.js', root), 'utf8');
  assert.match(capture, /'status-badge live'/);
  assert.match(css, /\.status-badge\.live\s*[,{]/);
  assert.match(css, /\.status-badge\.live \.status-dot\s*[,{]/);
});

test('모의 감지 테스트는 실행마다 다른 문구로 보내고 메시지 없는 중복 결과에도 이유를 남긴다', () => {
  const main = fs.readFileSync(new URL('js/monitors/main.js', root), 'utf8');
  const body = main.slice(main.indexOf('async testTelegramAlerts()'), main.indexOf('stop: () =>'));
  assert.match(body, /'\[모의 감지 테스트 ' \+ run \+ '\] '/);
  assert.match(body, /result\?\.skipped \? label \+ ' 알림을 이미 전송 중입니다\.'/);
  assert.doesNotMatch(body, /force/, '자동 알림 꺼짐 설정을 우회하지 않는다');
});
