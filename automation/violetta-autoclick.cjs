'use strict';

const fs = require('node:fs');
const { Session, locate, possibleHeader, slots: VIOLETTA_SLOTS } = require('../js/violetta.js');

const REF_WIDTH = 420;
const REF_HEIGHT = 300;
const SLOTS = Array.isArray(VIOLETTA_SLOTS) ? VIOLETTA_SLOTS : [65, 162, 259, 356];
// Enabled cyan "선택" buttons live at y=248..280 (core teal band y=250..276) in the 420x300 crop.
const TARGET_Y = Object.freeze({
  button: 263,
  sprite: 175,
});

function isValidSlot(slot) {
  return Number.isInteger(slot) && slot >= 1 && slot <= SLOTS.length;
}

function isValidBox(box) {
  return Boolean(
    box &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.w) &&
    Number.isFinite(box.h) &&
    box.w > 0 &&
    box.h > 0
  );
}

/**
 * Compute normalized (0..1) click coordinates within the captured frame for a Violetta slot (1..4).
 */
function computeSlotNormalizedPoint(box, slot, targetPart = 'button') {
  if (!isValidSlot(slot) || !isValidBox(box)) return null;
  const cropX = SLOTS[slot - 1];
  const cropY = Number.isFinite(targetPart)
    ? targetPart
    : (TARGET_Y[targetPart] ?? TARGET_Y.button);
  return {
    nx: box.x + (cropX / REF_WIDTH) * box.w,
    ny: box.y + (cropY / REF_HEIGHT) * box.h,
    cropX,
    cropY,
    targetPart: typeof targetPart === 'string' ? targetPart : 'custom',
  };
}

function normalizeRect(rect) {
  if (!rect) return null;
  const left = Number(rect.left);
  const top = Number(rect.top);
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

function intersectRects(a, b) {
  const ra = normalizeRect(a);
  const rb = normalizeRect(b);
  if (ra && !rb) return ra;
  if (!ra && rb) return rb;
  if (!ra && !rb) return null;
  const left = Math.max(ra.left, rb.left);
  const top = Math.max(ra.top, rb.top);
  const right = Math.min(ra.left + ra.width, rb.left + rb.width);
  const bottom = Math.min(ra.top + ra.height, rb.top + rb.height);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Clamp a screen coordinate into the allowed rectangle (inclusive pixel range [left, left+width-1]).
 */
function clampPointToRect(x, y, rect, margin = 0) {
  const r = normalizeRect(rect);
  if (!r || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const padX = Math.max(0, Math.min(Math.floor((r.width - 1) / 2), Math.floor(margin)));
  const padY = Math.max(0, Math.min(Math.floor((r.height - 1) / 2), Math.floor(margin)));
  const minX = Math.ceil(r.left) + padX;
  const maxX = Math.floor(r.left + r.width - 1) - padX;
  const minY = Math.ceil(r.top) + padY;
  const maxY = Math.floor(r.top + r.height - 1) - padY;
  const roundedX = Math.round(x);
  const roundedY = Math.round(y);
  const clampedX = Math.max(minX, Math.min(maxX, roundedX));
  const clampedY = Math.max(minY, Math.min(maxY, roundedY));
  return {
    x: clampedX,
    y: clampedY,
    requestedX: roundedX,
    requestedY: roundedY,
    clamped: clampedX !== roundedX || clampedY !== roundedY,
    bounds: { minX, maxX, minY, maxY },
  };
}

/**
 * Safe Violetta auto-click controller.
 * - Default OFF (armed = false).
 * - Only clicks on confirmed `choice` stage with integer slot 1..4.
 * - Never clicks during intro, mix, final, or ambiguous/hold decisions.
 * - Strictly 1 click per (sessionId, round).
 * - Checks stop-flag file, emergency key, desktop lock, window minimized, foreground, and clamps coords.
 */
class ViolettaAutoClickController {
  constructor(options = {}) {
    this.armed = Boolean(options.armed ?? false);
    this.requireForeground = options.requireForeground !== false;
    this.targetPart = options.targetPart || 'button';
    this.stopFilePath = options.stopFilePath || null;
    this.clampMarginPx = Number.isFinite(options.clampMarginPx) ? options.clampMarginPx : 1;
    this.maxHistory = Number.isFinite(options.maxHistory) ? options.maxHistory : 50;
    this.now = typeof options.now === 'function' ? options.now : () => performance.now();
    this.wallNow = typeof options.wallNow === 'function' ? options.wallNow : () => Date.now();
    this.sink = options.sink || null;
    this.onDecision = typeof options.onDecision === 'function' ? options.onDecision : null;
    this.clickedRounds = new Set();
    this.history = [];
    this.stats = {
      events: 0,
      clicks: 0,
      holds: 0,
      skipped: 0,
      clamped: 0,
      errors: 0,
      latenciesMs: [],
    };
  }

  setArmed(value) {
    this.armed = Boolean(value);
    return this.armed;
  }

  isStopFlagActive() {
    if (!this.stopFilePath) return false;
    try {
      return fs.existsSync(this.stopFilePath);
    } catch {
      return false;
    }
  }

  resetSession(sessionId) {
    if (sessionId == null) {
      this.clickedRounds.clear();
      return;
    }
    const prefix = String(sessionId) + ':';
    for (const key of this.clickedRounds) {
      if (key.startsWith(prefix)) this.clickedRounds.delete(key);
    }
  }

  record(entry) {
    this.history.push(entry);
    if (this.history.length > this.maxHistory) this.history.shift();
    if (this.onDecision) {
      try { this.onDecision(entry); } catch { /* observer error must not disrupt clicking */ }
    }
    return entry;
  }

  getStatus() {
    const latencies = this.stats.latenciesMs;
    const meanLatencyMs = latencies.length
      ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(3))
      : null;
    const maxLatencyMs = latencies.length ? Number(Math.max(...latencies).toFixed(3)) : null;
    return {
      armed: this.armed,
      requireForeground: this.requireForeground,
      targetPart: this.targetPart,
      stopFilePath: this.stopFilePath,
      stopFlagActive: this.isStopFlagActive(),
      stats: {
        events: this.stats.events,
        clicks: this.stats.clicks,
        holds: this.stats.holds,
        skipped: this.stats.skipped,
        clamped: this.stats.clamped,
        errors: this.stats.errors,
        meanLatencyMs,
        maxLatencyMs,
      },
      lastEvent: this.history.at(-1) || null,
      history: this.history.slice(-10),
    };
  }

  async handleChoiceEvent(event) {
    const receivedAt = this.now();
    const detectedAt = Number.isFinite(event?.detectedAt) ? event.detectedAt : receivedAt;
    this.stats.events++;

    const base = {
      at: this.wallNow(),
      sessionId: event?.sessionId ?? 'default',
      stage: event?.stage ?? null,
      round: event?.round ?? null,
      slot: event?.slot ?? null,
      clicked: false,
      clamped: false,
      reason: null,
      coords: null,
      latencyMs: null,
    };

    if (event?.stage !== 'choice') {
      this.stats.skipped++;
      return this.record({ ...base, reason: 'non-choice-stage' });
    }

    if (!isValidSlot(event?.slot)) {
      this.stats.holds++;
      return this.record({ ...base, reason: 'ambiguous-hold' });
    }

    const roundKey = `${base.sessionId}:${event.round ?? 'single'}`;
    if (this.clickedRounds.has(roundKey)) {
      this.stats.skipped++;
      return this.record({ ...base, reason: 'duplicate-round' });
    }

    if (!this.armed) {
      this.stats.skipped++;
      return this.record({ ...base, reason: 'disarmed' });
    }

    if (this.isStopFlagActive()) {
      this.armed = false;
      this.stats.skipped++;
      return this.record({ ...base, reason: 'stop-flag-active' });
    }

    if (!this.sink) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'no-input-sink' });
    }

    let point = null;
    if (event?.point && Number.isFinite(event.point.nx) && Number.isFinite(event.point.ny)) {
      point = { nx: event.point.nx, ny: event.point.ny };
    } else if (isValidBox(event?.box)) {
      point = computeSlotNormalizedPoint(event.box, event.slot, this.targetPart);
    }

    if (!point && !(Number.isFinite(event?.x) && Number.isFinite(event?.y))) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'missing-coordinates' });
    }

    // Reserve this round immediately before any async I/O to prevent concurrent duplicate clicks.
    this.clickedRounds.add(roundKey);

    try {
      const clickResult = await this.injectPoint({
        nx: point?.nx,
        ny: point?.ny,
        x: event?.x,
        y: event?.y,
        detectedAt,
        receivedAt,
        meta: { sessionId: base.sessionId, round: base.round, slot: base.slot },
      });

      if (!clickResult.clicked) {
        // Release round lock only if it failed before click injection? Keep locked if already attempted;
        // if blocked because window wasn't focused, keep locked for this round so we don't spam clicks
        // on stale frames, unless explicitly allowed.
        this.stats.skipped++;
        return this.record({ ...base, ...clickResult });
      }

      this.stats.clicks++;
      if (clickResult.clamped) this.stats.clamped++;
      if (Number.isFinite(clickResult.latencyMs)) {
        this.stats.latenciesMs.push(clickResult.latencyMs);
      }
      return this.record({ ...base, ...clickResult });
    } catch (error) {
      this.stats.errors++;
      return this.record({
        ...base,
        clicked: false,
        reason: 'sink-error',
        error: error?.message || String(error),
      });
    }
  }

  /**
   * Direct coordinate click (normalized nx/ny inside target window OR absolute screen x/y),
   * obeying armed, stop-flag, desktop-lock, minimized, foreground, and bounds clamping.
   */
  async clickDirect(request = {}) {
    const receivedAt = this.now();
    const detectedAt = Number.isFinite(request.detectedAt) ? request.detectedAt : receivedAt;
    const base = {
      at: this.wallNow(),
      stage: 'direct',
      clicked: false,
      clamped: false,
      reason: null,
      coords: null,
      latencyMs: null,
    };

    if (!this.armed) {
      this.stats.skipped++;
      return this.record({ ...base, reason: 'disarmed' });
    }
    if (this.isStopFlagActive()) {
      this.armed = false;
      this.stats.skipped++;
      return this.record({ ...base, reason: 'stop-flag-active' });
    }
    if (!this.sink) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'no-input-sink' });
    }

    const hasNorm = request.nx !== undefined || request.ny !== undefined;
    const hasAbs = request.x !== undefined || request.y !== undefined;
    if (hasNorm && (!Number.isFinite(request.nx) || !Number.isFinite(request.ny))) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'invalid-coords' });
    }
    if (!hasNorm && (!hasAbs || !Number.isFinite(request.x) || !Number.isFinite(request.y))) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'invalid-coords' });
    }

    try {
      const res = await this.injectPoint({
        nx: hasNorm ? request.nx : undefined,
        ny: hasNorm ? request.ny : undefined,
        x: !hasNorm ? request.x : undefined,
        y: !hasNorm ? request.y : undefined,
        detectedAt,
        receivedAt,
        meta: { direct: true },
      });
      if (res.clicked) {
        this.stats.clicks++;
        if (res.clamped) this.stats.clamped++;
        if (Number.isFinite(res.latencyMs)) this.stats.latenciesMs.push(res.latencyMs);
      } else {
        this.stats.skipped++;
      }
      return this.record({ ...base, ...res });
    } catch (error) {
      this.stats.errors++;
      return this.record({ ...base, reason: 'sink-error', error: error?.message || String(error) });
    }
  }

  async injectPoint({ nx, ny, x, y, detectedAt, receivedAt, meta }) {
    const state = await this.sink.getWindowState();
    if (!state) return { clicked: false, reason: 'window-state-unavailable' };
    if (state.emergencyKeyPressed) {
      this.armed = false;
      return { clicked: false, reason: 'emergency-key-pressed' };
    }
    if (state.desktopLocked) {
      return { clicked: false, reason: 'desktop-locked' };
    }
    if (!state.found) {
      return { clicked: false, reason: 'window-not-found' };
    }
    if (state.minimized) {
      return { clicked: false, reason: 'window-minimized' };
    }
    if (this.requireForeground && !state.foreground) {
      return { clicked: false, reason: 'window-not-foreground' };
    }

    const clientRect = normalizeRect(state.clientRect);
    const virtualScreen = normalizeRect(state.virtualScreen);
    const allowedRect = intersectRects(clientRect, virtualScreen);
    if (!allowedRect) {
      return { clicked: false, reason: 'invalid-window-bounds' };
    }

    let rawX;
    let rawY;
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (!clientRect) return { clicked: false, reason: 'missing-client-rect' };
      rawX = clientRect.left + nx * clientRect.width;
      rawY = clientRect.top + ny * clientRect.height;
    } else if (Number.isFinite(x) && Number.isFinite(y)) {
      rawX = x;
      rawY = y;
    } else {
      return { clicked: false, reason: 'invalid-coords' };
    }

    const clamped = clampPointToRect(rawX, rawY, allowedRect, this.clampMarginPx);
    if (!clamped) {
      return { clicked: false, reason: 'clamp-failed' };
    }

    const beforeInject = this.now();
    const sinkResult = await this.sink.click(clamped.x, clamped.y, {
      virtualScreen: virtualScreen || allowedRect,
      clientRect,
      meta,
    });
    const afterInject = this.now();

    if (sinkResult && sinkResult.ok === false) {
      return {
        clicked: false,
        clamped: clamped.clamped,
        coords: { x: clamped.x, y: clamped.y, requestedX: clamped.requestedX, requestedY: clamped.requestedY },
        reason: sinkResult.reason || 'click-rejected',
      };
    }

    const latencyMs = Number(Math.max(0, afterInject - detectedAt).toFixed(3));
    const injectMs = Number(Math.max(0, afterInject - beforeInject).toFixed(3));
    const dispatchMs = Number(Math.max(0, beforeInject - receivedAt).toFixed(3));

    return {
      clicked: true,
      clamped: clamped.clamped,
      reason: 'clicked',
      coords: {
        x: clamped.x,
        y: clamped.y,
        requestedX: clamped.requestedX,
        requestedY: clamped.requestedY,
      },
      latencyMs,
      injectMs,
      dispatchMs,
    };
  }
}

/**
 * Local end-to-end detector + auto-click runner reusing js/violetta.js directly.
 * Processes frames sequentially (from recorded video, local capture, or tests),
 * fires auto-click immediately on the first confirmed choice frame, and keeps
 * Telegram / alert callback running for every choice & final event.
 */
class ViolettaAutoClickRunner {
  constructor({ controller, onAlert, now = () => performance.now() } = {}) {
    if (!controller) throw new Error('controller is required');
    this.controller = controller;
    this.onAlert = typeof onAlert === 'function' ? onAlert : null;
    this.now = now;
    this.sessionSeq = 0;
    this.session = null;
    this.sessionId = null;
    this.box = null;
    this.misses = 0;
    this.pendingActions = [];
  }

  reset() {
    this.session = null;
    this.sessionId = null;
    this.box = null;
    this.misses = 0;
  }

  ensureSession(time) {
    if (this.session) return this.session;
    const sessionId = `local-${++this.sessionSeq}`;
    this.sessionId = sessionId;
    this.session = new Session((stage, slot, round, eventTime) => {
      const detectedAt = this.now();
      const box = this.box ? { ...this.box } : null;
      const decision = stage === 'choice' ? this.session?.decision ?? null : null;
      const point = slot && box ? computeSlotNormalizedPoint(box, slot, this.controller.targetPart) : null;

      // Always keep alert / Telegram notification path running (confirmed or held).
      if (this.onAlert) {
        this.onAlert({ stage, slot, round, sessionId, frameTime: eventTime, box, decision });
      }

      if (stage === 'choice') {
        const p = this.controller.handleChoiceEvent({
          stage,
          slot,
          round,
          sessionId,
          box,
          point,
          decision,
          detectedAt,
        });
        this.pendingActions.push(p);
      }
    });
    this.session.last = time;
    return this.session;
  }

  /**
   * Feed a full-frame preview (e.g. 480x270) + crop provider, OR feed a pre-cropped 420x300 frame
   * with a known normalized `box`.
   */
  stepCrop(crop420x300, frameTime, box = { x: 0, y: 0, w: 1, h: 1 }) {
    this.box = box;
    const session = this.ensureSession(frameTime);
    const res = session.step(crop420x300, frameTime);
    if (!res) {
      if (++this.misses >= 5) {
        this.box = null;
        this.misses = 0;
      }
      return null;
    }
    this.misses = 0;
    return res;
  }

  stepFullFrame(previewFrame, cropFromBox, frameTime, { scanEvery = 1, frameIndex = 0 } = {}) {
    if (this.session && frameTime - this.session.last > 3500) {
      this.session.finish(frameTime);
      this.reset();
    }
    if (!this.box) {
      if (frameIndex % scanEvery !== 0) return null;
      if (!possibleHeader(previewFrame)) return null;
      const found = locate(previewFrame);
      if (!found) return null;
      this.box = found;
    }
    const crop = cropFromBox(this.box);
    return this.stepCrop(crop, frameTime, this.box);
  }

  async finish(frameTime) {
    if (this.session) this.session.finish(frameTime);
    const results = await Promise.all(this.pendingActions);
    this.pendingActions = [];
    return results;
  }

  async flush() {
    const results = await Promise.all(this.pendingActions);
    this.pendingActions = [];
    return results;
  }
}

module.exports = {
  REF_WIDTH,
  REF_HEIGHT,
  SLOTS,
  TARGET_Y,
  isValidSlot,
  isValidBox,
  computeSlotNormalizedPoint,
  normalizeRect,
  intersectRects,
  clampPointToRect,
  ViolettaAutoClickController,
  ViolettaAutoClickRunner,
};
