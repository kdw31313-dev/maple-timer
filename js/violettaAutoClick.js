// Browser bridge to the optional local Violetta auto-click helper (default OFF).
// Telegram alerts remain handled independently by js/monitors/main.js.
(() => {
  const DEFAULT_HELPER_URL = 'http://127.0.0.1:8767';

  function createBridge(options = {}) {
    const helperUrl = String(options.helperUrl || DEFAULT_HELPER_URL).replace(/\/+$/, '');
    const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const now = options.now || (() => performance.now());
    const token = options.token ? String(options.token) : '';
    const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};

    let enabled = false;
    const dispatchedRounds = new Set();

    function headers() {
      const h = { 'Content-Type': 'application/json' };
      if (token) h['X-Violetta-Token'] = token;
      return h;
    }

    async function setEnabled(next) {
      const want = Boolean(next);
      if (!want) {
        enabled = false;
        dispatchedRounds.clear();
        onStatus({ enabled: false, text: '꺼짐 · 자동 클릭 비활성화 (텔레그램 알림 유지)' });
        if (fetchImpl) {
          fetchImpl(helperUrl + '/arm', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ armed: false }),
            keepalive: true,
          }).catch(() => {});
        }
        return { ok: true, enabled: false };
      }

      if (!fetchImpl) {
        enabled = false;
        onStatus({ enabled: false, text: '오류 · 브라우저 fetch를 사용할 수 없습니다.' });
        return { ok: false, enabled: false, reason: 'no-fetch' };
      }

      try {
        const res = await fetchImpl(helperUrl + '/arm', {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ armed: true }),
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.armed) {
          enabled = false;
          const reason = data.reason || ('http-' + res.status);
          const msg = reason === 'stop-flag-active'
            ? '켜기 차단 · 긴급 중지 파일(automation/STOP)을 삭제한 뒤 다시 시도하세요.'
            : '켜기 실패 · 로컬 도우미 응답 오류 (' + reason + ')';
          onStatus({ enabled: false, text: msg, reason });
          return { ok: false, enabled: false, reason };
        }
        enabled = true;
        dispatchedRounds.clear();
        onStatus({ enabled: true, text: '켜짐 · 확정 시 1회 자동 클릭 대기 중 (불확실하면 보류)' });
        return { ok: true, enabled: true };
      } catch {
        enabled = false;
        onStatus({
          enabled: false,
          text: '연결 안 됨 · 먼저 automation/비올레타-자동클릭-도우미.cmd 를 실행하세요.',
          reason: 'helper-unreachable',
        });
        return { ok: false, enabled: false, reason: 'helper-unreachable' };
      }
    }

    async function handleEvent(event) {
      if (!event || event.stage !== 'choice') {
        return { dispatched: false, reason: 'non-choice-stage' };
      }
      if (!Number.isInteger(event.slot) || event.slot < 1 || event.slot > 4) {
        onStatus({
          enabled,
          text: `선택 ${event.round ?? '?'} · 판단 어려움 → 클릭 보류 (텔레그램 알림 유지)`,
          reason: 'ambiguous-hold',
        });
        return { dispatched: false, reason: 'ambiguous-hold' };
      }
      if (!enabled) {
        return { dispatched: false, reason: 'disabled' };
      }
      const roundKey = `${event.sessionId || 'default'}:${event.round ?? 'single'}`;
      if (dispatchedRounds.has(roundKey)) {
        return { dispatched: false, reason: 'duplicate-round' };
      }
      dispatchedRounds.add(roundKey);

      const startedAt = Number.isFinite(event.detectedAt) ? event.detectedAt : now();
      try {
        const res = await fetchImpl(helperUrl + '/violetta/event', {
          method: 'POST',
          headers: headers(),
          keepalive: true,
          body: JSON.stringify({
            stage: event.stage,
            slot: event.slot,
            round: event.round,
            sessionId: event.sessionId,
            box: event.box,
            point: event.point,
            decision: event.decision,
          }),
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2000) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        const roundTripMs = Number(Math.max(0, now() - startedAt).toFixed(1));
        if (data.clicked) {
          onStatus({
            enabled,
            text: `선택 ${event.round} · ${event.slot}번 클릭 완료 (${data.coords?.x}, ${data.coords?.y}) · 왕복 ${roundTripMs}ms`,
            result: data,
            roundTripMs,
          });
        } else {
          if (data.reason === 'stop-flag-active' || data.reason === 'emergency-key-pressed' || data.armed === false) {
            enabled = false;
          }
          onStatus({
            enabled,
            text: `선택 ${event.round} · ${event.slot}번 클릭 보류 (${data.reason || 'blocked'})`,
            result: data,
            roundTripMs,
          });
        }
        return { dispatched: true, roundTripMs, result: data };
      } catch {
        onStatus({
          enabled,
          text: `선택 ${event.round} · ${event.slot}번 도우미 연결 실패 → 텔레그램 알림 유지`,
          reason: 'helper-unreachable',
        });
        return { dispatched: false, reason: 'helper-unreachable' };
      }
    }

    return {
      isEnabled: () => enabled,
      setEnabled,
      handleEvent,
      reset: () => dispatchedRounds.clear(),
    };
  }

  if (typeof module !== 'undefined') {
    module.exports = { createBridge, DEFAULT_HELPER_URL };
    return;
  }

  const toggle = document.getElementById('toggle-violetta-autoclick');
  const stopBtn = document.getElementById('btn-violetta-autoclick-stop');
  const statusEl = document.getElementById('violetta-autoclick-status');

  const bridge = createBridge({
    onStatus({ enabled, text }) {
      if (toggle) toggle.checked = Boolean(enabled);
      if (stopBtn) stopBtn.hidden = !enabled;
      if (statusEl && text) statusEl.textContent = text;
    },
  });

  if (toggle) {
    toggle.checked = false;
    toggle.addEventListener('change', () => {
      void bridge.setEnabled(toggle.checked);
    });
  }
  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      void bridge.setEnabled(false);
    });
  }
  if (window.violetta) {
    window.violetta.onEvent = (event) => {
      void bridge.handleEvent(event);
    };
  }
  window.addEventListener('pagehide', () => {
    if (bridge.isEnabled()) void bridge.setEnabled(false);
  });
  window.violettaAutoClick = bridge;
})();
