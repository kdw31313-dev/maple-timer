'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const BRIDGE_SCRIPT_PATH = path.join(__dirname, 'win32-bridge.ps1');

/**
 * Persistent Windows native input & window-state driver using Win32 SendInput.
 * Spawns one PowerShell process running win32-bridge.ps1 (inline C# compiled once at startup)
 * and communicates over stdio JSON lines for low-latency inspection and click injection.
 */
class Win32InputSink {
  constructor(options = {}) {
    this.windowTitle = options.windowTitle ?? 'MapleStory';
    this.processName = options.processName ?? 'MapleStory';
    this.holdMs = Number.isFinite(options.holdMs) ? options.holdMs : 15;
    // Default emergency stop key: Pause/Break (VK_PAUSE = 0x13). Pass 0 to disable.
    this.emergencyVk = Number.isFinite(options.emergencyVk) ? options.emergencyVk : 0x13;
    this.timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 5000;
    this.scriptPath = options.scriptPath || BRIDGE_SCRIPT_PATH;
    this.proc = null;
    this.rl = null;
    this.readyPromise = null;
    this.nextId = 1;
    this.pending = new Map();
    this.inputStructSize = null;
  }

  start() {
    if (this.readyPromise) return this.readyPromise;
    if (process.platform !== 'win32') {
      return Promise.reject(new Error('Win32InputSink is only supported on Windows.'));
    }

    this.readyPromise = new Promise((resolve, reject) => {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );
      this.proc = proc;
      let stderr = '';
      let settled = false;

      const failAll = (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
        for (const { reject: rej, timer } of this.pending.values()) {
          clearTimeout(timer);
          rej(err);
        }
        this.pending.clear();
        this.proc = null;
        this.readyPromise = null;
      };

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      proc.on('error', (err) => failAll(err));
      proc.on('close', (code) => {
        if (!settled) {
          failAll(new Error(`Win32 bridge exited before ready (code=${code}): ${stderr.trim()}`));
        } else {
          failAll(new Error(`Win32 bridge closed (code=${code})`));
        }
      });

      this.rl = readline.createInterface({ input: proc.stdout });
      this.rl.on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (!settled && msg.ready) {
          settled = true;
          this.inputStructSize = msg.inputStructSize;
          resolve({ ready: true, inputStructSize: msg.inputStructSize });
          return;
        }
        if (msg.id != null && this.pending.has(msg.id)) {
          const { resolve: res, timer } = this.pending.get(msg.id);
          clearTimeout(timer);
          this.pending.delete(msg.id);
          res(msg);
        }
      });
    });

    return this.readyPromise;
  }

  async send(payload) {
    await this.start();
    const id = this.nextId++;
    const message = JSON.stringify({ ...payload, id }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Win32 bridge timeout for op=${payload.op}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(message, 'utf8');
    });
  }

  async ping() {
    return this.send({ op: 'ping' });
  }

  async getWindowState() {
    const res = await this.send({
      op: 'inspect',
      windowTitle: this.windowTitle,
      processName: this.processName,
      emergencyVk: this.emergencyVk,
    });
    if (!res.ok) throw new Error(res.error || res.reason || 'inspect failed');
    return res.state;
  }

  async click(x, y) {
    const res = await this.send({
      op: 'click',
      x: Math.round(x),
      y: Math.round(y),
      holdMs: this.holdMs,
      emergencyVk: this.emergencyVk,
    });
    if (!res.ok) {
      return { ok: false, reason: res.result?.reason || res.reason || 'click-failed', detail: res.result };
    }
    return { ok: true, x: res.result?.x ?? Math.round(x), y: res.result?.y ?? Math.round(y) };
  }

  async captureRegion(rect, outW, outH) {
    const res = await this.send({
      op: 'capture',
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      outW,
      outH,
    });
    if (!res.ok || !res.rgbaBase64) return null;
    const buf = Buffer.from(res.rgbaBase64, 'base64');
    return { width: res.width, height: res.height, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength) };
  }

  async close() {
    if (!this.proc) return;
    try {
      await Promise.race([
        this.send({ op: 'quit' }).catch(() => {}),
        new Promise((r) => setTimeout(r, 500)),
      ]);
    } catch { /* ignore */ }
    try { this.rl?.close(); } catch { /* ignore */ }
    try { this.proc?.kill(); } catch { /* ignore */ }
    this.proc = null;
    this.readyPromise = null;
  }
}

module.exports = { Win32InputSink, BRIDGE_SCRIPT_PATH };
