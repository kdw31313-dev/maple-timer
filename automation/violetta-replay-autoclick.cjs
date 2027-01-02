'use strict';

/**
 * Offline replay harness for recorded Violetta videos using a MOCK input sink.
 * Never injects real OS mouse input or sends real Telegram messages.
 * Usage: node automation/violetta-replay-autoclick.cjs <video-or-dir> [fps|jitter|drop|offset]
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ViolettaAutoClickController, ViolettaAutoClickRunner } = require('./violetta-autoclick.cjs');

const PATTERNS = {
  offset: [2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58],
  jitter: [0, 4, 9, 12, 18, 22, 30, 35, 39, 44, 48, 54],
  drop: [0, 4, 8, 12, 16, 20, 24, 36, 40, 44, 48, 52, 56],
};

function resizeRgba(src, srcW, srcH, dstW, dstH, box = { x: 0, y: 0, w: 1, h: 1 }) {
  const data = Buffer.alloc(dstW * dstH * 4);
  const a = new Uint32Array(src.buffer, src.byteOffset, src.length / 4);
  const b = new Uint32Array(data.buffer, data.byteOffset, dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const row = srcW * Math.floor(srcH * (box.y + (y + 0.5) * box.h / dstH));
    for (let x = 0; x < dstW; x++) {
      b[y * dstW + x] = a[row + Math.floor(srcW * (box.x + (x + 0.5) * box.w / dstW))];
    }
  }
  return { data, width: dstW, height: dstH };
}

function createMockSink(clientRect = { left: 100, top: 60, width: 1280, height: 720 }) {
  const clicks = [];
  return {
    clicks,
    async getWindowState() {
      return {
        found: true,
        foreground: true,
        minimized: false,
        desktopLocked: false,
        emergencyKeyPressed: false,
        clientRect,
        virtualScreen: { left: 0, top: 0, width: 1920, height: 1080 },
      };
    },
    async click(x, y, info) {
      clicks.push({ x, y, at: performance.now(), meta: info?.meta });
      return { ok: true, x, y };
    },
  };
}

async function replayVideoWithMockSink(videoPath, cadence = '15') {
  const fps = Number(cadence);
  const offsets = PATTERNS[cadence] || (Number.isInteger(60 / fps) && fps > 0 && Array.from({ length: fps }, (_, i) => i * 60 / fps));
  if (!offsets) throw new Error('Use a positive divisor of 60, jitter, drop, or offset');
  const timestamp = (n) => Math.round((Math.floor(n / offsets.length) + offsets[n % offsets.length] / 60) * 1000);

  const sink = createMockSink();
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

  const filter = 'select=' + offsets.map((i) => `eq(mod(n\\,60)\\,${i})`).join('+') + ',scale=1280:720';
  const proc = spawn(
    'ffmpeg',
    ['-loglevel', 'error', '-i', videoPath, '-vf', filter, '-fps_mode', 'passthrough', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const done = new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => (code ? reject(new Error(`ffmpeg exited ${code}`)) : resolve()));
  });

  const frame = Buffer.alloc(1280 * 720 * 4);
  let n = 0;
  let fill = 0;
  for await (const chunk of proc.stdout) {
    for (let offset = 0; offset < chunk.length;) {
      const bytes = chunk.copy(frame, fill, offset);
      fill += bytes;
      offset += bytes;
      if (fill < frame.length) continue;
      fill = 0;
      const time = timestamp(n);
      const preview = !runner.box && n % 4 === 0 ? resizeRgba(frame, 1280, 720, 480, 270) : null;
      runner.stepFullFrame(
        preview || { width: 480, height: 270, data: new Uint8Array(480 * 270 * 4) },
        (box) => resizeRgba(frame, 1280, 720, 420, 300, box),
        time,
        { scanEvery: 4, frameIndex: n }
      );
      n++;
    }
  }
  await done;
  await runner.finish(timestamp(n));

  return {
    file: path.basename(videoPath),
    cadence,
    frames: n,
    alerts,
    clicks: sink.clicks,
    status: controller.getStatus(),
  };
}

if (require.main === module) {
  (async () => {
    const target = process.argv[2];
    const cadence = process.argv[3] || '15';
    if (!target) {
      console.error('Usage: node automation/violetta-replay-autoclick.cjs <video-or-dir> [15|12|10|jitter|drop|offset]');
      process.exit(1);
    }
    const stat = fs.statSync(target);
    const files = stat.isDirectory()
      ? fs.readdirSync(target).filter((f) => /\.(mp4|webm)$/i.test(f)).map((f) => path.join(target, f))
      : [target];
    for (const file of files) {
      const report = await replayVideoWithMockSink(file, cadence);
      console.log(JSON.stringify(report));
    }
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { replayVideoWithMockSink, createMockSink, resizeRgba };
