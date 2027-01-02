import { bindPopupReview } from './popup-review.js?v=20261215-2';
import { pickRegion } from './region-picker.js?v=20261103-zoom';
import { LABELS, BUFFS, KEY, loadConfig, saveConfig, ExperienceTracker, ExperienceRest, REST_AFTER, AlertGate } from './state.js?v=20261231-cooldown';
import { WorkerPool, cropVideo } from './workers.js?v=20261103-rows';
import { composeRuneStatus } from './rune-status.js?v=20261209-review1';
import { RuneCooldownTracker, grabRegion, readRuneCooldown, evidenceAround, cooldownText } from './rune-cooldown.js?v=20261231-1';

const config = loadConfig(window.storageManager?.loadConfig());
const root = document.getElementById('monitor-toolbox');
const pool = new WorkerPool();
const gate = new AlertGate();
const exp = new ExperienceTracker();
const expRest = new ExperienceRest();
const runeCooldown = new RuneCooldownTracker();
const statuses = {}, hits = new Map(), errors = new Map();
let generation = 0, streaming = false, lastRune = 0, lastLegacyRune = 0;
const soundPresets = [['chime','맑은 벨'],['rune','룬 아르페지오'],['beep','삐삐'],['siren','사이렌'],['bell','딩동'],['harp','하프']];
const soundFiles = await fetch(new URL('./sounds.json', import.meta.url)).then(r => r.json()).catch(() => []);
const colors = { rune: '#e569b9', popup: '#f5b568', buff: '#6ee0ab', exp: '#7dbdfb' };
const icons = { rune: '◆', popup: '!', buff: '✦', exp: '↗' };
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

function persist() {
  try { saveConfig(config); }
  catch { document.getElementById('monitor-feedback').textContent = '설정 저장 공간이 부족합니다.'; }
}

// 룬은 기존·정밀 두 경로의 상태를 따로 보관해 합성한다(rune-status.js 참조).
const runeSources = { precision: null, legacy: null, notice: '' };
function resetRuneSources() { runeSources.precision = null; runeSources.legacy = null; runeSources.notice = ''; }
function renderRune() {
  const rune = config.items.rune;
  const state = composeRuneStatus({ enabled: rune.enabled, mode: rune.mode, ...runeSources });
  statuses.rune = state.text;
  const element = root.querySelector('[data-status="rune"]');
  if (!element) return state;
  if (element.textContent !== state.text) {
    element.textContent = state.text;
    element.title = state.text;
  }
  const className = state.detected ? 'status-pill detected' : state.live ? 'status-pill active' : '';
  if (element.className !== className) element.className = className;
  return state;
}
function setRuneSource(source, value) {
  runeSources[source] = value;
  runeSources.notice = '';
  renderRune();
}

// 휴식 중 표시. 작은 창(PIP)은 window.experienceRestText를 읽는다.
function showRest(resting) {
  const text = resting ? '😴 경험치 휴식 중' : '';
  if ((window.experienceRestText || '') === text) return;
  window.experienceRestText = text;
  const box = document.getElementById('experience-rest');
  if (box) {
    box.textContent = text && text + ' · 다시 오르면 바로 풀려요';
    box.hidden = !text;
  }
}
function resetExperience() {
  exp.reset();
  expRest.reset();
  showRest(false);
}
function setStatus(key, message) {
  if (key === 'rune') {
    runeSources.notice = message;
    renderRune();
    return;
  }
  statuses[key] = message;
  const element = root.querySelector(`[data-status="${key}"]`);
  if (element && element.textContent !== message) {
    element.textContent = message;
    element.title = message;
  }
}

function rules(key, item) {
  if (key === 'popup') return '<span class="monitor-muted">팝업 7종 자동 감지</span>';
  if (key === 'rune') {
    return `<select aria-label="룬 감지 방식" data-field="mode">
      ${[['combined','기존 + 정밀'],['precision','정밀 모델'],['legacy','기존 감지']].map(([id,label]) =>
        `<option value="${id}" ${item.mode===id?'selected':''}>${label}</option>`).join('')}
    </select>
    <label title="화면 오른쪽 위 룬 재사용 대기 아이콘의 남은 시간을 읽어 알려줘요."><input type="checkbox" data-field="cooldown" ${item.cooldown?'checked':''}> 재사용 10·5·3·1분 전 알림</label>
    <span class="monitor-muted" data-rune-cooldown></span>`;
  }
  if (key === 'exp') return `<label><input aria-label="경험치 무변동 기준 초" type="number" min="3" max="300" data-field="stall" value="${esc(item.stall)}">초 정체 · 5번이면 휴식</label>`;
  return `<label><input aria-label="버프 종료 전 알림 초" type="number" min="0" max="120" data-field="lead" value="${esc(item.lead)}">초 전</label>
    <details class="buff-groups">
      <summary>버프 <span data-group-count>${item.groups.length}</span>종</summary>
      <div class="buff-choices">${BUFFS.map(buff =>
        `<label><input type="checkbox" data-group="${buff.id}" ${item.groups.includes(buff.id)?'checked':''}> ${buff.name}</label>`).join('')}
      </div>
    </details>`;
}

function render() {
  const previousPopupStatus = document.getElementById('popup-status-pill')?.textContent;
  const options = [...soundPresets, ...soundFiles.map(file => ['file:'+file, file.replace(/\.m4a$/,'')]),
    ...config.customSounds.map(sound => [sound.id, sound.name])];
  root.innerHTML = `
    <div class="monitor-list" aria-label="감시 항목">
      ${Object.entries(LABELS).map(([key, label]) => {
        const item = config.items[key];
        const status = item.enabled
          ? (key === 'popup' ? previousPopupStatus : statuses[key]) || '화면 공유 대기'
          : '감시 꺼짐';
        return `<section class="monitor-row" data-monitor="${key}" data-enabled="${Boolean(item.enabled)}" aria-label="${label}" style="--monitor-accent:${colors[key]}">
          <div class="monitor-identity">
            <span class="monitor-symbol" aria-hidden="true">${icons[key]}</span>
            <div><h3>${label}</h3><p role="status" ${key === 'rune' || key === 'popup' ? `id="${key}-status-pill"` : ''} data-status="${key}">${esc(status)}</p></div>
          </div>
          <div class="monitor-rules">${rules(key,item)}</div>
          <div class="monitor-region">
            ${key === 'popup' ? '<span class="monitor-muted">전체 화면</span>' : `<button type="button" class="btn btn-secondary" data-roi title="${label} 영역 드래그 지정">영역 지정</button>`}
          </div>
          <div class="monitor-audio">
            <select aria-label="${label} 알림음" data-field="sound">
              ${options.map(([id, title]) => `<option value="${esc(id)}" ${item.sound===id?'selected':''}>${esc(title)}</option>`).join('')}
            </select>
            <input type="range" aria-label="${label} 볼륨" min="0" max="100" value="${esc(item.volume)}" data-field="volume">
            <output aria-hidden="true">${esc(item.volume)}%</output>
            <button type="button" class="btn btn-secondary" data-test aria-label="${label} 소리 듣기" title="소리 듣기">▶</button>
          </div>
          <div class="monitor-delivery">
            ${key === 'popup' ? '' : `<select aria-label="${label} 반복 알림" data-field="repeat">
              ${[0,3,5,10,30,60].map(seconds => `<option value="${seconds}" ${Number(item.repeat)===seconds?'selected':''}>${seconds?seconds+'초 반복':'한 번만'}</option>`).join('')}
            </select>`}
            <label><input type="checkbox" data-field="telegram" ${item.telegram?'checked':''}> 텔레그램</label>
          </div>
          <label class="switch monitor-switch">
            <input type="checkbox" role="switch" aria-label="${label} 감시" data-field="enabled" ${item.enabled?'checked':''}>
            <span class="slider"></span>
          </label>
        </section>`;
      }).join('')}
    </div>
    <footer class="monitor-footer">
      <label class="btn btn-secondary">내 알림음 추가<input type="file" accept="audio/*" data-upload hidden></label>
      <button type="button" class="btn btn-secondary" data-backup>감시 설정 백업</button>
      <label class="btn btn-secondary">감시 설정 복원<input type="file" accept="application/json" data-restore hidden></label>
      <span id="monitor-feedback" role="status"></span>
    </footer>`;
  renderRune();
}

function play(item, key) {
  const volume = Math.max(0, Math.min(1, Number(item.volume)/100));
  if (!volume) return;
  const url = item.sound.startsWith('file:')
    ? new URL('../../precise/runtime/sounds/'+encodeURIComponent(item.sound.slice(5)), import.meta.url).href
    : config.customSounds.find(sound => sound.id === item.sound)?.data;
  if (url) {
    const audio = new Audio(url);
    audio.volume = volume;
    audio.play().catch(() => setStatus(key, '소리 듣기를 눌러 재생을 허용해주세요.'));
    return () => audio.pause();
  } else {
    const notifier = window.audioNotifier;
    const saved = notifier.volume;
    notifier.volume = volume;
    try { return notifier.playSoundPreset(item.sound); }
    finally { notifier.volume = saved; }
  }
}

function notify(key, message, item, options) {
  let delivery;
  const popupEvent = key === 'popup' && !options?.test ? ensurePopupEvent(item) : null;
  if (key === 'popup' && !options?.test) {
    // 이미 미확인 알람이 활성화된 동안 후속 프레임이 와도 사진·반복 루프를 중복으로 띄우지 않는다.
    if (popupEvent.duplicate) return;
  }
  if (options?.telegram !== false) {
    const notifier = window.telegramNotifier;
    const evidence = popupEvent
      ? { ...options?.evidence, popupEventId: popupEvent.eventId }
      : options?.evidence;
    delivery = item.telegram
      ? (options?.test ? notifier?.sendAlert(message, key)
        : notifier?.sendDetectionPhoto(message, options?.category || key, {
          video:captureManager.videoEl, roi:item.roi, ...evidence,
        }))
      : notifier?.report({ ok: false, skipped: true, message: LABELS[key] + ' 텔레그램 알림이 꺼져 있습니다.' });
  }
  if (key === 'popup' && !options?.test) startPopupAlarm(item, popupEvent);
  else play(item, key);
  window.audioNotifier.presentAlert(message);
  return delivery;
}

// Keep the alarm independent of frame delivery and the detector's event lock.
const POPUP_REPEAT_MS = 1000;
let popupInterval, silencePopup, activePopupAlarm = null;
let popupTelegramTimer = null, popupTelegramInFlight = false, popupTelegramBackoffUntil = 0;
let popupTelegramErrorCount = 0;
const violettaQueue = [];
let violettaInFlight = 0, violettaRetryTimer = null, violettaBackoffUntil = 0, violettaPriorityUntil = 0;
const variantQueue = [];
let variantInFlight = 0, variantRetryTimer = null, variantBackoffUntil = 0, variantPriorityUntil = 0;
const acknowledge = window.document?.getElementById('popup-ack');
acknowledge?.addEventListener('click', stopPopupAlarm);

function createPopupEventId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 16);
  } catch { /* fallback below */ }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function bindPopupAckCallback() {
  const notifier = window.telegramNotifier;
  if (!notifier) return;
  notifier.onPopupAck = eventId => {
    if (!activePopupAlarm || eventId !== activePopupAlarm.eventId) return false;
    stopPopupAlarm();
    return true;
  };
}
bindPopupAckCallback();

function ensurePopupEvent() {
  if (activePopupAlarm) return { ...activePopupAlarm, duplicate: true };
  const event = { eventId: createPopupEventId(), startedAt: Date.now(), count: 0 };
  activePopupAlarm = event;
  return { ...event, duplicate: false };
}

function stopPopupTelegramLoop() {
  if (popupTelegramTimer != null) clearTimeout(popupTelegramTimer);
  popupTelegramTimer = null;
  popupTelegramInFlight = false;
  popupTelegramBackoffUntil = 0;
  popupTelegramErrorCount = 0;
  window.telegramNotifier?.setPopupPolling?.(false);
}

function stopPopupAlarm() {
  activePopupAlarm = null;
  if (popupInterval != null) clearInterval(popupInterval);
  popupInterval = null;
  silencePopup?.();
  silencePopup = null;
  stopPopupTelegramLoop();
  if (acknowledge) acknowledge.hidden = true;
}

function canSendVioletta() {
  const popup = config.items.popup;
  return Boolean(popup.enabled && popup.telegram && captureManager.isStreaming);
}

function clearViolettaQueue() {
  violettaQueue.length = 0;
  if (violettaRetryTimer != null) clearTimeout(violettaRetryTimer);
  violettaRetryTimer = null;
  violettaBackoffUntil = 0;
  violettaPriorityUntil = 0;
}

function scheduleViolettaFlush(delayMs) {
  if (violettaRetryTimer != null) clearTimeout(violettaRetryTimer);
  violettaRetryTimer = setTimeout(() => {
    violettaRetryTimer = null;
    void flushViolettaQueue();
  }, Math.max(0, delayMs));
}

function queueViolettaRetry(text, delayMs) {
  if (!canSendVioletta()) { clearViolettaQueue(); return; }
  if (!violettaQueue.some(item => item.text === text)) {
    violettaQueue.unshift({ text, retry: true });
  }
  scheduleViolettaFlush(delayMs);
}

async function dispatchViolettaMessage(text, retry = false) {
  if (!canSendVioletta()) { clearViolettaQueue(); return; }
  const notifier = window.telegramNotifier;
  if (!notifier) { clearViolettaQueue(); return; }
  violettaInFlight++;
  violettaPriorityUntil = Math.max(violettaPriorityUntil, Date.now() + POPUP_REPEAT_MS);
  try {
    const result = notifier.sendPriorityText
      ? await notifier.sendPriorityText(text, { retry })
      : await notifier.send(text);
    if (result?.errorCode === 429) {
      const retryMs = Math.max(1000, Math.ceil((Number(result.retryAfter) || 1) * 1000));
      violettaBackoffUntil = Math.max(violettaBackoffUntil, Date.now() + retryMs);
      violettaPriorityUntil = Math.max(violettaPriorityUntil, violettaBackoffUntil + POPUP_REPEAT_MS);
      queueViolettaRetry(text, Math.max(0, violettaBackoffUntil - Date.now()));
      return;
    }
    if (!result?.ok && result?.errorCode >= 500) {
      violettaBackoffUntil = Math.max(violettaBackoffUntil, Date.now() + 2000);
      queueViolettaRetry(text, 2000);
      return;
    }
  } catch {
    queueViolettaRetry(text, 1000);
  } finally {
    violettaInFlight = Math.max(0, violettaInFlight - 1);
  }
  if (violettaQueue.length && canSendVioletta() && Date.now() >= violettaBackoffUntil) {
    void flushViolettaQueue();
  }
}

function flushViolettaQueue() {
  if (!violettaQueue.length) return;
  if (!canSendVioletta()) { clearViolettaQueue(); return; }
  const waitMs = violettaBackoffUntil - Date.now();
  if (waitMs > 0) { scheduleViolettaFlush(waitMs); return; }
  while (violettaQueue.length && Date.now() >= violettaBackoffUntil) {
    const entry = violettaQueue.shift();
    void dispatchViolettaMessage(entry.text, entry.retry);
  }
}

function enqueueViolettaSend(text) {
  if (!canSendVioletta()) return;
  const now = Date.now();
  // Immediately preempt any scheduled 1s popup repeat ping in this slot.
  violettaPriorityUntil = Math.max(violettaPriorityUntil, now + POPUP_REPEAT_MS);
  if (now < violettaBackoffUntil) {
    if (!violettaQueue.some(item => item.text === text)) {
      const entry = { text, retry: false };
      if (String(text).includes('선택 ')) violettaQueue.unshift(entry);
      else violettaQueue.push(entry);
    }
    scheduleViolettaFlush(violettaBackoffUntil - now);
    return;
  }
  // Not in 429 backoff: invoke sendPriorityText -> fetch(sendMessage) synchronously
  // in the same event-loop tick without setTimeout or waiting on prior HTTP calls.
  void dispatchViolettaMessage(text, false);
}

function clearVariantQueue() {
  variantQueue.length = 0;
  if (variantRetryTimer != null) clearTimeout(variantRetryTimer);
  variantRetryTimer = null;
  variantBackoffUntil = 0;
  variantPriorityUntil = 0;
}

function scheduleVariantFlush(delayMs) {
  if (variantRetryTimer != null) clearTimeout(variantRetryTimer);
  variantRetryTimer = setTimeout(() => {
    variantRetryTimer = null;
    void flushVariantQueue();
  }, Math.max(0, delayMs));
}

function queueVariantRetry(entry, delayMs) {
  if (!canSendVioletta()) { clearVariantQueue(); return; }
  if (!variantQueue.some(item => item.dedupeKey === entry.dedupeKey)) {
    variantQueue.push({ ...entry, retry: true });
  }
  scheduleVariantFlush(delayMs);
}

async function dispatchVariantAlert(entry) {
  if (!canSendVioletta()) { clearVariantQueue(); return; }
  const notifier = window.telegramNotifier;
  if (!notifier) { clearVariantQueue(); return; }
  variantInFlight++;
  variantPriorityUntil = Math.max(variantPriorityUntil, Date.now() + POPUP_REPEAT_MS);
  try {
    const result = notifier.sendVariantPhoto
      ? await notifier.sendVariantPhoto(entry.caption, entry.photo, {
          dedupeKey: entry.dedupeKey,
          popupEventId: entry.popupEventId,
          retry: entry.retry,
        })
      : await notifier.send(entry.caption);
    if (result?.errorCode === 429) {
      const retryMs = Math.max(1000, Math.ceil((Number(result.retryAfter) || 1) * 1000));
      variantBackoffUntil = Math.max(variantBackoffUntil, Date.now() + retryMs);
      variantPriorityUntil = Math.max(variantPriorityUntil, variantBackoffUntil + POPUP_REPEAT_MS);
      queueVariantRetry(entry, Math.max(0, variantBackoffUntil - Date.now()));
      return;
    }
    if (!result?.ok && result?.errorCode >= 500) {
      variantBackoffUntil = Math.max(variantBackoffUntil, Date.now() + 2000);
      queueVariantRetry(entry, 2000);
      return;
    }
  } catch {
    queueVariantRetry(entry, 1000);
  } finally {
    variantInFlight = Math.max(0, variantInFlight - 1);
  }
  if (variantQueue.length && canSendVioletta() && Date.now() >= variantBackoffUntil) {
    void flushVariantQueue();
  }
}

function flushVariantQueue() {
  if (!variantQueue.length) return;
  if (!canSendVioletta()) { clearVariantQueue(); return; }
  if (violettaQueue.length > 0 || violettaInFlight > 0) {
    scheduleVariantFlush(250);
    return;
  }
  const waitMs = Math.max(variantBackoffUntil, violettaBackoffUntil) - Date.now();
  if (waitMs > 0) { scheduleVariantFlush(waitMs); return; }
  while (variantQueue.length && Date.now() >= Math.max(variantBackoffUntil, violettaBackoffUntil)) {
    const entry = variantQueue.shift();
    void dispatchVariantAlert(entry);
  }
}

function enqueueVariantAlert(event, photo = null) {
  const popup = config.items.popup;
  if (!popup?.enabled || !captureManager.isStreaming || !event) return;
  const popupEvent = ensurePopupEvent();
  if (!popupEvent.duplicate) {
    startPopupAlarm(popup, popupEvent);
    window.audioNotifier?.presentAlert?.(event.alertText);
  }
  if (typeof setStatus === 'function' && event.alertText) {
    setStatus('popup', event.alertText);
  }
  if (!popup.telegram) return;

  const caption = typeof window.lieDetectorVariants?.formatVariantCaption === 'function'
    ? window.lieDetectorVariants.formatVariantCaption(event)
    : String(event.alertText || '🚨 거짓말탐지기 감지');
  const entry = {
    dedupeKey: event.eventId || (event.variant + ':' + (event.detectedAt || Date.now())),
    popupEventId: popupEvent.eventId,
    caption,
    photo,
    retry: false,
  };
  const now = Date.now();
  // Yield 1s generic repeat ping slot so variant photo/caption lands first.
  variantPriorityUntil = Math.max(variantPriorityUntil, now + POPUP_REPEAT_MS);
  // Respect Violetta priority & any active 429 backoff.
  const backoffUntil = Math.max(variantBackoffUntil, violettaBackoffUntil);
  if (violettaQueue.length > 0 || violettaInFlight > 0 || now < backoffUntil) {
    if (!variantQueue.some(item => item.dedupeKey === entry.dedupeKey)) {
      variantQueue.push(entry);
    }
    scheduleVariantFlush(Math.max(200, backoffUntil - now));
    return;
  }
  void dispatchVariantAlert(entry);
}

function schedulePopupTelegramTick(event, delayMs) {
  if (activePopupAlarm?.eventId !== event.eventId) return;
  if (popupTelegramTimer != null) clearTimeout(popupTelegramTimer);
  popupTelegramTimer = setTimeout(() => {
    popupTelegramTimer = null;
    void runPopupTelegramTick(event);
  }, Math.max(0, delayMs));
}

async function runPopupTelegramTick(event) {
  if (activePopupAlarm?.eventId !== event.eventId) return;
  const current = config.items.popup;
  if (!current.enabled || !captureManager.isStreaming) { stopPopupAlarm(); return; }
  if (!current.telegram) { stopPopupTelegramLoop(); return; }
  const notifier = window.telegramNotifier;
  if (!notifier?.sendPopupRepeat) { stopPopupTelegramLoop(); return; }

  // 비올레타 번호 메시지 또는 전 유형 거탐 알림이 대기·전송 중이거나 같은 1초 슬롯에 방금 보냈으면 반복 핑을 건너뛴다.
  if (violettaQueue.length > 0 || violettaInFlight > 0 || Date.now() <= violettaPriorityUntil
      || variantQueue.length > 0 || variantInFlight > 0 || Date.now() <= variantPriorityUntil) {
    if (violettaQueue.length > 0) void flushViolettaQueue();
    else if (variantQueue.length > 0) void flushVariantQueue();
    schedulePopupTelegramTick(event, POPUP_REPEAT_MS);
    return;
  }
  const backoffLeft = popupTelegramBackoffUntil - Date.now();
  if (backoffLeft > 0) {
    schedulePopupTelegramTick(event, backoffLeft);
    return;
  }
  if (popupTelegramInFlight) {
    schedulePopupTelegramTick(event, POPUP_REPEAT_MS);
    return;
  }

  popupTelegramInFlight = true;
  const started = Date.now();
  const elapsedSec = Math.max(1, Math.round((started - event.startedAt) / 1000));
  const text = `🚨 거탐 감지! 확인 버튼을 눌러 알람을 끄세요 (${elapsedSec}초 경과)`;
  let nextDelay = POPUP_REPEAT_MS;
  try {
    const result = await notifier.sendPopupRepeat(text, event.eventId);
    if (activePopupAlarm?.eventId !== event.eventId) return;
    if (result?.reason === 'disabled') {
      stopPopupTelegramLoop();
      return;
    }
    if (result?.errorCode === 429) {
      popupTelegramErrorCount++;
      const retryMs = Math.max(1000, Math.ceil((Number(result.retryAfter) || 1) * 1000));
      popupTelegramBackoffUntil = Date.now() + retryMs;
      nextDelay = retryMs;
    } else if (!result?.ok && (result?.errorCode === 401 || result?.errorCode === 403 || result?.errorCode === 404)) {
      stopPopupTelegramLoop();
      return;
    } else if (!result?.ok) {
      popupTelegramErrorCount++;
      nextDelay = result?.errorCode >= 500 ? 2000 : Math.min(5000, POPUP_REPEAT_MS * Math.min(popupTelegramErrorCount, 3));
    } else {
      popupTelegramErrorCount = 0;
      const spent = Date.now() - started;
      nextDelay = Math.max(500, POPUP_REPEAT_MS - spent);
    }
  } catch {
    if (activePopupAlarm?.eventId !== event.eventId) return;
    popupTelegramErrorCount++;
    nextDelay = Math.min(5000, POPUP_REPEAT_MS * Math.min(popupTelegramErrorCount, 3));
  } finally {
    popupTelegramInFlight = false;
  }
  if (violettaQueue.length > 0 && canSendVioletta()) {
    void flushViolettaQueue();
  }
  if (activePopupAlarm?.eventId === event.eventId && config.items.popup.enabled && config.items.popup.telegram && captureManager.isStreaming) {
    schedulePopupTelegramTick(event, nextDelay);
  }
}

function startPopupAlarm(item, event) {
  if (popupInterval != null || popupTelegramTimer != null) return;
  const active = activePopupAlarm || event || { eventId: createPopupEventId(), startedAt: Date.now(), count: 0 };
  activePopupAlarm = active;
  bindPopupAckCallback();
  if (acknowledge) acknowledge.hidden = false;
  const ring = () => {
    const current = config.items.popup;
    if (!current.enabled || !captureManager.isStreaming) return stopPopupAlarm();
    silencePopup?.();
    silencePopup = play(current, 'popup');
  };
  silencePopup = play(item, 'popup');
  if (acknowledge) popupInterval = setInterval(ring, POPUP_REPEAT_MS);
  if (item.telegram && window.telegramNotifier?.sendPopupRepeat) {
    window.telegramNotifier.setPopupPolling?.(true);
    schedulePopupTelegramTick(active, POPUP_REPEAT_MS);
  }
}

function emit(id, text, item, evidence) {
  if (!gate.accept(id, true, Date.now(), Number(item.repeat))) return;
  const key = id.split(':')[0];
  notify(key, text, item, {evidence});
  setStatus(key, text);
}

function stable(id, active) {
  const n = active ? (hits.get(id) || 0) + 1 : 0;
  hits.set(id, n);
  return n >= 2;
}

function synchronize() {
  if (!config.items.popup.enabled) {
    stopPopupAlarm();
    clearVariantQueue();
    window.violetta?.stop();
    window.lieDetectorVariants?.stop?.();
  }
  const rune = config.items.rune;
  document.getElementById('toggle-rune-detection').checked = rune.enabled && rune.mode !== 'precision';
  document.getElementById('toggle-popup-detection').checked = config.items.popup.enabled;
  const capture = window.screenCaptureManager;
  capture.runeRoi = { ...rune.roi };
  capture.drawOverlay();
}

root.addEventListener('input', event => {
  if (event.target.dataset.field === 'volume') {
    event.target.nextElementSibling.value = event.target.value + '%';
  }
});

root.addEventListener('change', async event => {
  const control = event.target;
  const row = control.closest('[data-monitor]');
  if (row) {
    const key = row.dataset.monitor;
    const item = config.items[key];
    const field = control.dataset.field;
    if (field) {
      let value = control.type === 'checkbox' ? control.checked : control.value;
      if (control.type === 'number' || control.type === 'range') {
        value = Math.max(Number(control.min), Math.min(Number(control.max), Number(value)));
        control.value = value;
      }
      item[field] = value;
      if (field === 'enabled') {
        row.dataset.enabled = String(value);
        setStatus(key, value ? (window.screenCaptureManager.isStreaming ? '감시 중' : '화면 공유 대기') : '감시 꺼짐');
      }
    } else if (control.dataset.group) {
      const groups = row.querySelectorAll('[data-group]:checked');
      item.groups = [...groups].map(input => input.dataset.group);
      row.querySelector('[data-group-count]').textContent = item.groups.length;
    }
    if (key === 'popup' && field === 'telegram' && !value) {
      stopPopupTelegramLoop();
      clearViolettaQueue();
      clearVariantQueue();
    }
    if (!['volume','sound','telegram','repeat','cooldown'].includes(field)) {
      if (key === 'rune') {
        // 모드·영역이 바뀌면 이전 경로의 감지 상태가 남지 않게 한다. 안내 문구는 유지한다.
        runeSources.precision = null;
        runeSources.legacy = null;
        renderRune();
      }
      generation++;
      errors.clear();
      hits.clear();
      gate.reset();
      resetExperience();
      synchronize();
    }
    persist();
  }

  if (control.hasAttribute('data-upload') && control.files[0]) {
    const file = control.files[0];
    if (file.size > 1500000) {
      document.getElementById('monitor-feedback').textContent = '음원은 1.5MB 이하로 선택해주세요.';
      return;
    }
    const data = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });
    config.customSounds.push({id:'custom:'+Date.now(), name:file.name, data});
    render();
    synchronize();
    persist();
  }
  if (control.hasAttribute('data-restore') && control.files[0]) {
    try {
      const restored = JSON.parse(await control.files[0].text());
      if (restored.version === 1 && restored.items && typeof restored.items === 'object') {
        saveConfig(restored);
        if (restored.common) {
          const legacy = window.storageManager.loadConfig();
          for (const key of ['ttsVoice', 'visualFlash']) {
            if (typeof restored.common[key] === 'boolean') legacy[key] = restored.common[key];
          }
          window.storageManager.saveConfig(legacy);
        }
      } else if (restored.runeRoi && typeof restored.ttsVoice === 'boolean') {
        const legacy = window.storageManager.importConfig(JSON.stringify(restored));
        if (!legacy) throw Error();
        const roi = legacy.runeRoi;
        if ([roi.x,roi.y,roi.w,roi.h].every(Number.isFinite)) config.items.rune.roi = roi;
        config.items.popup.sound = legacy.customSounds?.popup || 'siren';
        if (Number.isFinite(legacy.volume)) config.items.popup.volume = legacy.volume;
        saveConfig(config);
      } else {
        throw Error();
      }
      location.reload();
    } catch {
      document.getElementById('monitor-feedback').textContent = '올바른 감시 설정 파일을 선택해주세요.';
    }
  }
});

root.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const key = button.closest('[data-monitor]')?.dataset.monitor;
  if (button.hasAttribute('data-test')) play(config.items[key], key);
  if (button.hasAttribute('data-roi')) selectRegion(key);
  if (button.hasAttribute('data-backup')) {
    const link = document.createElement('a');
    const {ttsVoice, visualFlash} = window.storageManager.loadConfig();
    const backup = {...config, common:{ttsVoice, visualFlash}};
    link.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], {type:'application/json'}));
    link.download = 'maple-monitor-settings.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
});

function selectRegion(key) {
  const capture = window.screenCaptureManager;
  if (!capture?.isStreaming || !capture.videoEl?.videoWidth || capture.videoEl.readyState < 2) {
    setStatus(key, '먼저 게임 창을 공유해주세요.');
    return;
  }
  const hints = {
    rune: '미니맵 안쪽을 드래그하세요.',
    buff: '버프 아이콘과 남은 시간이 표시되는 곳을 드래그하세요.',
    exp: '하단의 현재 경험치 숫자와 퍼센트를 함께 드래그하세요.',
  };
  pickRegion(capture.videoEl, {
    label: LABELS[key], color: colors[key], initial: config.items[key].roi, hint: hints[key],
    onSave(roi) {
      config.items[key].roi = roi;
      generation++;
      resetExperience();
      gate.reset();
      persist();
      synchronize();
    },
  });
}
// 룬 재사용 대기 시간. 룬 감지와 따로 2초마다 오른쪽 위만 읽고, 실패해도 다른 감시는 그대로 돈다.
let cooldownAt = 0, cooldownBox = null;
function showCooldown(text) {
  const element = root.querySelector('[data-rune-cooldown]');
  if (element && element.textContent !== text) element.textContent = text;
}
function resetCooldown(text = '') {
  runeCooldown.reset();
  cooldownAt = 0;
  cooldownBox = null;
  showCooldown(text);
}
function checkRuneCooldown(video) {
  const item = config.items.rune, now = Date.now();
  if (!item.enabled || !item.cooldown) { resetCooldown(); return; }
  if (now - cooldownAt < 2000) return;
  cooldownAt = now;
  try {
    const image = grabRegion(video), reading = readRuneCooldown(image, cooldownBox);
    if (reading) cooldownBox = reading.box;
    const state = runeCooldown.observe(reading, now);
    showCooldown(cooldownText(state));
    for (const minute of state.alerts) {
      notify('rune', '룬을 다시 쓸 수 있을 때까지 ' + minute + '분 남았어요.', item,
        { category: 'runeCooldown', evidence: { imageData: evidenceAround(image, reading?.box), sampledAt: now,
          cooldown: { minute, remaining: state.remaining, reading } } });
    }
  } catch (error) { showCooldown('재사용 시간 읽기 오류 · ' + error.message); }
}
async function analyze(key,video,epoch){const item=config.items[key];if(!item.enabled)return;const capture=cropVideo(video,item.roi);const now=Date.now();let result;
 if(key==='rune'){if(item.mode==='legacy')return;result=await pool.call(key,{type:'detect-v15',...capture,context:{engine:'v15',frameId:'native:'+now,sampledAt:now,roi:capture.roi,sourceSize:capture.sourceSize}});if(epoch!==generation||!window.screenCaptureManager?.isStreaming)return;const active=result.result?.objects?.length>0;setRuneSource('precision',{active,text:active?'룬 발견':'정밀 미니맵 감시 중'});if(stable('rune-model',active)){lastRune=now;emit('rune','미니맵에서 룬이 감지됐어요.',item,{imageData:capture.imageData,sampledAt:now,runeBoxes:result.result.objects.map(o=>o.roiBox)});}else if(!active&&now-Math.max(lastRune,lastLegacyRune)>5000)gate.reset('rune');}
 if(key==='buff'){if(!item.groups.length){setStatus(key,'감시할 버프 그룹을 선택해주세요.');return;}result=await pool.call(key,{type:'process',imageData:capture.imageData,sourceSize:{width:capture.imageData.width,height:capture.imageData.height},activeGroups:item.groups,buffSlotInputMode:'croppedRoi',sampledAt:now});if(epoch!==generation||!window.screenCaptureManager?.isStreaming)return;const rows=result.bestByGroup||[];let found=0;for(const row of Array.isArray(rows)?rows:Object.values(rows)){if(!row.accepted||!item.groups.includes(row.group))continue;const seconds=row.countdown?.totalSeconds;if(!Number.isFinite(seconds))continue;found++;const id='buff:'+row.group,active=seconds<=item.lead;if(stable(id,active))emit(id,(BUFFS.find(x=>x.id===row.group)?.name||'버프')+' 종료까지 '+seconds+'초',item,{imageData:capture.imageData,sampledAt:now});if(!active)gate.reset(id);}setStatus(key,result.performance?.matcherModelStatus==='loading'?'버프 모델 준비 중':found+'개 버프 시간 인식 · 감시 중');}
 if(key==='exp'){result=await pool.call(key,{type:'process',sourceWidth:video.videoWidth,sourceHeight:video.videoHeight,barStrips:[],candidates:[{label:'manual',regionPixels:capture.roi,imageData:capture.imageData}],includePreview:false});if(epoch!==generation||!window.screenCaptureManager?.isStreaming)return;const state=exp.observe(result.reading,Date.now(),item.stall);const rest=expRest.observe(state,item.stall);showRest(rest.resting);if(!state.stalled)gate.reset('exp');else if(!rest.resting)emit('exp','경험치가 '+state.seconds+'초 동안 오르지 않았어요.',item,{imageData:capture.imageData,sampledAt:now});setStatus(key,rest.resting?'😴 휴식 중 · 오르면 풀려요':state.ready?'경험치 '+state.value+' · '+state.seconds+'초 유지'+(rest.count?' · 정체 '+rest.count+'/'+REST_AFTER+'번':''):'경험치 숫자 판독 대기 · 영역을 확인하세요');}
}
async function tick(){try{const manager=window.screenCaptureManager,video=manager?.videoEl;const live=manager?.isStreaming&&video?.readyState>=2;if(!live){if(streaming){generation++;pool.close();gate.reset();resetExperience();hits.clear();resetRuneSources();resetCooldown();for(const key in LABELS)setStatus(key,config.items[key].enabled?'화면 공유 대기':'감시 꺼짐');}streaming=false;return;}streaming=true;checkRuneCooldown(video);const epoch=generation;for(const key of ['rune','buff','exp']){if(!config.items[key].enabled){setStatus(key,'감시 꺼짐');continue;}if(Date.now()<(errors.get(key)||0))continue;try{await analyze(key,video,epoch);}catch(error){errors.set(key,Date.now()+10000);setStatus(key,'감지 오류 · '+error.message);}if(epoch!==generation)break;}}finally{setTimeout(tick,500);}}
const captureManager = window.screenCaptureManager;
const popupRecording = bindPopupReview(document.getElementById('popup-recording'), captureManager,
  () => config.items.popup.enabled);
captureManager.getMonitorRegions = () => Object.entries(config.items)
  .filter(([, item]) => item.enabled && item.roi)
  .map(([key, item]) => ({ roi: item.roi, color: colors[key], label: LABELS[key] }));

document.body.classList.add('native-monitors-ready');
render();
synchronize();

const originalNotify = window.audioNotifier.notify.bind(window.audioNotifier);
window.audioNotifier.notify = (message, category, options) => {
  if (category === 'rune') {
    const rune = config.items.rune;
    if (rune.enabled && rune.mode !== 'precision') {
      if (Date.now()-lastLegacyRune>6000 && Date.now()-lastRune>6000) gate.reset('rune');
      lastLegacyRune = Date.now();
      emit('rune', message, rune, options?.evidence);
    }
  } else if (category === 'popup') {
    const popup = config.items.popup;
    if (!popup.enabled) return;
    if (!options?.test && activePopupAlarm) return;
    if (!options?.repeat) {
      // 안내창 숫자는 감지한 순간의 화면에서 먼저 읽는다. 못 읽어도 알림은 그대로 보낸다.
      const countdown = window.popupCountdown?.begin(captureManager.videoEl, options?.evidence);
      const evidence = popupRecording.record(captureManager.mediaStream, captureManager.videoEl, options?.evidence);
      options = {...options, evidence:{...(evidence || options?.evidence), countdown}};
    }
    notify('popup', message, popup, options);
  } else {
    return originalNotify(message, category, options);
  }
};

if (window.violetta) window.violetta.send = text => {
  const popup = config.items.popup;
  if (popup.enabled && popup.telegram && captureManager.isStreaming) {
    if (typeof enqueueViolettaSend === 'function') enqueueViolettaSend(text);
    else window.telegramNotifier?.send(text);
  }
};

const originalStop = captureManager.stopCapture.bind(captureManager);
captureManager.stopCapture = () => {
  stopPopupAlarm();
  clearViolettaQueue();
  clearVariantQueue();
  window.violetta?.stop();
  window.lieDetectorVariants?.stop?.();
  popupRecording.stop();
  window.popupCountdown?.stop();
  generation++;
  pool.close();
  gate.reset();
  resetExperience();
  hits.clear();
  resetRuneSources();
  resetCooldown();
  return originalStop();
};
if (window.lieDetectorVariants) {
  window.lieDetectorVariants.send = (event, photo) => enqueueVariantAlert(event, photo);
}
window.addEventListener('pagehide', () => { stopPopupAlarm(); clearViolettaQueue(); clearVariantQueue(); pool.close(); });
window.mapleNativeMonitors = {
  config, pool, analyze,
  enableTelegramAlerts() {
    for (const item of Object.values(config.items)) item.telegram = true;
    persist();
    render();
    synchronize();
  },
  async testTelegramAlerts() {
    const results = [];
    // 텔레그램 전송기는 같은 문구를 3초 동안 중복 전송하지 않는다. 테스트를 연달아 누르면
    // 메시지 없는 skipped 결과가 실패로 표시되므로 실행마다 구분 문구를 붙인다.
    const run = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    for (const [key, label] of Object.entries(LABELS)) {
      const result = await notify(key, '[모의 감지 테스트 ' + run + '] ' + label + ' 자동 전송 경로 확인', config.items[key], {test:true});
      const message = result?.message || (result?.skipped ? label + ' 알림을 이미 전송 중입니다.' : undefined);
      results.push({ key, ok: result?.ok === true, message });
    }
    return results;
  },
  stop: () => { generation++; pool.close(); },
  getStatuses: () => ({...statuses}),
  resetSettings: () => localStorage.removeItem(KEY),
};
// app.js의 기존 룬 감지 콜백이 같은 상태 요소를 직접 덮어쓰지 않고 이 경로로 합성되게 한다.
window.mapleRuneStatus = {
  legacy(text, detected) {
    if (config.items.rune.mode === 'precision') return true;
    setRuneSource('legacy', { text: String(text || ''), detected: Boolean(detected) });
    return true;
  },
};
window.dispatchEvent(new Event('maple-monitors-ready'));
tick();
