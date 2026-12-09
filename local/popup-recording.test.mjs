import test from 'node:test';
import assert from 'node:assert/strict';
import { bindPopupRecording } from '../js/monitors/popup-recording.js';

function createFakeDom() {
  const downloads = [];
  const createdCanvases = [];
  let blobResolvers = [];

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = new Map();
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.textContent = '';
      this.className = '';
      this.type = '';
      this.href = '';
      this.download = '';
    }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    remove() {}
    click() {
      if (this.tagName === 'A') {
        downloads.push({ name: this.download, href: this.href });
      }
      this.onclick?.();
    }
  }

  class FakeCanvas extends FakeElement {
    constructor(deferBlob = false) {
      super('canvas');
      this.width = 0;
      this.height = 0;
      this.ops = [];
      this.deferBlob = deferBlob;
    }
    getContext() {
      return {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        drawImage: (...args) => this.ops.push(['drawImage', ...args]),
        putImageData: (...args) => this.ops.push(['putImageData', ...args]),
        fillRect: (...args) => this.ops.push(['fillRect', ...args]),
        fillText: (...args) => this.ops.push(['fillText', ...args]),
        strokeRect: (...args) => this.ops.push(['strokeRect', ...args]),
      };
    }
    toBlob(cb, type = 'image/png') {
      const payload = JSON.stringify({ w: this.width, h: this.height, ops: this.ops.length });
      const blob = new Blob([payload], { type });
      if (this.deferBlob) {
        blobResolvers.push(() => cb(blob));
      } else {
        queueMicrotask(() => cb(blob));
      }
    }
  }

  const toggle = new FakeElement('input');
  const choose = new FakeElement('button');
  const reauthorize = new FakeElement('button');
  const downloadBtn = new FakeElement('button');
  const status = new FakeElement('span');
  const links = new FakeElement('div');
  const previewCanvas = new FakeCanvas(false);
  const preview = new FakeElement('figure');
  preview.hidden = true;
  preview.querySelector = (sel) => (sel === 'canvas' ? previewCanvas : null);

  const panel = {
    querySelector(sel) {
      return {
        '[data-record-enabled]': toggle,
        '[data-record-folder]': choose,
        '[data-record-reauthorize]': reauthorize,
        '[data-record-download]': downloadBtn,
        '[data-record-status]': status,
        '[data-evidence-links]': links,
        '[data-alert-preview]': preview,
      }[sel] || null;
    }
  };

  let deferNewCanvases = false;
  const document = {
    body: new FakeElement('body'),
    createElement(tag) {
      if (tag === 'canvas') {
        const c = new FakeCanvas(deferNewCanvases);
        createdCanvases.push(c);
        return c;
      }
      return new FakeElement(tag);
    }
  };

  return {
    panel, toggle, choose, reauthorize, downloadBtn, status, links, preview, previewCanvas,
    document, downloads, createdCanvases,
    setDeferBlobs(v) { deferNewCanvases = v; },
    flushBlobs() {
      const list = blobResolvers;
      blobResolvers = [];
      for (const fn of list) fn();
    }
  };
}

function installGlobals(dom, { folderHandle = null, recorderFactory } = {}) {
  const storage = new Map([['maple-popup-recording-enabled', 'true']]);
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
  };
  globalThis.indexedDB = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          transaction() {
            const tx = {
              objectStore() {
                return {
                  get() {
                    const r = { result: folderHandle };
                    queueMicrotask(() => tx.oncomplete?.());
                    return r;
                  },
                  put() {
                    const r = {};
                    queueMicrotask(() => tx.oncomplete?.());
                    return r;
                  }
                };
              }
            };
            return tx;
          },
          close() {}
        };
        req.onsuccess?.();
      });
      return req;
    }
  };
  globalThis.document = dom.document;
  globalThis.window = { showDirectoryPicker: async () => folderHandle };
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  };
  globalThis.MediaStream = class MediaStream {
    constructor(tracks) { this.tracks = tracks; }
    getVideoTracks() { return this.tracks; }
  };
  const recorders = [];
  globalThis.MediaRecorder = class FakeRecorder {
    static isTypeSupported() { return true; }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || 'video/webm';
      this.state = 'inactive';
      recorders.push(this);
      recorderFactory?.(this);
    }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['webm-bytes'], { type: 'video/webm' }) });
      this.onstop?.();
    }
  };
  let urlSeq = 0;
  globalThis.URL.createObjectURL = () => `blob:test-${++urlSeq}`;
  globalThis.URL.revokeObjectURL = () => {};
  return { recorders };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

test('pre-alert frames produce a contact sheet PNG and are stripped from JSON metadata', async () => {
  const dom = createFakeDom();
  const written = new Map();
  const folder = {
    name: 'TestFolder',
    async queryPermission() { return 'granted'; },
    async getFileHandle(name) {
      return {
        async createWritable() {
          let buf = null;
          return {
            async write(blob) { buf = blob; },
            async close() { written.set(name, buf); },
            async abort() {}
          };
        }
      };
    }
  };
  const { recorders } = installGlobals(dom, { folderHandle: folder });
  const rec = bindPopupRecording(dom.panel);
  await flush();

  const stream = { getVideoTracks: () => [{ readyState: 'live' }] };
  const video = { readyState: 2, videoWidth: 1920, videoHeight: 1080 };
  const preAlertFrames = [
    {
      capturedAt: Date.now() - 300,
      offsetFromAlertMs: -300,
      frameId: 4,
      verified: true,
      detectedType: '도형 선택형 거짓말 탐지기',
      evidenceKind: 'shape-panel-layout',
      confidence: 0.35,
      width: 4,
      height: 4,
      box: { x: 1, y: 1, width: 2, height: 2 },
      data: new Uint8ClampedArray(4 * 4 * 4)
    }
  ];
  rec.record(stream, video, {
    detectorVersion: '2026-12-09.2',
    type: '도형 선택형 거짓말 탐지기',
    templateEvidence: 'shape-panel-layout',
    normalizedScore: 0.65,
    analysisSize: { width: 240, height: 135 },
    analysisBox: { x: 100, y: 40, width: 60, height: 50 },
    triggerTrail: [{ frameId: 4, verified: true, offsetFromAlertMs: -300 }],
    preAlertFrames
  });

  assert.equal(recorders.length, 1);
  rec.stop();
  await flush();

  const names = [...written.keys()];
  assert.ok(names.some((n) => n.endsWith('.webm')), 'webm saved');
  assert.ok(names.some((n) => n.endsWith('.png') && !n.includes('-prealert')), 'alert png saved');
  assert.ok(names.some((n) => n.endsWith('-prealert.png')), 'pre-alert sheet png saved');
  const jsonName = names.find((n) => n.endsWith('.json'));
  assert.ok(jsonName, 'json metadata saved');

  const meta = JSON.parse(await written.get(jsonName).text());
  assert.equal(meta.alerts.length, 1);
  assert.equal(meta.alerts[0].detectorVersion, '2026-12-09.2');
  assert.equal(meta.alerts[0].templateEvidence, 'shape-panel-layout');
  assert.equal(meta.alerts[0].triggerTrail.length, 1);
  assert.equal('preAlertFrames' in meta.alerts[0], false, 'raw pixel buffers must not be serialized into JSON');
  assert.ok(meta.alerts[0].preAlertSheet.endsWith('-prealert.png'));
  assert.ok(dom.links.children.every((btn) => btn.className.includes('btn-secondary')));
});

test('overlapping alert during async disk save starts a new recording instead of dropping', async () => {
  const dom = createFakeDom();
  let releaseFirstWrite;
  let writeCall = 0;
  const writtenNames = [];
  const folder = {
    name: 'SlowFolder',
    async queryPermission() { return 'granted'; },
    async getFileHandle(name) {
      return {
        async createWritable() {
          return {
            async write() {
              writeCall++;
              if (writeCall === 1) {
                await new Promise((r) => { releaseFirstWrite = r; });
              }
            },
            async close() { writtenNames.push(name); },
            async abort() {}
          };
        }
      };
    }
  };
  const { recorders } = installGlobals(dom, { folderHandle: folder });
  const rec = bindPopupRecording(dom.panel);
  await flush();

  const stream = { getVideoTracks: () => [{ readyState: 'live' }] };
  const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 };

  rec.record(stream, video, { type: '버섯 안내창형 거짓말 탐지기' });
  assert.equal(recorders.length, 1);
  rec.stop();
  await flush();

  // First clip is STILL awaiting disk write, yet a new popup arrives -> must start recorder #2!
  rec.record(stream, video, { type: '도형 선택형 거짓말 탐지기' });
  assert.equal(recorders.length, 2, 'new alert during async save must start a new recording');
  rec.stop();

  releaseFirstWrite();
  await flush();
  await flush();

  const webms = writtenNames.filter((n) => n.endsWith('.webm'));
  assert.equal(webms.length, 2, 'both recordings should finish and save cleanly');
});

test('partial folder failure only falls back to browser download for unsaved files and skips missing analysisSize crash', async () => {
  const dom = createFakeDom();
  let writeAttempt = 0;
  const folder = {
    name: 'PartialFailFolder',
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
    async getFileHandle() {
      return {
        async createWritable() {
          return {
            async write() {
              writeAttempt++;
              if (writeAttempt === 2) {
                const err = new Error('denied');
                err.name = 'NotAllowedError';
                throw err;
              }
            },
            async close() {},
            async abort() {}
          };
        }
      };
    }
  };
  const { recorders } = installGlobals(dom, { folderHandle: folder });
  const rec = bindPopupRecording(dom.panel);
  await flush();

  const stream = { getVideoTracks: () => [{ readyState: 'live' }] };
  const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 };
  // Intentionally pass analysisBox WITHOUT analysisSize -> must not crash or lose snapshot
  rec.record(stream, video, { type: '도형 선택형 거짓말 탐지기', analysisBox: { x: 10, y: 10, width: 20, height: 20 } });
  rec.stop();
  await new Promise((r) => setTimeout(r, 600));

  assert.equal(dom.preview.hidden, false, 'missing analysisSize must not hide preview');
  assert.equal(dom.reauthorize.hidden, false, 'NotAllowedError must expose reauthorize button');
  assert.equal(dom.downloads.some((d) => d.name.endsWith('.webm')), false, 'already-saved webm must not be re-downloaded');
  assert.ok(dom.downloads.some((d) => d.name.endsWith('.png')), 'unsaved png must fall back to download');
  assert.ok(dom.downloads.some((d) => d.name.endsWith('.json')), 'unsaved json must fall back to download');
});

test('deferred snapshots for two alerts in one recording use isolated canvases without clobbering', async () => {
  const dom = createFakeDom();
  dom.setDeferBlobs(true);
  const written = new Map();
  const folder = {
    name: 'IsoFolder',
    async queryPermission() { return 'granted'; },
    async getFileHandle(name) {
      return {
        async createWritable() {
          let buf = null;
          return {
            async write(blob) { buf = blob; },
            async close() { written.set(name, buf); },
            async abort() {}
          };
        }
      };
    }
  };
  installGlobals(dom, { folderHandle: folder });
  const rec = bindPopupRecording(dom.panel);
  await flush();

  const stream = { getVideoTracks: () => [{ readyState: 'live' }] };
  rec.record(stream, { readyState: 2, videoWidth: 1920, videoHeight: 1080 }, { type: '1차' });
  rec.record(stream, { readyState: 2, videoWidth: 1280, videoHeight: 720 }, { type: '2차' });
  rec.stop();
  dom.flushBlobs();
  await flush();

  const pngs = [...written.entries()].filter(([n]) => n.endsWith('.png'));
  assert.equal(pngs.length, 2);
  const firstPayload = JSON.parse(await pngs[0][1].text());
  const secondPayload = JSON.parse(await pngs[1][1].text());
  assert.equal(firstPayload.w, 1920, 'first snapshot canvas must keep its own 1920px dimensions');
  assert.equal(secondPayload.w, 1280, 'second snapshot canvas must keep its own 1280px dimensions');
});
