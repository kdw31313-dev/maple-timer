const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const mainSrc = read('js/monitors/main.js');
const notifierSrc = read('js/telegramNotifier.js');
const slice = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end));
const okJson = body => ({ ok: true, status: 200, json: async () => body });
const errJson = (status, body) => ({ ok: false, status, json: async () => body });
const flush = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve));
};

function makeHarness(t, { fetchImpl, savedConfig, hasAckButton = true } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  t.mock.timers.setTime(1_000_000);
  const button = hasAckButton
    ? { hidden: true, listeners: {}, addEventListener(event, cb) { this.listeners[event] = cb; }, click() { this.listeners.click?.(); } }
    : null;
  const popup = { enabled: true, telegram: true, sound: 'siren', volume: 100 };
  const captureManager = { isStreaming: true, videoEl: {}, mediaStream: null };
  const calls = [];
  let sounds = 0, playing = false;
  const cfg = savedConfig ?? { enabled: true, botToken: '123:fake_token', chatId: '12345', threadId: '' };
  const window = {
    document: { getElementById: id => id === 'popup-ack' ? button : null },
    audioNotifier: { presentAlert() {}, notify() {} },
    violetta: {},
  };
  const context = vm.createContext({
    window,
    localStorage: { getItem: () => JSON.stringify(cfg), setItem() {}, removeItem() {} },
    fetch: async (url, options = {}) => {
      const endpoint = new URL(url);
      if (endpoint.pathname === '/copy') return okJson({ ok: true });
      const method = endpoint.pathname.split('/').at(-1);
      const body = options.body;
      calls.push({ url: String(url), method, body });
      if (fetchImpl) return fetchImpl({ url: String(url), method, body, calls });
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      if (method === 'sendPhoto') return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 10 } });
      if (method === 'sendMessage') return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 20 + calls.length } });
      return okJson({ ok: true, result: true });
    },
    URL, URLSearchParams, FormData, AbortSignal, Blob, TextEncoder, Uint8Array, crypto, Intl, Date, Map, Set, Promise, console,
    setInterval, clearInterval, setTimeout, clearTimeout,
    config: { items: { popup } },
    captureManager,
    LABELS: { popup: '거탐', rune: '룬', buff: '버프', exp: '경험치' },
    popupRecording: { record: () => ({}) },
    play() { sounds++; playing = true; return () => { playing = false; }; },
    setStatus() {},
  });
  vm.runInContext(notifierSrc, context);
  window.telegramNotifier.capturePhoto = async () => new Blob(['frame'], { type: 'image/jpeg' });
  vm.runInContext(slice(mainSrc, 'function notify(', 'function emit('), context);
  vm.runInContext(slice(mainSrc, 'if (window.violetta) window.violetta.send', 'const originalStop ='), context);
  const start = (msg = '거짓말 탐지기가 감지되었습니다.', opts = {}) => context.notify('popup', msg, popup, opts);
  const methodCalls = name => calls.filter(c => c.method === name);
  return {
    window, context, button, popup, captureManager, calls, methodCalls, start,
    stop: () => context.stopPopupAlarm(),
    stopTelegram: () => context.stopPopupTelegramLoop(),
    get sounds() { return sounds; },
    get playing() { return playing; },
    notifier: window.telegramNotifier,
  };
}

test('거탐 감지 시 초기 사진 1회(확인 버튼 포함) + 1초 간격 텔레그램 반복 메시지 + 인라인 확인 버튼', async t => {
  const h = makeHarness(t);
  h.start('비올레타 감지');
  await flush();

  const photos = h.methodCalls('sendPhoto');
  assert.equal(photos.length, 1);
  const photoMarkup = JSON.parse(photos[0].body.get('reply_markup'));
  assert.equal(photoMarkup.inline_keyboard[0].length, 3);
  const photoAckBtn = photoMarkup.inline_keyboard[1][0];
  assert.equal(photoAckBtn.text, '✅ 확인 (알람 끄기)');
  assert.match(photoAckBtn.callback_data, /^pack:[a-zA-Z0-9_-]+$/);
  assert.ok(Buffer.byteLength(photoAckBtn.callback_data, 'utf8') <= 64);

  const eventId = photoAckBtn.callback_data.slice('pack:'.length);
  assert.equal(h.button.hidden, false);
  assert.equal(h.sounds, 1);
  assert.equal(h.methodCalls('sendMessage').length, 0);

  // 미확인 후속 프레임이 와도 초기 사진·반복 루프를 중복 생성하지 않는다.
  h.start('비올레타 후속 프레임');
  await flush();
  assert.equal(h.methodCalls('sendPhoto').length, 1);

  t.mock.timers.tick(1000);
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  t.mock.timers.tick(1000);
  await flush();

  const repeats = h.methodCalls('sendMessage');
  assert.equal(repeats.length, 3);
  assert.equal(h.methodCalls('sendPhoto').length, 1);
  assert.equal(h.sounds, 4);
  for (const r of repeats) {
    assert.match(r.body.get('text'), /거탐 감지.*확인 버튼을 눌러 알람을 끄세요/);
    const markup = JSON.parse(r.body.get('reply_markup'));
    const btn = markup.inline_keyboard[0][0];
    assert.equal(btn.text, '✅ 확인 (알람 끄기)');
    assert.equal(btn.callback_data, 'pack:' + eventId);
    assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
  }
  assert.equal(h.notifier.fastPolling, true);
  assert.equal(h.notifier.polling, true);

  h.stop();
});

test('텔레그램 callback_query 확인 클릭 시 answerCallbackQuery, 메시지 확인 표시, 반복·PC 알람 동시 정지', async t => {
  let pendingUpdates = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const result = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 55 } });
    },
  });
  h.start('원형 클릭형 감지');
  await flush();
  const ackData = JSON.parse(h.methodCalls('sendPhoto')[0].body.get('reply_markup')).inline_keyboard[1][0].callback_data;

  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.methodCalls('sendMessage').length, 1);

  pendingUpdates = [{
    update_id: 101,
    callback_query: {
      id: 'cq-1',
      from: { id: 12345 },
      data: ackData,
      message: {
        message_id: 55,
        chat: { id: 12345 },
        text: '🚨 거탐 감지! 확인 버튼을 눌러 알람을 끄세요 (1초 경과)',
        reply_markup: { inline_keyboard: [[{ text: '✅ 확인 (알람 끄기)', callback_data: ackData }]] },
      },
    },
  }];

  t.mock.timers.tick(1000);
  await flush(16);

  assert.equal(h.playing, false);
  assert.equal(h.button.hidden, true);
  assert.equal(h.notifier.fastPolling, false);
  assert.equal(h.notifier.polling, false);

  const answers = h.methodCalls('answerCallbackQuery');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].body.get('callback_query_id'), 'cq-1');
  assert.match(answers[0].body.get('text'), /확인 완료/);

  const edits = h.methodCalls('editMessageText');
  assert.equal(edits.length, 1);
  assert.equal(edits[0].body.get('message_id'), '55');
  assert.match(edits[0].body.get('text'), /확인 완료/);
  assert.deepEqual(JSON.parse(edits[0].body.get('reply_markup')), { inline_keyboard: [] });

  const msgCount = h.methodCalls('sendMessage').length;
  const soundCount = h.sounds;
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(h.methodCalls('sendMessage').length, msgCount);
  assert.equal(h.sounds, soundCount);
});

test('초기 사진의 확인 버튼 클릭 시 기존 실제 거탐·오탐·애매함 버튼은 유지한다', async t => {
  let pendingUpdates = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const result = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 10 } });
    },
  });
  h.start('도형 선택형 감지');
  await flush();
  const photoKeyboard = JSON.parse(h.methodCalls('sendPhoto')[0].body.get('reply_markup')).inline_keyboard;
  const ackData = photoKeyboard[1][0].callback_data;

  pendingUpdates = [{
    update_id: 201,
    callback_query: {
      id: 'cq-photo',
      from: { id: 12345 },
      data: ackData,
      message: { message_id: 10, chat: { id: 12345 }, reply_markup: { inline_keyboard: photoKeyboard } },
    },
  }];
  t.mock.timers.tick(1000);
  await flush(16);

  assert.equal(h.playing, false);
  const markupEdits = h.methodCalls('editMessageReplyMarkup');
  assert.equal(markupEdits.length, 1);
  assert.deepEqual(JSON.parse(markupEdits[0].body.get('reply_markup')).inline_keyboard, [photoKeyboard[0]]);
  assert.equal(h.methodCalls('editMessageText').length, 0);
});

test('이전 이벤트의 오래된 callback_data와 다른 채팅의 콜백은 새 거탐 알람을 끄지 않는다', async t => {
  let pendingUpdates = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const result = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 30 } });
    },
  });

  // 첫 번째 이벤트 시작 후 PC 버튼으로 확인
  h.start('첫 번째 거탐');
  await flush();
  const oldAck = JSON.parse(h.methodCalls('sendPhoto')[0].body.get('reply_markup')).inline_keyboard[1][0].callback_data;
  h.button.click();
  assert.equal(h.playing, false);

  // 두 번째 이벤트 시작
  h.start('두 번째 거탐');
  await flush();
  const newAck = JSON.parse(h.methodCalls('sendPhoto')[1].body.get('reply_markup')).inline_keyboard[1][0].callback_data;
  assert.notEqual(oldAck, newAck);
  assert.equal(h.button.hidden, false);

  // 오래된 버튼 클릭 + 다른 채팅에서의 새 버튼 클릭 -> 둘 다 새 알람을 끄지 못함
  pendingUpdates = [
    { update_id: 301, callback_query: { id: 'cq-old', from: { id: 12345 }, data: oldAck, message: { message_id: 1, chat: { id: 12345 }, text: 'old' } } },
    { update_id: 302, callback_query: { id: 'cq-stranger', from: { id: 99999 }, data: newAck, message: { message_id: 2, chat: { id: 99999 }, text: 'stranger' } } },
  ];
  t.mock.timers.tick(1000);
  await flush(16);

  assert.equal(h.button.hidden, false);
  assert.equal(h.playing, true);
  assert.equal(h.notifier.fastPolling, true);
  const answers = h.methodCalls('answerCallbackQuery');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].body.get('callback_query_id'), 'cq-old');
  assert.match(answers[0].body.get('text'), /지난 알람/);

  // 새 이벤트 버튼 클릭 시 정상 종료
  pendingUpdates = [{ update_id: 303, callback_query: { id: 'cq-new', from: { id: 12345 }, data: newAck, message: { message_id: 3, chat: { id: 12345 }, text: 'new' } } }];
  t.mock.timers.tick(1000);
  await flush(16);
  assert.equal(h.button.hidden, true);
  assert.equal(h.playing, false);
});

test('룬 맞음·오탐 콜백(mt1:)은 거탐 알람과 충돌하지 않고 공존한다', async t => {
  let pendingUpdates = [];
  const forwarded = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const result = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 40 } });
    },
  });
  h.notifier.onCallbackQuery = cq => forwarded.push(cq.data);
  h.start('거탐');
  await flush();
  const ackData = JSON.parse(h.methodCalls('sendPhoto')[0].body.get('reply_markup')).inline_keyboard[1][0].callback_data;
  const runeData = 'mt1:' + 'a'.repeat(24) + ':0:' + 'b'.repeat(24);

  pendingUpdates = [{
    update_id: 401,
    callback_query: { id: 'cq-rune', from: { id: 12345 }, data: runeData, message: { message_id: 77, chat: { id: 12345 } } },
  }];
  t.mock.timers.tick(1000);
  await flush(16);

  assert.deepEqual(forwarded, [runeData]);
  assert.equal(h.button.hidden, false);
  assert.equal(h.playing, true);
  assert.equal(h.methodCalls('answerCallbackQuery').length, 0);
  assert.equal(h.methodCalls('editMessageText').length, 0);
  assert.equal(h.methodCalls('editMessageReplyMarkup').length, 0);
  assert.equal(h.notifier.fastPolling, true);

  // 이후 거탐 확인 시 알람은 꺼지지만 onCallbackQuery가 있으므로 유휴 폴링(5초)으로 복귀한다.
  pendingUpdates = [{
    update_id: 402,
    callback_query: { id: 'cq-ack', from: { id: 12345 }, data: ackData, message: { message_id: 40, chat: { id: 12345 }, text: 'alarm' } },
  }];
  t.mock.timers.tick(1000);
  await flush(16);
  assert.equal(h.playing, false);
  assert.equal(h.notifier.fastPolling, false);
  assert.equal(h.notifier.polling, true);
  const pollCountAfterAck = h.methodCalls('getUpdates').length;
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(h.methodCalls('getUpdates').length, pollCountAfterAck);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.methodCalls('getUpdates').length, pollCountAfterAck + 1);
  h.notifier.stopCallbackPolling();
});

test('거탐 1초 반복 중 비올레타 번호 알림이 우선 전송되고 같은 슬롯의 반복 핑은 건너뛴다', async t => {
  const sentOrder = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method, body }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      if (method === 'sendMessage') sentOrder.push(body.get('text'));
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 60 + sentOrder.length } });
    },
  });
  h.start('비올레타 감지');
  await flush();

  // 1초 슬롯 직전에 비올레타 선택 알림 도착
  t.mock.timers.tick(400);
  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 4번');
  await flush();
  assert.deepEqual(sentOrder, ['🎯 화장한 비올레타: 선택 1 · 지금 4번']);

  // t=1000ms 슬롯은 비올레타가 이미 차지했으므로 반복 핑 건너뜀
  t.mock.timers.tick(600);
  await flush();
  assert.deepEqual(sentOrder, ['🎯 화장한 비올레타: 선택 1 · 지금 4번']);

  // t=2000ms 슬롯에 반복 핑 재개
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(sentOrder.length, 2);
  assert.match(sentOrder[1], /거탐 감지/);

  // 정답 알림도 누락 없이 우선 전송
  h.window.violetta.send('🎯 화장한 비올레타: 정답 2번');
  await flush();
  assert.equal(sentOrder[2], '🎯 화장한 비올레타: 정답 2번');

  // 다음 1초 슬롯 건너뜀
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(sentOrder.length, 3);
  h.stop();
});

test('HTTP 429 retry_after 백오프를 따르고 백오프 중 확인 시 즉시 종료한다', async t => {
  let msgAttempts = 0;
  let pendingUpdates = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        const result = pendingUpdates;
        pendingUpdates = [];
        return okJson({ ok: true, result });
      }
      if (method === 'sendMessage') {
        msgAttempts++;
        if (msgAttempts === 1) {
          return errJson(429, { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 5 } });
        }
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 70 } });
    },
  });
  h.start('거탐');
  await flush();
  const ackData = JSON.parse(h.methodCalls('sendPhoto')[0].body.get('reply_markup')).inline_keyboard[1][0].callback_data;

  t.mock.timers.tick(1000);
  await flush();
  assert.equal(msgAttempts, 1);

  // 4초 동안 재시도하지 않는다.
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(msgAttempts, 1);

  // 5초째 백오프 종료 후 정상 재개
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(msgAttempts, 2);

  // 다시 429를 받게 한 뒤 백오프 도중 텔레그램 확인 -> 즉시 종료, 이후 추가 전송 없음
  msgAttempts = 0;
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(msgAttempts, 1);

  pendingUpdates = [{
    update_id: 501,
    callback_query: { id: 'cq-429', from: { id: 12345 }, data: ackData, message: { message_id: 70, chat: { id: 12345 }, text: 'alarm' } },
  }];
  t.mock.timers.tick(1000);
  await flush(16);
  assert.equal(h.playing, false);
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(msgAttempts, 1);
});

test('비올레타 메시지도 429 백오프 뒤 누락 없이 재전송된다', async t => {
  let violettaAttempts = 0;
  const sent = [];
  const h = makeHarness(t, {
    fetchImpl: ({ method, body }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') return okJson({ ok: true, result: [] });
      if (method === 'sendMessage') {
        const text = body.get('text');
        if (text.includes('비올레타')) {
          violettaAttempts++;
          if (violettaAttempts === 1) {
            return errJson(429, { ok: false, error_code: 429, parameters: { retry_after: 3 } });
          }
        }
        sent.push(text);
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 80 } });
    },
  });
  h.start('비올레타');
  await flush();
  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 3번');
  await flush();
  assert.equal(violettaAttempts, 1);
  assert.equal(sent.length, 0);

  t.mock.timers.tick(2000);
  await flush();
  assert.equal(sent.length, 0);

  t.mock.timers.tick(1000);
  await flush();
  assert.deepEqual(sent, ['🎯 화장한 비올레타: 선택 1 · 지금 3번']);
  h.stop();
});

test('거탐은 프레임 없이도 1초마다 울리고 PC 확인·감시 중지·공유 중지·텔레그램 끄기로 즉시 멈춘다', async t => {
  const h = makeHarness(t);
  h.start();
  await flush();
  assert.equal(h.button.hidden, false);
  t.mock.timers.tick(999);
  assert.equal(h.sounds, 1);
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(i === 0 ? 1 : 1000);
    await flush();
  }
  assert.equal(h.sounds, 7);
  assert.equal(h.methodCalls('sendPhoto').length, 1);
  assert.equal(h.methodCalls('sendMessage').length, 6);

  // PC 확인 버튼 -> PC 알람 + 텔레그램 반복 동시 정지
  h.button.click();
  assert.equal(h.playing, false);
  assert.equal(h.button.hidden, true);
  assert.equal(h.notifier.polling, false);
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(h.sounds, 7);
  assert.equal(h.methodCalls('sendMessage').length, 6);

  // 다시 시작 후 감시 끄기
  h.start();
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.sounds, 9);
  assert.equal(h.methodCalls('sendPhoto').length, 2);
  h.popup.enabled = false;
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(h.button.hidden, true);
  assert.equal(h.notifier.polling, false);

  // 다시 시작 후 공유 중지
  h.popup.enabled = true;
  h.start();
  await flush();
  h.captureManager.isStreaming = false;
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(h.sounds, 10);
  assert.equal(h.playing, false);
  assert.equal(h.notifier.polling, false);

  // 다시 시작 후 텔레그램 전송만 끄기 -> 텔레그램 반복 루프 즉시 정지
  h.captureManager.isStreaming = true;
  h.start();
  await flush();
  const countBeforeOff = h.methodCalls('sendMessage').length;
  h.popup.telegram = false;
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(h.methodCalls('sendMessage').length, countBeforeOff);
  assert.equal(h.notifier.polling, false);
  h.stop();
});

test('중계 모드에서는 콜백 폴링 400 폭주 없이 안전하게 생략한다', async t => {
  const relay = makeHarness(t, {
    savedConfig: { enabled: true, relayUrl: 'https://maple-test.workers.dev/telegram', relayKey: 'A'.repeat(43) },
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { type: 'private' } });
      return okJson({ ok: true, result: { message_id: 1 } });
    },
  });
  const pollRes = await relay.notifier.pollUpdatesOnce();
  assert.equal(pollRes.unsupported, true);
  assert.equal(relay.methodCalls('getUpdates').length, 0);
});

test('getUpdates 409 충돌 시 무한 1초 폭주 대신 15초 백오프한다', async t => {
  let updateCalls = 0;
  const conflict = makeHarness(t, {
    fetchImpl: ({ method }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        updateCalls++;
        return errJson(409, { ok: false, error_code: 409, description: 'Conflict: webhook active' });
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 2 } });
    },
  });
  conflict.start('거탐');
  t.mock.timers.tick(0);
  await flush();
  assert.equal(updateCalls, 1);
  t.mock.timers.tick(14000);
  await flush();
  assert.equal(updateCalls, 1);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(updateCalls, 2);
  conflict.stop();
});

test('비올레타 선택 알림은 1초 반복 알람·getUpdates 롱폴링·백그라운드 타이머 스로틀 중에도 같은 틱에서 즉시 sendMessage를 호출한다', async t => {
  const sendTimestamps = [];
  let getUpdatesStarted = 0;
  let resolveFirstChoice;
  const h = makeHarness(t, {
    fetchImpl: ({ method, body }) => {
      if (method === 'getChat') return okJson({ ok: true, result: { id: 12345, type: 'private' } });
      if (method === 'getUpdates') {
        getUpdatesStarted++;
        // Long-poll remains pending and must never block sendMessage
        return new Promise(() => {});
      }
      if (method === 'sendMessage') {
        const text = body.get('text');
        sendTimestamps.push({ text, at: Date.now() });
        if (text.includes('선택 1')) {
          // Simulate slow network response on choice 1
          return new Promise(resolve => {
            resolveFirstChoice = () => resolve(okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 91 } }));
          });
        }
      }
      return okJson({ ok: true, result: { chat: { id: 12345 }, message_id: 92 } });
    },
  });

  // Simulate Chrome background tab clamping every setTimeout to >= 1000ms
  const rawSetTimeout = h.context.setTimeout;
  let setTimeoutCallsDuringSend = 0;
  h.context.setTimeout = (fn, ms, ...args) => {
    setTimeoutCallsDuringSend++;
    return rawSetTimeout(fn, Math.max(1000, Number(ms) || 0), ...args);
  };

  h.start('비올레타 감지');
  // Because setTimeout is clamped to >= 1000ms, advance 1000ms so getUpdates long-poll starts and stays pending.
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(getUpdatesStarted, 1);

  t.mock.timers.tick(250);
  const beforeCalls = setTimeoutCallsDuringSend;
  const tChoice1 = Date.now();
  const prevSendCount = sendTimestamps.length;
  // Synchronous check: fetch(sendMessage) must be invoked in the EXACT same tick,
  // before timers advance and without scheduling any setTimeout.
  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 4번');
  assert.equal(setTimeoutCallsDuringSend, beforeCalls, '즉시 발송 경로는 setTimeout에 의존하면 안 됩니다.');
  assert.equal(sendTimestamps.length, prevSendCount + 1);
  assert.equal(sendTimestamps.at(-1).text, '🎯 화장한 비올레타: 선택 1 · 지금 4번');
  assert.equal(sendTimestamps.at(-1).at, tChoice1);

  // Duplicate event for the same choice window must be ignored (sent once only).
  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 4번');
  assert.equal(sendTimestamps.length, prevSendCount + 1);

  // Even while choice 1 HTTP response is still pending, choice 2 must fire immediately in the same tick.
  t.mock.timers.tick(50);
  const tChoice2 = Date.now();
  h.window.violetta.send('🎯 화장한 비올레타: 선택 2 · 지금 2번');
  assert.equal(sendTimestamps.length, prevSendCount + 2);
  assert.equal(sendTimestamps.at(-1).text, '🎯 화장한 비올레타: 선택 2 · 지금 2번');
  assert.equal(sendTimestamps.at(-1).at, tChoice2);

  resolveFirstChoice();
  await flush();
  h.stop();
});

test('중계 모드에서 개인 대화가 한 번 확인된 뒤 비올레타 우선 알림은 추가 getChat 없이 즉시 전송한다', async t => {
  const methods = [];
  const h = makeHarness(t, {
    savedConfig: { enabled: true, relayUrl: 'https://maple-test.workers.dev/telegram', relayKey: 'A'.repeat(43) },
    fetchImpl: ({ body }) => {
      let method = 'unknown';
      if (typeof body === 'string') method = JSON.parse(body).method;
      else if (body?.get) method = body.get('method') || 'sendPhoto';
      methods.push(method);
      if (method === 'getChat') return okJson({ ok: true, result: { type: 'private' } });
      return okJson({ ok: true, result: { message_id: methods.length } });
    },
  });
  h.start('비올레타 감지');
  await flush();
  // Initial popup sendDetectionPhoto already verified getChat -> private
  methods.length = 0;

  h.window.violetta.send('🎯 화장한 비올레타: 선택 1 · 지금 4번');
  // Synchronously dispatched sendMessage with zero extra getChat round-trip!
  assert.deepEqual(methods, ['sendMessage']);
  await flush();
  h.stop();
});
