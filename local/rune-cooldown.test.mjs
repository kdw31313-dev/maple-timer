// 룬 재사용 대기 아이콘 읽기(실제 화면 조각)와 10·5·3·1분 알림 순서 시험.
// 실행: node --test local/rune-cooldown.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { readRuneCooldown, evidenceAround, cooldownText, RuneCooldownTracker } from '../js/monitors/rune-cooldown.js';
import { defaults } from '../js/monitors/state.js';

const { size, cases, rgb } = JSON.parse(fs.readFileSync(new URL('rune-cooldown-icons.json', import.meta.url), 'utf8'));
const pixels = zlib.inflateSync(Buffer.from(rgb, 'base64'));
globalThis.ImageData ??= class { constructor(width, height) { Object.assign(this, { width, height, data: new Uint8ClampedArray(width * height * 4) }); } };

// 얼룩진 배경 위 아무 자리에나 아이콘을 놓는다.
function screen(index, left, top) {
  const image = new ImageData(260, 150);
  for (let i = 0; i < 260 * 150; i++) image.data.set([30 + i % 23, 50 + i % 37, 90 + i % 51, 255], i * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = (index * size * size + y * size + x) * 3;
    image.data.set([pixels[from], pixels[from + 1], pixels[from + 2], 255], ((top + y) * 260 + left + x) * 4);
  }
  return image;
}

test('실제 화면의 룬 재사용 아이콘은 어느 자리에서도 같은 시간으로 읽는다', () => {
  cases.forEach((want, index) => {
    for (const [left, top] of [[20, 10], [151, 77]]) {
      const reading = readRuneCooldown(screen(index, left, top));
      if (want.none) { assert.equal(reading, null, want.name); continue; }
      assert.ok(reading, want.name + ' 못 읽음');
      assert.deepEqual([reading.minutes, reading.seconds], [want.minutes, want.seconds], want.name);
      assert.ok(Math.abs(reading.box.x - left - 4) <= 2 && Math.abs(reading.box.y - top - 4) <= 2, want.name + ' 자리');
    }
  });
});

test('직전 자리에 없으면 다른 자리에서 다시 찾는다', () => {
  const index = cases.findIndex(c => c.seconds);
  assert.equal(readRuneCooldown(screen(index, 151, 77), { x: 24, y: 14 }).seconds, cases[index].seconds);
});

test('알림 사진에는 아이콘과 옆 칸만 담는다', () => {
  const image = screen(0, 100, 60), part = evidenceAround(image, { x: 104, y: 64 });
  assert.deepEqual([part.width, part.height], [135, 90]);
  assert.deepEqual([...part.data.slice(0, 4)], [...image.data.slice((42 * 260 + 59) * 4, (42 * 260 + 59) * 4 + 4)]);
});

// 남은 시간(초)을 게임과 같은 표기로 바꾼다.
const shown = left => left >= 600 ? { minutes: Math.floor(left / 60) } : left > 0 ? { seconds: Math.floor(left) } : null;
function run(tracker, from, to, { start = 0, change = r => r } = {}) {
  const alerts = [];
  for (let left = from; left >= to; left -= 2) {
    const now = 1e9 + (start + from - left) * 1000;
    for (const minute of tracker.observe(change(shown(left), left), now).alerts) alerts.push([minute, left]);
  }
  return alerts;
}

test('10분, 5분, 3분, 1분을 지날 때 한 번씩만 알린다', () => {
  const alerts = run(new RuneCooldownTracker(), 895, 2);
  assert.deepEqual(alerts.map(a => a[0]), [10, 5, 3, 1]);
  assert.ok(alerts.every(([minute, left]) => Math.abs(left - minute * 60) <= 4), JSON.stringify(alerts));
});

test('처음 읽었을 때 이미 지난 알림은 건너뛴다', () => {
  assert.deepEqual(run(new RuneCooldownTracker(), 590, 2).map(a => a[0]), [5, 3, 1]);
  assert.deepEqual(run(new RuneCooldownTracker(), 170, 2).map(a => a[0]), [1]);
  assert.deepEqual(run(new RuneCooldownTracker(), 50, 2), []);
});

test('한두 장 잘못 읽어도 울리거나 시간이 바뀌지 않는다', () => {
  const wrong = { 850: { seconds: 290 }, 848: { seconds: 288 }, 700: { seconds: 599 }, 500: { seconds: 100 }, 400: { minutes: 14 }, 398: { minutes: 14 } };
  const alerts = run(new RuneCooldownTracker(), 894, 2, { change: (r, left) => wrong[left] || r });
  assert.deepEqual(alerts.map(a => a[0]), [10, 5, 3, 1]);
  assert.ok(alerts.every(([minute, left]) => Math.abs(left - minute * 60) <= 4), JSON.stringify(alerts));
  const single = new RuneCooldownTracker();
  assert.equal(single.observe({ seconds: 301 }, 1e9).remaining, null);
  assert.deepEqual(single.observe(null, 1e9 + 4000).alerts, []);
});

test('읽기가 끊겨도 마지막으로 읽은 값에서 이어 센다', () => {
  const seconds = run(new RuneCooldownTracker(), 480, 2, { change: (r, left) => left < 440 ? null : r });
  assert.deepEqual(seconds.map(a => a[0]), [5, 3, 1]);
  assert.ok(seconds.every(([minute, left]) => Math.abs(left - minute * 60) <= 3), JSON.stringify(seconds));
  const minutes = run(new RuneCooldownTracker(), 880, 2, { change: (r, left) => left < 800 ? null : r });
  assert.deepEqual(minutes.map(a => a[0]), [10, 5, 3, 1]);
  assert.ok(minutes.every(([minute, left]) => Math.abs(left - minute * 60) <= 32), JSON.stringify(minutes));
});

test('룬을 다시 써서 시간이 늘면 알림을 새로 준비한다', () => {
  const tracker = new RuneCooldownTracker();
  assert.deepEqual(run(tracker, 895, 40).map(a => a[0]), [10, 5, 3, 1]);
  assert.deepEqual(run(tracker, 899, 2, { start: 860 }).map(a => a[0]), [10, 5, 3, 1]);
  // 끝까지 다 센 뒤에 다시 써도 같다.
  assert.deepEqual(run(tracker, 899, 2, { start: 1800 }).map(a => a[0]), [10, 5, 3, 1]);
});

test('컴퓨터가 멈췄다 돌아오면 한참 지난 알림은 보내지 않는다', () => {
  const tracker = new RuneCooldownTracker();
  run(tracker, 700, 650);
  assert.deepEqual(tracker.observe(null, 1e9 + 250000).alerts, []);
});

test('표시 문구와 기본 설정', () => {
  assert.equal(cooldownText({ remaining: null }), '재사용 대기 아이콘 찾는 중');
  assert.equal(cooldownText({ remaining: 725000, minutesOnly: true }), '룬 재사용까지 약 12분');
  assert.equal(cooldownText({ remaining: 305900, minutesOnly: false }), '룬 재사용까지 5:05');
  assert.equal(defaults().items.rune.cooldown, true);
});

// 직접 연결과 중계 연결에서 사진 설명·버튼을 만든다. 실제 전송은 하지 않는다.
async function photoForm(settings) {
  const requests = [];
  const window = {}, context = { window, crypto, TextEncoder, URL, URLSearchParams, AbortSignal, FormData,
    localStorage: { getItem: () => JSON.stringify({ enabled: true, ...settings }), setItem() {} },
    fetch: async (url, options) => {
      if (options.body instanceof FormData) requests.push([url, Object.fromEntries(options.body)]);
      return Response.json({ ok: true, result: { type: 'private', id: 456, message_id: 1 } });
    } };
  vm.runInNewContext(fs.readFileSync(new URL('../js/telegramNotifier.js', import.meta.url), 'utf8'), context);
  window.telegramNotifier.capturePhoto = async () => new Blob(['x'], { type: 'image/jpeg' });
  const result = await window.telegramNotifier.sendDetectionPhoto('룬을 다시 쓸 수 있을 때까지 5분 남았어요.', 'runeCooldown',
    { cooldown: { minute: 5, remaining: 300400, reading: { seconds: 299, box: { x: 318, y: 56 } } } });
  assert.equal(result.ok, true);
  assert.equal(requests.length, 1);
  return requests[0][1];
}
test('텔레그램 사진에 읽은 시간과 맞음·오탐 버튼을 붙인다', async () => {
  const direct = await photoForm({ botToken: '123:fake_test', chatId: '456' });
  assert.match(direct.caption, /^⏰ 룬 재사용 대기\n/);
  assert.match(direct.caption, /화면에서 읽은 값 4:59 · 센 시간 5:00/);
  assert.match(direct.caption, /\n사건 [a-f0-9]{24}\n감지 근거 [.\d-]+\n\[\[5,300,299,318,56\]\]$/);
  const buttons = JSON.parse(direct.reply_markup).inline_keyboard[0];
  assert.deepEqual(buttons.map(b => b.text), ['맞음', '오탐', '애매함']);
  assert.ok(buttons.every(b => Buffer.byteLength(b.callback_data) <= 64));
  const relay = await photoForm({ relayUrl: 'https://relay.example.test/telegram', relayKey: 'A'.repeat(43) });
  assert.match(relay.reviewId, /^[a-f0-9]{24}$/);
  assert.ok(relay.caption.includes('\n사건 ' + relay.reviewId + '\n감지 근거 '));
  assert.match(relay.caption, /맞으면 \[실제 거탐\]/);
});
