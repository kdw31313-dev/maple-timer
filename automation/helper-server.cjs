'use strict';

const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
const { ViolettaAutoClickController } = require('./violetta-autoclick.cjs');
const { Win32InputSink } = require('./win32-input.cjs');

const DEFAULT_PORT = 8767;
const DEFAULT_STOP_FILE = path.join(__dirname, 'STOP');
const DEFAULT_ALLOWED_ORIGINS = [
  'https://kdw31313-dev.github.io',
  'http://127.0.0.1:8765',
  'http://localhost:8765',
  'http://127.0.0.1:8767',
  'http://localhost:8767',
];

function isAllowedHost(hostHeader) {
  if (!hostHeader) return false;
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(hostHeader).trim());
}

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Request body too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('Invalid JSON body');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createHelperServer(options = {}) {
  const port = Number.isInteger(options.port) ? options.port : DEFAULT_PORT;
  const token = options.token ? String(options.token) : '';
  const allowedOrigins = new Set([
    ...DEFAULT_ALLOWED_ORIGINS,
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    ...(Array.isArray(options.allowedOrigins) ? options.allowedOrigins : []),
  ]);

  const controller = options.controller || new ViolettaAutoClickController({
    armed: Boolean(options.armed ?? false),
    requireForeground: options.requireForeground !== false,
    targetPart: options.targetPart || 'button',
    stopFilePath: options.stopFilePath === undefined ? DEFAULT_STOP_FILE : options.stopFilePath,
    clampMarginPx: options.clampMarginPx,
    sink: options.sink,
    onDecision: options.onDecision,
  });

  const onShutdownRequest = typeof options.onShutdownRequest === 'function' ? options.onShutdownRequest : null;

  const server = http.createServer(async (req, res) => {
    const sendJson = (status, body, extraHeaders = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Vary': 'Origin',
        ...extraHeaders,
      });
      res.end(JSON.stringify(body));
    };

    if (!isAllowedHost(req.headers.host)) {
      return sendJson(403, { ok: false, reason: 'forbidden-host' });
    }

    const origin = req.headers.origin;
    const corsHeaders = {};
    if (origin) {
      if (!allowedOrigins.has(origin)) {
        return sendJson(403, { ok: false, reason: 'forbidden-origin' });
      }
      corsHeaders['Access-Control-Allow-Origin'] = origin;
      corsHeaders['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type, X-Violetta-Token';
      corsHeaders['Access-Control-Allow-Private-Network'] = 'true';
      corsHeaders['Access-Control-Max-Age'] = '600';
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...corsHeaders, 'Vary': 'Origin' });
      res.end();
      return;
    }

    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;

    if (token && req.method === 'POST') {
      const provided = String(req.headers['x-violetta-token'] || '');
      if (provided !== token) {
        return sendJson(401, { ok: false, reason: 'invalid-token' }, corsHeaders);
      }
    }

    try {
      if (req.method === 'GET' && (pathname === '/health' || pathname === '/status')) {
        const status = controller.getStatus();
        let windowState = null;
        if (url.searchParams.get('inspect') === '1' && controller.sink?.getWindowState) {
          try { windowState = await controller.sink.getWindowState(); } catch (e) { windowState = { error: e.message }; }
        }
        return sendJson(200, {
          ok: true,
          helper: 'violetta-auto-click',
          ...status,
          ...(windowState ? { windowState } : {}),
        }, corsHeaders);
      }

      if (req.method === 'POST' && pathname === '/arm') {
        const body = await readJsonBody(req);
        const wantArm = Boolean(body.armed);
        if (wantArm && controller.isStopFlagActive()) {
          controller.setArmed(false);
          return sendJson(409, {
            ok: false,
            armed: false,
            reason: 'stop-flag-active',
            stopFilePath: controller.stopFilePath,
          }, corsHeaders);
        }
        const armed = controller.setArmed(wantArm);
        return sendJson(200, { ok: true, armed, status: controller.getStatus() }, corsHeaders);
      }

      if (req.method === 'POST' && pathname === '/violetta/event') {
        const body = await readJsonBody(req);
        const result = await controller.handleChoiceEvent(body);
        return sendJson(200, { ok: true, armed: controller.armed, ...result }, corsHeaders);
      }

      if (req.method === 'POST' && pathname === '/click') {
        const body = await readJsonBody(req);
        const result = await controller.clickDirect(body);
        return sendJson(200, { ok: true, armed: controller.armed, ...result }, corsHeaders);
      }

      if (req.method === 'POST' && pathname === '/reset') {
        const body = await readJsonBody(req);
        controller.resetSession(body.sessionId);
        return sendJson(200, { ok: true, armed: controller.armed }, corsHeaders);
      }

      if (req.method === 'POST' && pathname === '/stop') {
        const body = await readJsonBody(req);
        controller.setArmed(false);
        sendJson(200, { ok: true, armed: false, stopping: Boolean(body.shutdown) }, corsHeaders);
        if (body.shutdown && onShutdownRequest) {
          setImmediate(() => onShutdownRequest());
        }
        return;
      }

      return sendJson(404, { ok: false, reason: 'not-found' }, corsHeaders);
    } catch (error) {
      return sendJson(error.status || 500, {
        ok: false,
        reason: error.status ? 'bad-request' : 'internal-error',
        error: error.message,
      }, corsHeaders);
    }
  });

  return { server, controller };
}

function parseCliArgs(argv) {
  const opts = {
    port: Number(process.env.VIOLETTA_HELPER_PORT) || DEFAULT_PORT,
    armed: false,
    requireForeground: true,
    windowTitle: 'MapleStory',
    processName: 'MapleStory',
    targetPart: 'button',
    stopFilePath: DEFAULT_STOP_FILE,
    holdMs: 15,
    token: process.env.VIOLETTA_HELPER_TOKEN || '',
    allowedOrigins: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--arm') opts.armed = true;
    else if (a === '--allow-background') opts.requireForeground = false;
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === '--window' && argv[i + 1]) opts.windowTitle = argv[++i];
    else if (a === '--process' && argv[i + 1]) opts.processName = argv[++i];
    else if (a === '--target' && argv[i + 1]) opts.targetPart = argv[++i];
    else if (a === '--stop-file' && argv[i + 1]) opts.stopFilePath = path.resolve(argv[++i]);
    else if (a === '--hold-ms' && argv[i + 1]) opts.holdMs = Number(argv[++i]);
    else if (a === '--token' && argv[i + 1]) opts.token = argv[++i];
    else if (a === '--allow-origin' && argv[i + 1]) opts.allowedOrigins.push(argv[++i]);
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const sink = new Win32InputSink({
    windowTitle: opts.windowTitle,
    processName: opts.processName,
    holdMs: opts.holdMs,
  });

  const stamp = () => new Date().toLocaleTimeString('ko-KR', { hour12: false });
  let closing = false;
  let rl = null;
  let server = null;

  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log(`[${stamp()}] 도우미를 종료합니다...`);
    try { rl?.close(); } catch { /* ignore */ }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await sink.close();
    process.exit(0);
  };

  const created = createHelperServer({
    ...opts,
    sink,
    onShutdownRequest: shutdown,
    onDecision: (entry) => {
      if (entry.stage === 'choice') {
        if (entry.clicked) {
          console.log(
            `[${stamp()}] 클릭 완료: 선택 ${entry.round} · ${entry.slot}번 → (${entry.coords.x}, ${entry.coords.y})` +
            `${entry.clamped ? ' [클램프]' : ''} · 지연 ${entry.latencyMs}ms (주입 ${entry.injectMs}ms)`
          );
        } else {
          console.log(
            `[${stamp()}] 클릭 보류: 선택 ${entry.round} · ${entry.slot ? entry.slot + '번' : '판단 어려움'} · 사유=${entry.reason}`
          );
        }
      }
    },
  });
  server = created.server;
  const { controller } = created;

  console.log(`[${stamp()}] Windows Win32 입력 드라이버 초기화 중...`);
  try {
    const info = await sink.start();
    console.log(`[${stamp()}] Win32 드라이버 준비 완료 (SendInput INPUT=${info.inputStructSize}B)`);
  } catch (err) {
    console.error(`[${stamp()}] Win32 드라이버 시작 실패:`, err.message);
    process.exit(1);
  }

  server.on('error', (err) => {
    console.error(`[${stamp()}] 서버 오류:`, err.message);
    void shutdown();
  });

  server.listen(opts.port, '127.0.0.1', () => {
    console.log('============================================================');
    console.log(`화장한 비올레타 자동 클릭 로컬 도우미: http://127.0.0.1:${opts.port}`);
    console.log(`자동 클릭 상태: ${controller.armed ? 'ON (무장됨)' : 'OFF (기본 꺼짐)'}`);
    console.log(`대상 창: title~="${opts.windowTitle}", process~="${opts.processName}", 포그라운드 필수=${opts.requireForeground ? '예' : '아니오'}`);
    console.log(`클릭 대상: ${opts.targetPart === 'sprite' ? '캐릭터 중앙' : '활성 청록 선택 버튼 중앙'}`);
    console.log(`긴급 중지 파일: ${opts.stopFilePath} (이 파일이 있으면 자동 클릭 즉시 차단)`);
    console.log('긴급 중지 키: Pause/Break 키를 누르고 있으면 클릭 즉시 차단·해제');
    console.log('콘솔 명령: on (켜기) | off (끄기) | status (상태) | quit (종료)');
    console.log('============================================================');
  });

  if (process.stdin.isTTY) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'helper> ' });
    rl.prompt();
    rl.on('line', async (line) => {
      const cmd = line.trim().toLowerCase();
      if (cmd === 'on' || cmd === 'arm') {
        if (controller.isStopFlagActive()) {
          console.log(`중지 파일(${controller.stopFilePath})이 존재해 켤 수 없습니다. 파일을 삭제한 뒤 다시 시도하세요.`);
        } else {
          controller.setArmed(true);
          console.log('자동 클릭: ON (확정 슬롯 감지 시 1회 클릭)');
        }
      } else if (cmd === 'off' || cmd === 'disarm') {
        controller.setArmed(false);
        console.log('자동 클릭: OFF (감지·텔레그램만 유지)');
      } else if (cmd === 'status') {
        const win = await sink.getWindowState().catch((e) => ({ error: e.message }));
        console.log(JSON.stringify({ ...controller.getStatus(), windowState: win }, null, 2));
      } else if (cmd === 'quit' || cmd === 'exit') {
        await shutdown();
        return;
      } else if (cmd) {
        console.log('사용 가능한 명령: on | off | status | quit');
      }
      rl.prompt();
    });
  }

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

if (require.main === module) {
  void runCli();
}

module.exports = { createHelperServer, parseCliArgs, DEFAULT_PORT, DEFAULT_STOP_FILE, DEFAULT_ALLOWED_ORIGINS };
