'use strict';

/**
 * Standalone local Violetta detector + auto-click runner (no browser required).
 * Captures the target MapleStory window directly via Win32 GDI, runs js/violetta.js,
 * injects 1 click via SendInput when armed and confident, and optionally sends Telegram text alerts.
 */
const path = require('node:path');
const readline = require('node:readline');
const { caption } = require('../js/violetta.js');
const { ViolettaAutoClickController, ViolettaAutoClickRunner } = require('./violetta-autoclick.cjs');
const { Win32InputSink } = require('./win32-input.cjs');
const { DEFAULT_STOP_FILE } = require('./helper-server.cjs');

function parseArgs(argv) {
  const opts = {
    armed: false,
    fps: 15,
    requireForeground: true,
    windowTitle: 'MapleStory',
    processName: 'MapleStory',
    targetPart: 'button',
    stopFilePath: DEFAULT_STOP_FILE,
    holdMs: 15,
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--arm') opts.armed = true;
    else if (a === '--allow-background') opts.requireForeground = false;
    else if (a === '--fps' && argv[i + 1]) opts.fps = Math.max(5, Math.min(24, Number(argv[++i]) || 15));
    else if (a === '--window' && argv[i + 1]) opts.windowTitle = argv[++i];
    else if (a === '--process' && argv[i + 1]) opts.processName = argv[++i];
    else if (a === '--target' && argv[i + 1]) opts.targetPart = argv[++i];
    else if (a === '--stop-file' && argv[i + 1]) opts.stopFilePath = path.resolve(argv[++i]);
    else if (a === '--hold-ms' && argv[i + 1]) opts.holdMs = Number(argv[++i]);
    else if (a === '--bot-token' && argv[i + 1]) opts.botToken = argv[++i];
    else if (a === '--chat-id' && argv[i + 1]) opts.chatId = argv[++i];
  }
  return opts;
}

async function sendTelegramText(botToken, chatId, text) {
  if (!botToken || !chatId) return;
  try {
    const body = new URLSearchParams({ chat_id: String(chatId), text: String(text) });
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(10000),
    });
  } catch { /* Telegram failure never blocks local detection */ }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const sink = new Win32InputSink({
    windowTitle: opts.windowTitle,
    processName: opts.processName,
    holdMs: opts.holdMs,
  });

  const stamp = () => new Date().toLocaleTimeString('ko-KR', { hour12: false });
  const controller = new ViolettaAutoClickController({
    armed: opts.armed,
    requireForeground: opts.requireForeground,
    targetPart: opts.targetPart,
    stopFilePath: opts.stopFilePath,
    sink,
    onDecision: (entry) => {
      if (entry.stage === 'choice') {
        if (entry.clicked) {
          console.log(`[${stamp()}] 자동 클릭 완료: 선택 ${entry.round} · ${entry.slot}번 → (${entry.coords.x}, ${entry.coords.y}) · 지연 ${entry.latencyMs}ms`);
        } else {
          console.log(`[${stamp()}] 자동 클릭 보류: 선택 ${entry.round} · ${entry.slot ? entry.slot + '번' : '판단 어려움'} · 사유=${entry.reason}`);
        }
      }
    },
  });

  const runner = new ViolettaAutoClickRunner({
    controller,
    onAlert: ({ stage, slot, round }) => {
      const msg = caption(stage, slot, round);
      console.log(`[${stamp()}] ${msg}`);
      if (opts.botToken && opts.chatId) {
        void sendTelegramText(opts.botToken, opts.chatId, msg);
      }
    },
  });

  await sink.start();
  console.log('============================================================');
  console.log('화장한 비올레타 단독 로컬 감시 + 자동 클릭 모드');
  console.log(`자동 클릭 상태: ${controller.armed ? 'ON (무장됨)' : 'OFF (기본 꺼짐)'} · ${opts.fps}fps`);
  console.log(`대상 창: title~="${opts.windowTitle}", process~="${opts.processName}"`);
  console.log(`긴급 중지 파일: ${opts.stopFilePath}`);
  console.log('콘솔 명령: on | off | status | quit');
  console.log('============================================================');

  let running = true;
  let frameIndex = 0;
  const intervalMs = Math.round(1000 / opts.fps);

  const shutdown = async () => {
    if (!running) return;
    running = false;
    await runner.flush();
    await sink.close();
    process.exit(0);
  };

  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'standalone> ' });
    rl.prompt();
    rl.on('line', (line) => {
      const cmd = line.trim().toLowerCase();
      if (cmd === 'on' || cmd === 'arm') {
        if (controller.isStopFlagActive()) console.log('중지 파일이 있어 켤 수 없습니다.');
        else { controller.setArmed(true); console.log('자동 클릭: ON'); }
      } else if (cmd === 'off' || cmd === 'disarm') {
        controller.setArmed(false);
        console.log('자동 클릭: OFF');
      } else if (cmd === 'status') {
        console.log(JSON.stringify(controller.getStatus(), null, 2));
      } else if (cmd === 'quit' || cmd === 'exit') {
        rl.close();
        void shutdown();
        return;
      }
      rl.prompt();
    });
  }

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  while (running) {
    const tickStart = performance.now();
    try {
      const state = await sink.getWindowState();
      if (state.found && !state.minimized && !state.desktopLocked && state.clientRect) {
        const cr = state.clientRect;
        if (!runner.box) {
          if (frameIndex % 4 === 0) {
            const preview = await sink.captureRegion(cr, 480, 270);
            if (preview) {
              const { possibleHeader, locate } = require('../js/violetta.js');
              if (possibleHeader(preview)) {
                const found = locate(preview);
                if (found) runner.box = found;
              }
            }
          }
        }
        if (runner.box) {
          const b = runner.box;
          const cropRect = {
            left: cr.left + b.x * cr.width,
            top: cr.top + b.y * cr.height,
            width: b.w * cr.width,
            height: b.h * cr.height,
          };
          const crop = await sink.captureRegion(cropRect, 420, 300);
          if (crop) {
            runner.stepCrop(crop, performance.now(), b);
          }
        }
      }
      frameIndex++;
    } catch { /* keep loop alive on transient GDI errors */ }

    const elapsed = performance.now() - tickStart;
    const wait = Math.max(1, intervalMs - elapsed);
    await new Promise((r) => setTimeout(r, wait));
  }
}

if (require.main === module) {
  void main();
}
