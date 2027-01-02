'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const violetta = require('../js/violetta.js');
const { createBridge } = require('../js/violettaAutoClick.js');
const {
  SLOTS,
  TARGET_Y,
  computeSlotNormalizedPoint,
  clampPointToRect,
  ViolettaAutoClickController,
  ViolettaAutoClickRunner,
} = require('../automation/violetta-autoclick.cjs');
const { createHelperServer } = require('../automation/helper-server.cjs');
const { replayVideoWithMockSink } = require('../automation/violetta-replay-autoclick.cjs');
const { spawnSync } = require('node:child_process');

const slots = [65, 162, 259, 356];

function scene(stage, targets = []) {
  const data = new Uint8ClampedArray(420 * 300 * 4);
  const fill = (x, y, w, h, r, g, b) => {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) data.set([r, g, b, 255], 4 * (j * 420 + i));
    }
  };
  fill(14, 20, 394, 38, 240, 240, 240);
  fill(14, 25, 394, 29, 8, 59, 84);
  if (stage !== 'mix') fill(stage === 'final' ? 255 : 122, 34, 44, 8, 210, 165, 25);
  for (const x of slots) {
    fill(x - 41, 248, 82, 32, ...(stage === 'choice' ? [20, 178, 190] : [103, 104, 103]));
    fill(x - 14, 211, 28, 25, 210, 211, 214);
  }
  if (['intro', 'final'].includes(stage)) fill(18, 205, 382, 33, 240, 240, 240);
  for (const slot of targets) {
    const x = slots[slot - 1];
    fill(x - 28, 155, 40, 30, 252, 226, 177);
    for (const u of [x - 20, x - 4]) fill(u, 163, 5, 6, 49, 70, 110);
  }
  return { data, width: 420, height: 300 };
}

function crossing(mirror = false) {
  const frames = [];
  for (let t = 0; t <= 4000; t += 100) {
    const p = [];
    if (t % 500 < 200) {
      const f = Math.min(1, Math.max(0, (t - 500) / 3000));
      const depth = Math.min(1, t / 500, (4000 - t) / 500);
      for (let i = 0; i < 4; i++) {
        if (i === 0 && t >= 2000 && t <= 2100) continue;
        const x = slots[i] + (slots[3 - i] - slots[i]) * f;
        p.push({ x: mirror ? 421 - x : x, y: 166 + [-29, -10, 10, 29][i] * depth, s: 48 });
      }
    }
    frames.push({ t, p });
  }
  return frames;
}

function makeMockSink(overrides = {}) {
  const clicks = [];
  const state = {
    found: true,
    foreground: true,
    minimized: false,
    desktopLocked: false,
    emergencyKeyPressed: false,
    clientRect: { left: 100, top: 50, width: 1280, height: 720 },
    virtualScreen: { left: 0, top: 0, width: 1920, height: 1080 },
    ...overrides,
  };
  return {
    clicks,
    state,
    async getWindowState() {
      return { ...state };
    },
    async click(x, y, info) {
      clicks.push({ x, y, meta: info?.meta });
      return { ok: true, x, y };
    },
  };
}

function httpRequest(port, { method = 'GET', pathname = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(payload != null ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

test('확정 슬롯은 첫 선택 프레임에서 정확히 1회 클릭하고 지연을 기록하며 알림도 유지한다', async () => {
  const sink = makeMockSink();
  const alerts = [];
  const controller = new ViolettaAutoClickController({
    armed: true,
    requireForeground: true,
    stopFilePath: null,
    sink,
  });
  const runner = new ViolettaAutoClickRunner({
    controller,
    onAlert: (ev) => alerts.push(ev),
  });

  const box = { x: 0.25, y: 0.2, w: 0.5, h: 0.5 };
  runner.stepCrop(scene('intro', [1]), 0, box);
  runner.stepCrop(scene('intro', [1]), 67, box);
  runner.stepCrop(scene('intro', [1]), 134, box);
  assert.equal(sink.clicks.length, 0, '안내 단계에서는 클릭하지 않는다');

  runner.session.motion = crossing();
  runner.stepCrop(scene('choice'), 4100, box);
  const results = await runner.flush();

  assert.equal(sink.clicks.length, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].clicked, true);
  assert.equal(results[0].slot, 4);
  assert.ok(Number.isFinite(results[0].latencyMs) && results[0].latencyMs >= 0);

  // Verify coordinate mapping matches button 4 center inside clientRect.
  const norm = computeSlotNormalizedPoint(box, 4, 'button');
  const expectedX = Math.round(100 + norm.nx * 1280);
  const expectedY = Math.round(50 + norm.ny * 720);
  assert.equal(sink.clicks[0].x, expectedX);
  assert.equal(sink.clicks[0].y, expectedY);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].stage, 'choice');
  assert.equal(alerts[0].slot, 4);
});

test('보류(판단 어려움) 시 0회 클릭하고 텔레그램 알림 콜백은 그대로 유지한다', async () => {
  const sink = makeMockSink();
  const alerts = [];
  const controller = new ViolettaAutoClickController({ armed: true, stopFilePath: null, sink });
  const runner = new ViolettaAutoClickRunner({ controller, onAlert: (ev) => alerts.push(ev) });

  const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  for (const t of [0, 67, 134]) runner.stepCrop(scene('intro', [4]), t, box);
  const t12 = require('./violetta-peaks.json')['t12-1'];
  runner.session.motion = t12.samples.map(([t, pts]) => ({
    t,
    p: pts.map(([x, y, s]) => ({ x, y, s })),
  }));
  runner.stepCrop(scene('choice'), t12.end, box);
  const results = await runner.flush();

  assert.equal(sink.clicks.length, 0);
  assert.equal(results[0].clicked, false);
  assert.equal(results[0].reason, 'ambiguous-hold');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].stage, 'choice');
  assert.equal(alerts[0].slot, null);
  assert.equal(controller.getStatus().stats.holds, 1);
});

test('섞기(mix)·안내(intro)·공개(final) 단계에서는 절대 클릭하지 않는다', async () => {
  const sink = makeMockSink();
  const controller = new ViolettaAutoClickController({ armed: true, stopFilePath: null, sink });
  const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };

  for (const stage of ['intro', 'mix', 'final', null]) {
    const res = await controller.handleChoiceEvent({ stage, slot: 2, round: 1, sessionId: 's1', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'non-choice-stage');
  }
  assert.equal(sink.clicks.length, 0);

  // Also verify via runner across intro -> mix -> final transitions.
  const alerts = [];
  const runner = new ViolettaAutoClickRunner({ controller, onAlert: (ev) => alerts.push(ev) });
  for (const t of [0, 67, 134]) runner.stepCrop(scene('intro', [3]), t, box);
  for (const t of [200, 300, 400]) runner.stepCrop(scene('mix'), t, box);
  for (let t = 1000; t < 1500; t += 67) runner.stepCrop(scene('final', [3]), t, box);
  await runner.finish(5000);
  assert.equal(sink.clicks.length, 0);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].stage, 'final');
});

test('중복 프레임 및 동일 라운드 재전달은 1회만 클릭하고 다음 라운드는 별도 1회 클릭한다', async () => {
  const sink = makeMockSink();
  const controller = new ViolettaAutoClickController({ armed: true, stopFilePath: null, sink });
  const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };

  // Consecutive duplicate choice events for round 1 (including parallel race)
  const [r1, r2, r3] = await Promise.all([
    controller.handleChoiceEvent({ stage: 'choice', slot: 4, round: 1, sessionId: 's1', box }),
    controller.handleChoiceEvent({ stage: 'choice', slot: 4, round: 1, sessionId: 's1', box }),
    controller.handleChoiceEvent({ stage: 'choice', slot: 4, round: 1, sessionId: 's1', box }),
  ]);
  assert.equal(r1.clicked, true);
  assert.equal(r2.clicked, false);
  assert.equal(r2.reason, 'duplicate-round');
  assert.equal(r3.clicked, false);
  assert.equal(sink.clicks.length, 1);

  // Round 2 in same session is allowed once.
  const r4 = await controller.handleChoiceEvent({ stage: 'choice', slot: 2, round: 2, sessionId: 's1', box });
  assert.equal(r4.clicked, true);
  assert.equal(sink.clicks.length, 2);

  // Also test real Violetta peaks across 2 consecutive rounds (n12-1 -> slot 4, n12-2 -> slot 2).
  const sink2 = makeMockSink();
  const ctrl2 = new ViolettaAutoClickController({ armed: true, stopFilePath: null, sink: sink2 });
  const runner = new ViolettaAutoClickRunner({ controller: ctrl2 });
  const peaks = require('./violetta-peaks.json');
  const toFrames = (key) => peaks[key].samples.map(([t, pts]) => ({ t, p: pts.map(([x, y, s]) => ({ x, y, s })) }));

  runner.stepCrop(scene('intro', [1]), 0, box);
  runner.stepCrop(scene('intro', [1]), 67, box);
  runner.stepCrop(scene('intro', [1]), 134, box);
  runner.session.motion = toFrames('n12-1');
  // Multiple consecutive choice frames for round 1
  runner.stepCrop(scene('choice'), peaks['n12-1'].end, box);
  runner.stepCrop(scene('choice'), peaks['n12-1'].end + 67, box);
  runner.stepCrop(scene('choice'), peaks['n12-1'].end + 134, box);
  // Mix frames >= 250ms to unlock next round
  runner.stepCrop(scene('mix'), peaks['n12-1'].end + 300, box);
  runner.stepCrop(scene('mix'), peaks['n12-1'].end + 650, box);
  runner.session.motion = toFrames('n12-2');
  runner.stepCrop(scene('choice'), peaks['n12-2'].end, box);
  runner.stepCrop(scene('choice'), peaks['n12-2'].end + 67, box);
  await runner.flush();

  assert.equal(sink2.clicks.length, 2);
  assert.equal(sink2.clicks[0].meta.slot, 4);
  assert.equal(sink2.clicks[1].meta.slot, 2);
});

test('화면 밖 좌표는 창·화면 교집합 안으로 클램프하고 비유한 좌표는 차단한다', async () => {
  const sink = makeMockSink({
    clientRect: { left: 100, top: 50, width: 1000, height: 600 },
    virtualScreen: { left: 0, top: 0, width: 1200, height: 700 },
  });
  const controller = new ViolettaAutoClickController({ armed: true, stopFilePath: null, clampMarginPx: 2, sink });

  // Negative & excessive normalized coordinates clamp strictly inside [102..1097] x [52..647]
  const low = await controller.clickDirect({ nx: -0.5, ny: -1.0 });
  assert.equal(low.clicked, true);
  assert.equal(low.clamped, true);
  assert.equal(low.coords.x, 102);
  assert.equal(low.coords.y, 52);

  const high = await controller.clickDirect({ nx: 2.5, ny: 3.0 });
  assert.equal(high.clicked, true);
  assert.equal(high.clamped, true);
  assert.equal(high.coords.x, 1097);
  assert.equal(high.coords.y, 647);

  // Absolute coordinates outside virtual screen also clamp
  const abs = await controller.clickDirect({ x: 99999, y: -9999 });
  assert.equal(abs.clicked, true);
  assert.equal(abs.clamped, true);
  assert.equal(abs.coords.x, 1097);
  assert.equal(abs.coords.y, 52);

  // NaN / Infinity rejected with 0 clicks
  const before = sink.clicks.length;
  for (const bad of [{ nx: NaN, ny: 0.5 }, { nx: 0.5, ny: Infinity }, { x: NaN, y: 100 }]) {
    const res = await controller.clickDirect(bad);
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'invalid-coords');
  }
  assert.equal(sink.clicks.length, before);

  // Direct clamp helper check
  const c = clampPointToRect(-50, 9999, { left: 10, top: 20, width: 100, height: 80 }, 1);
  assert.deepEqual({ x: c.x, y: c.y, clamped: c.clamped }, { x: 11, y: 98, clamped: true });
});

test('기본 OFF 상태, 포그라운드 아님·최소화·잠금·STOP 파일·비상 키 시 0회 클릭한다', async () => {
  const sink = makeMockSink();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'violetta-stop-'));
  const stopFile = path.join(tmpDir, 'STOP');
  try {
    // 1. Default OFF
    const controller = new ViolettaAutoClickController({ stopFilePath: stopFile, sink });
    assert.equal(controller.armed, false);
    const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    let res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 1, sessionId: 'off', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'disarmed');
    assert.equal(sink.clicks.length, 0);

    // 2. Armed, but window not foreground
    controller.setArmed(true);
    sink.state.foreground = false;
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 2, sessionId: 'fg', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'window-not-foreground');

    // 3. Minimized
    sink.state.foreground = true;
    sink.state.minimized = true;
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 3, sessionId: 'min', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'window-minimized');

    // 4. Desktop locked
    sink.state.minimized = false;
    sink.state.desktopLocked = true;
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 4, sessionId: 'lock', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'desktop-locked');

    // 5. Window not found
    sink.state.desktopLocked = false;
    sink.state.found = false;
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 5, sessionId: 'nf', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'window-not-found');

    // 6. Emergency key pressed -> blocks AND disarms
    sink.state.found = true;
    sink.state.emergencyKeyPressed = true;
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 6, sessionId: 'ek', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'emergency-key-pressed');
    assert.equal(controller.armed, false);

    // 7. STOP flag file -> blocks AND disarms
    sink.state.emergencyKeyPressed = false;
    controller.setArmed(true);
    fs.writeFileSync(stopFile, 'stop');
    res = await controller.handleChoiceEvent({ stage: 'choice', slot: 1, round: 7, sessionId: 'sf', box });
    assert.equal(res.clicked, false);
    assert.equal(res.reason, 'stop-flag-active');
    assert.equal(controller.armed, false);

    assert.equal(sink.clicks.length, 0);

    // 8. When requireForeground is false, background window can still click (if not minimized/locked)
    fs.unlinkSync(stopFile);
    sink.state.foreground = false;
    const bgController = new ViolettaAutoClickController({
      armed: true,
      requireForeground: false,
      stopFilePath: stopFile,
      sink,
    });
    res = await bgController.handleChoiceEvent({ stage: 'choice', slot: 3, round: 1, sessionId: 'bg', box });
    assert.equal(res.clicked, true);
    assert.equal(sink.clicks.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('로컬 HTTP 도우미 서버는 PNA/CORS 허용 출처, 기본 OFF, STOP 차단, 중복 방지를 지킨다', async () => {
  const sink = makeMockSink();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'violetta-srv-'));
  const stopFile = path.join(tmpDir, 'STOP');
  const { server } = createHelperServer({
    port: 0,
    sink,
    stopFilePath: stopFile,
    token: 'secret-tok',
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    // PNA preflight from GitHub Pages HTTPS origin
    const pre = await httpRequest(port, {
      method: 'OPTIONS',
      pathname: '/violetta/event',
      headers: {
        origin: 'https://kdw31313-dev.github.io',
        'access-control-request-method': 'POST',
        'access-control-request-private-network': 'true',
      },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'https://kdw31313-dev.github.io');
    assert.equal(pre.headers['access-control-allow-private-network'], 'true');

    // Disallowed origin rejected
    const evil = await httpRequest(port, {
      method: 'GET',
      pathname: '/status',
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(evil.status, 403);

    // Non-localhost Host rejected
    const badHost = await httpRequest(port, {
      method: 'GET',
      pathname: '/status',
      headers: { host: 'evil.example:8767' },
    });
    assert.equal(badHost.status, 403);

    // Missing token on POST rejected
    const noTok = await httpRequest(port, {
      method: 'POST',
      pathname: '/arm',
      body: { armed: true },
    });
    assert.equal(noTok.status, 401);

    // Default status is OFF
    const st0 = await httpRequest(port, { pathname: '/status' });
    assert.equal(st0.status, 200);
    assert.equal(st0.json.armed, false);

    // Choice event while OFF -> 0 clicks
    const box = { x: 0.25, y: 0.2, w: 0.5, h: 0.5 };
    const offRes = await httpRequest(port, {
      method: 'POST',
      pathname: '/violetta/event',
      headers: { 'x-violetta-token': 'secret-tok' },
      body: { stage: 'choice', slot: 2, round: 1, sessionId: 'http-1', box },
    });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.json.clicked, false);
    assert.equal(offRes.json.reason, 'disarmed');
    assert.equal(sink.clicks.length, 0);

    // STOP file prevents arming
    fs.writeFileSync(stopFile, 'stop');
    const armBlocked = await httpRequest(port, {
      method: 'POST',
      pathname: '/arm',
      headers: { 'x-violetta-token': 'secret-tok' },
      body: { armed: true },
    });
    assert.equal(armBlocked.status, 409);
    assert.equal(armBlocked.json.reason, 'stop-flag-active');
    fs.unlinkSync(stopFile);

    // Arm and click round 1 (new session)
    const armOk = await httpRequest(port, {
      method: 'POST',
      pathname: '/arm',
      headers: { 'x-violetta-token': 'secret-tok' },
      body: { armed: true },
    });
    assert.equal(armOk.status, 200);
    assert.equal(armOk.json.armed, true);

    const c1 = await httpRequest(port, {
      method: 'POST',
      pathname: '/violetta/event',
      headers: { 'x-violetta-token': 'secret-tok' },
      body: { stage: 'choice', slot: 3, round: 1, sessionId: 'http-2', box },
    });
    assert.equal(c1.status, 200);
    assert.equal(c1.json.clicked, true);
    assert.equal(sink.clicks.length, 1);

    // Duplicate round rejected
    const cDup = await httpRequest(port, {
      method: 'POST',
      pathname: '/violetta/event',
      headers: { 'x-violetta-token': 'secret-tok' },
      body: { stage: 'choice', slot: 3, round: 1, sessionId: 'http-2', box },
    });
    assert.equal(cDup.json.clicked, false);
    assert.equal(cDup.json.reason, 'duplicate-round');
    assert.equal(sink.clicks.length, 1);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('브라우저 violetta.js + violettaAutoClick 브리지 연동 시 확정만 클릭하고 텔레그램은 모두 전송한다', async () => {
  const sink = makeMockSink();
  const { server } = createHelperServer({ port: 0, sink, stopFilePath: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    let time = 0;
    let current = scene('intro', [1]);
    const status = { hidden: true, textContent: '' };
    const canvas = { getContext: () => ({ drawImage() {}, getImageData: () => current }) };
    const windowObj = {};
    const video = { videoWidth: 420, videoHeight: 300, readyState: 4 };
    const documentObj = { getElementById: () => status, createElement: () => canvas };

    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/violetta.js'), 'utf8'), {
      window: windowObj,
      document: documentObj,
      performance: { now: () => time },
    });

    const telegramMessages = [];
    const bridgeEvents = [];
    const bridge = createBridge({
      helperUrl: `http://127.0.0.1:${port}`,
      fetch,
      now: () => performance.now(),
    });

    windowObj.violetta.send = (text) => telegramMessages.push(text);
    windowObj.violetta.onEvent = (ev) => {
      bridgeEvents.push(bridge.handleEvent(ev));
    };

    // Enable bridge (arms helper)
    const arm = await bridge.setEnabled(true);
    assert.equal(arm.ok, true);
    assert.equal(bridge.isEnabled(), true);

    // 1. Intro frames -> no clicks, no telegram yet
    windowObj.violetta.scan(current, video, true);
    for (let i = 0; i < 4; i++) {
      time += 67;
      windowObj.violetta.frame(video);
    }
    assert.equal(sink.clicks.length, 0);

    // 2. Ambiguous choice (no motion) -> 0 clicks, Telegram STILL receives "판단 어려움"
    current = scene('choice');
    time += 500;
    windowObj.violetta.frame(video);
    await Promise.all(bridgeEvents);
    assert.equal(sink.clicks.length, 0);
    assert.deepEqual(telegramMessages, ['🎯 화장한 비올레타: 선택 1 · 지금 판단 어려움']);

    // 3. Final reveal -> 0 clicks, Telegram STILL receives "정답 2번"
    current = scene('final', [2]);
    for (let i = 0; i < 5; i++) {
      time += 67;
      windowObj.violetta.frame(video);
    }
    await Promise.all(bridgeEvents);
    assert.equal(sink.clicks.length, 0);
    assert.deepEqual(telegramMessages, [
      '🎯 화장한 비올레타: 선택 1 · 지금 판단 어려움',
      '🎯 화장한 비올레타: 정답 2번',
    ]);

    // 4. Direct confirmed choice event through bridge -> 1 click at slot 4 button
    const box = { x: 0.25, y: 0.2, w: 0.5, h: 0.5 };
    const point = violetta.slotPoint(box, 4);
    assert.ok(point);
    const dispatchRes = await bridge.handleEvent({
      stage: 'choice',
      slot: 4,
      round: 1,
      sessionId: 'browser-confirmed',
      box,
      point,
      detectedAt: performance.now(),
    });
    assert.equal(dispatchRes.dispatched, true);
    assert.equal(dispatchRes.result.clicked, true);
    assert.equal(sink.clicks.length, 1);
    assert.equal(sink.clicks[0].x, Math.round(100 + point.nx * 1280));
    assert.equal(sink.clicks[0].y, Math.round(50 + point.ny * 720));

    // Turn OFF bridge -> disarms helper and blocks further clicks
    await bridge.setEnabled(false);
    const offRes = await bridge.handleEvent({
      stage: 'choice',
      slot: 2,
      round: 2,
      sessionId: 'browser-confirmed',
      box,
      point: violetta.slotPoint(box, 2),
    });
    assert.equal(offRes.dispatched, false);
    assert.equal(offRes.reason, 'disabled');
    assert.equal(sink.clicks.length, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('js/violetta.js slotPoint는 4개 슬롯의 활성 청록 버튼 좌표를 정확히 계산한다', () => {
  const box = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };
  for (let slot = 1; slot <= 4; slot++) {
    const p = violetta.slotPoint(box, slot);
    assert.ok(Math.abs(p.nx - (0.1 + (SLOTS[slot - 1] / 420) * 0.5)) < 1e-9);
    assert.ok(Math.abs(p.ny - (0.2 + (TARGET_Y.button / 300) * 0.4)) < 1e-9);
  }
  assert.equal(violetta.slotPoint(box, null), null);
  assert.equal(violetta.slotPoint(box, 0), null);
  assert.equal(violetta.slotPoint(box, 5), null);
});

test('녹화 영상(MP4) 리플레이 파이프라인이 팝업 위치 탐색·교차 추적·확정 1회 클릭·지연 측정을 수행한다', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'violetta-vid-'));
  const videoPath = path.join(tmpDir, 'synthetic-violetta.mp4');
  try {
    // Build a 10fps sequence of 420x300 frames (intro slot 1 -> 4s crossing mix -> choice -> final)
    // and let ffmpeg pad to 1280x720 @ 60fps.
    const rawFrames = [];
    const introFrame = scene('intro', [1]).data;
    for (let i = 0; i < 6; i++) rawFrames.push(introFrame); // 0.0s .. 0.5s

    for (let step = 0; step <= 41; step++) {
      const t = step * 100;
      const img = scene('mix');
      const showBow = (t % 500) < 200;
      const f = Math.min(1, Math.max(0, (t - 500) / 3000));
      const depth = Math.min(1, t / 500, Math.max(0, (4000 - t) / 500));
      const positions = [];
      for (let i = 0; i < 4; i++) {
        positions.push({
          cx: slots[i] + (slots[3 - i] - slots[i]) * f,
          cy: 162 + [-28, -10, 10, 28][i] * depth,
          i,
        });
      }
      // Uniform purple backdrop across stage so only the 4 yellow bows produce G-B peaks.
      for (let y = 76; y < 210; y++) {
        for (let x = 18; x < 402; x++) {
          img.data.set([155, 80, 165, 255], (y * 420 + x) * 4);
        }
      }
      if (showBow) {
        for (const { cx, cy } of positions) {
          const x0 = Math.max(18, Math.floor(cx - 14));
          const x1 = Math.min(402, Math.ceil(cx + 14));
          const y0 = Math.max(82, Math.floor(cy - 6));
          const y1 = Math.min(206, Math.ceil(cy + 6));
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              img.data.set([185, 165, 105, 255], (y * 420 + x) * 4);
            }
          }
        }
      }
      rawFrames.push(img.data);
    }

    const choiceFrame = scene('choice').data;
    for (let i = 0; i < 5; i++) rawFrames.push(choiceFrame);
    const finalFrame = scene('final', [4]).data;
    for (let i = 0; i < 6; i++) rawFrames.push(finalFrame);

    const enc = spawnSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '420x300', '-r', '10', '-i', 'pipe:0',
        '-vf', 'pad=1280:720:430:210:black,fps=60',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv444p',
        videoPath,
      ],
      { input: Buffer.concat(rawFrames.map((u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength))) }
    );
    assert.equal(enc.status, 0, enc.stderr?.toString('utf8'));

    const report = await replayVideoWithMockSink(videoPath, '15');
    assert.equal(report.clicks.length, 1, JSON.stringify(report));
    assert.equal(report.clicks[0].meta.slot, 4);
    assert.ok(report.status.stats.meanLatencyMs != null && report.status.stats.meanLatencyMs >= 0);

    // Popup was placed at (430, 210) in 1280x720; mock window is at (100, 60, 1280, 720).
    const expectedX = 100 + 430 + SLOTS[3];
    const expectedY = 60 + 210 + TARGET_Y.button;
    assert.ok(Math.abs(report.clicks[0].x - expectedX) <= 6, `x=${report.clicks[0].x} expected~${expectedX}`);
    assert.ok(Math.abs(report.clicks[0].y - expectedY) <= 6, `y=${report.clicks[0].y} expected~${expectedY}`);
    assert.ok(report.alerts.some((a) => a.stage === 'choice' && a.slot === 4));
    assert.ok(report.alerts.some((a) => a.stage === 'final' && a.slot === 4));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
