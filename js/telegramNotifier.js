const TELEGRAM_ALERT_TEMPLATES = {
  rune: { title: '💎 룬 발견', icon: '📍', action: '미니맵에서 룬 위치를 확인하세요.' },
  runeCooldown: { title: '⏰ 룬 재사용 대기', icon: '⏳', action: '시간이 되면 룬을 다시 쓸 수 있어요.' },
  popup: { title: '🚨 거짓말 탐지기', icon: '🖥️', action: '게임 화면의 안내를 바로 확인하세요.' },
  buff: { title: '⏳ 버프 종료 임박', icon: '✨', action: '남은 시간과 재사용 가능 여부를 확인하세요.' },
  exp: { title: '📉 경험치 정체', icon: '📊', action: '사냥이 멈췄는지 게임 화면을 확인하세요.' },
  test: { title: '🔔 알림 전송 테스트', icon: '📬', action: '이 메시지가 도착했다면 텔레그램 연결이 정상입니다.' },
};

function formatTelegramAlert(text, category, now = new Date(), timing = '') {
  const template = Object.hasOwn(TELEGRAM_ALERT_TEMPLATES, category)
    ? TELEGRAM_ALERT_TEMPLATES[category] : { title: '🔔 감지 알림', icon: '📌' };
  const time = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium', hour12: false,
  }).format(now);
  const detail = String(text).replace(/^(?:📍|🚨)\s*\[메이플\]\s*/, '').trim();
  const lines = [template.title, '────────────'];
  // 잠금 화면에서도 보이도록 남은 시간을 설명보다 먼저 적는다.
  if (timing) lines.push(timing);
  if (detail) lines.push(template.icon + ' ' + detail);
  if (template.action) lines.push('👉 ' + template.action);
  lines.push('', '🍁 메이플 사냥 도우미', '🕒 발생 시각 ' + time + ' (한국 시간)');
  return lines.join('\n');
}

function telegramMessageUrl(message) {
  const chatId = /^-100(\d+)$/.exec(String(message?.chat?.id ?? ''))?.[1];
  const messageId = message?.message_id;
  if (!chatId || !Number.isSafeInteger(messageId) || messageId < 1) return undefined;
  const threadId = message.message_thread_id;
  const topic = message.is_topic_message && Number.isSafeInteger(threadId) && threadId > 0
    ? threadId + '/' : '';
  return 'https://t.me/c/' + chatId + '/' + topic + messageId;
}

const POPUP_ACK_PREFIX = 'pack:';
const POPUP_ACK_LABEL = '✅ 확인 (알람 끄기)';
const POPUP_ACK_DONE_TEXT = '✅ 거탐 확인 완료 · 알람을 껐습니다';
const POPUP_ACK_TOAST = '확인 완료 · 알람을 껐습니다';
const POPUP_ACK_STALE_TOAST = '이미 확인되었거나 지난 알람입니다.';

function normalizePopupEventId(eventId) {
  const clean = String(eventId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) return '';
  return clean.slice(0, 64 - POPUP_ACK_PREFIX.length);
}

function popupAckButton(eventId) {
  const clean = normalizePopupEventId(eventId);
  if (!clean) return null;
  return { text: POPUP_ACK_LABEL, callback_data: POPUP_ACK_PREFIX + clean };
}

function popupAckMarkup(eventId) {
  const button = popupAckButton(eventId);
  return button ? { inline_keyboard: [[button]] } : null;
}

// 판정에 필요한 수치만 남긴다. 전체 영상·대화·원본 프레임은 넣지 않는다.
async function attachPopupReview(form, target, evidence) {
  const id = evidence.reviewId || crypto.randomUUID().replaceAll('-', '').slice(0,24);
  const frames = (evidence.triggerTrail || []).filter(f => f.verified && f.box);
  const rows = frames.map(f => {
    const b = f.box, s = f.structure || {};
    const kind = Math.max(0,["other","floating-activation-text","floating-activation-layout","activation-banner","click-instruction-panel","circular-click-game","mushroom-color-layout","shape-panel-layout","blue-panel-layout","number-overlay-layout","floating-activation-tracking"].indexOf(f.structuralEvidence||f.templateEvidence));
    const bands=s.bandCounts||s.clusterCounts||[];
    const row=[f.offsetFromAlertMs,kind,b.x,b.y,b.width,b.height,...Array.from({length:5},(_,i)=>bands[i]),
      s.meanLineGap,s.meanLowerSpan,s.lowerBandUniformity,s.topToLowerCountRatio,s.topSpan,s.horizontalWarmRatio,
      s.edge15,s.edge25,s.blueInteriorRatio,s.purpleInteriorRatio,s.polarityConsistency,s.tintRatio,s.colorScore,s.combinedScore,s.horizontalYellowRatio,s.structuralStrength,f.normalizedScore,
      f.colorEvidence?.dark,f.colorEvidence?.bright,f.colorEvidence?.red,f.colorEvidence?.cyan,f.colorEvidence?.blue,f.colorEvidence?.green,f.colorEvidence?.pink,f.colorEvidence?.yellow,f.colorEvidence?.neutral,f.confidence].map(v=>Number.isFinite(v)?v:null);
    while(row.length>17 && row.at(-1)===null)row.pop();
    return row;
  });
  const caption = form.get('caption').slice(0,260);
  const version = String(evidence.detectorVersion || '').replace(/[^.\d-]/g,'').slice(0,16);
  const prefix = caption + '\n사건 ' + id + '\n';
  const details = () => '감지 근거 ' + version + '\n' + JSON.stringify(rows);
  // 8행·1024자를 넘으면 확정에 쓰이지 않은 화면부터, 그다음 오래된 화면부터 뺀다.
  while (rows.length && (rows.length > 8 || prefix.length + details().length > 1024)) {
    const at = Math.max(0,frames.findIndex((f,i) => !f.confirming && i < frames.length - 1));
    rows.splice(at,1);
    frames.splice(at,1);
  }
  const full = prefix + details();
  form.set('caption',full);
  form.set('caption_entities',JSON.stringify([{type:'expandable_blockquote',offset:prefix.length,length:full.length-prefix.length}]));
  if (target.relayUrl) {
    form.set('reviewId',id);
    return;
  }
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw',encoder.encode(target.botToken),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC',secret,
    encoder.encode('mt1:' + target.chatId + ':' + full)));
  const tag = Array.from(signature.slice(0,12),x => x.toString(16).padStart(2,'0')).join('');
  const buttons = ['실제 거탐','오탐','애매함'].map((text,i) => ({
    text, callback_data:'mt1:' + id + ':' + i + ':' + tag
  }));
  const keyboardRows = [buttons];
  const ackButton = popupAckButton(evidence.popupEventId);
  if (ackButton) keyboardRows.push([ackButton]);
  form.set('reply_markup',JSON.stringify({inline_keyboard:keyboardRows}));
}

// 룬 재사용 시간 사진에는 읽은 시간·센 시간과 수치 근거만 남기고 맞음·오탐 인라인 버튼은 붙이지 않는다.
// 근거: [알린 분, 센 남은 시간(초), 화면에서 읽은 초(분만 보이면 분×60, 못 읽었으면 null), 자리 x, y]
async function attachCooldownReview(form, target, { minute, remaining, reading }) {
  const id = crypto.randomUUID().replaceAll('-', '').slice(0, 24);
  const shown = reading ? reading.seconds ?? reading.minutes * 60 : null;
  const row = [minute, Math.round(remaining / 1000), shown, reading?.box.x ?? null, reading?.box.y ?? null];
  const clock = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const read = !reading ? '지금은 숫자를 못 읽어 마지막 값에서 이어 셈'
    : reading.seconds === undefined ? '화면에서 읽은 값 ' + reading.minutes + '분대' : '화면에서 읽은 값 ' + clock(reading.seconds);
  const caption = form.get('caption').slice(0, 600) + '\n🔎 ' + read + ' · 센 시간 ' + clock(row[1]);
  const full = caption + '\n사건 ' + id + '\n감지 근거 2026-12-31.1\n' + JSON.stringify([row]);
  form.set('caption', full);
}

// 보고 봇 대화로 갈 사본을 중계 서버에 요청한다. 원래 알림과 무관하며 실패해도 조용히 넘어간다.
async function requestReportCopy(target, caption, photo) {
  try {
    const at = String(Date.now()), encoder = new TextEncoder();
    const text = caption.replace(/\r\n?/g, '\n');
    const key = await crypto.subtle.importKey('raw', encoder.encode(target.botToken), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    const sign = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('copy:' + at + ':' + text)));
    const form = new FormData();
    form.set('caption', text);
    form.set('photo', photo, 'maple-detection.jpg');
    form.set('at', at);
    form.set('sign', Array.from(sign, x => x.toString(16).padStart(2,'0')).join(''));
    await fetch('https://maple-timer-telegram.kdw31313.workers.dev/copy', {method:'POST', body:form, mode:'no-cors',
      credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(30000)});
  } catch { /* 원래 알림은 이미 처리했다. */ }
}

// 거탐 사진에서 확대 자리·구분선·전체 화면 자리. 확대 자리는 예전 사진(1000×900)과 가로세로 비율이 같다.
// 구분선 색과 자리는 비공개 분석기가 새 배치를 알아보는 표시이므로 함께 바꿔야 한다.
const POPUP_PHOTO = {
  crop: {x:170, y:14, width:740, height:666},
  line: {y:687, height:8, color:'#3aa0ff'},
  screen: {x:14, y:706, width:640, height:360},
};

// 창 하나만 공유할 때만 전체 화면을 넣는다. 모니터 전체를 공유하면 게임 밖의 화면까지 담기기 때문이다.
function sharesOneWindow(video) {
  try { return video.srcObject.getVideoTracks()[0].getSettings().displaySurface === 'window'; }
  catch { return false; }
}

/** Send alerts through the configured relay or directly to Telegram. */
class TelegramNotifier {
  constructor() {
    this.storageKey = 'maple_timer_telegram_config';
    const defaults = { enabled: true, botToken: '', chatId: '', threadId: '', relayUrl: '', relayKey: '' };
    this.defaults = defaults;
    try { this.storedConfig = localStorage.getItem(this.storageKey); this.config = { ...defaults, ...JSON.parse(this.storedConfig) }; }
    catch { this.config = defaults; }
    this.sent = new Map();
    this.pending = new Set();
    this.prioritySent = new Map();
    this.priorityPending = new Set();
    this.verifiedPrivateRelays = new Set();
    this.updateOffset = 0;
    this.pollTimer = null;
    this.pollInFlight = false;
    this.polling = false;
    this.fastPolling = false;
    this.activePollIntervalMs = 1000;
    this.idlePollIntervalMs = 5000;
    this.onPopupAck = null;
    this.onCallbackQuery = null;
  }

  saveConfig(settings) {
    this.syncSavedConfig();
    this.config = { ...this.config, ...settings };
    try { const raw = JSON.stringify(this.config); localStorage.setItem(this.storageKey, raw); this.storedConfig = raw; return true; }
    catch { return false; }
  }

  disconnect() {
    this.stopCallbackPolling();
    this.updateOffset = 0;
    this.config = {...this.defaults};
    this.sent.clear();
    this.prioritySent.clear();
    this.priorityPending.clear();
    this.verifiedPrivateRelays.clear();
    try {
      localStorage.removeItem(this.storageKey);
      this.storedConfig = null;
      return true;
    } catch { return false; }
  }

  syncSavedConfig() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw === this.storedConfig) return false;
      const saved = JSON.parse(raw);
      if (saved !== null && (typeof saved !== 'object' || Array.isArray(saved))) return false;
      this.config = { ...this.defaults, ...saved };
      this.storedConfig = raw;
      this.verifiedPrivateRelays.clear();
      return true;
    } catch { return false; }
  }

  getTarget(config = this.config) {
    const relayUrl = String(config.relayUrl ?? '').trim();
    const relayKey = String(config.relayKey ?? '').trim();
    if (relayUrl || relayKey) {
      let url;
      try { url = new URL(relayUrl); } catch { /* The profile needs a valid endpoint. */ }
      if (url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          url.pathname !== '/telegram' || !/^[A-Za-z0-9_-]{43}$/.test(relayKey)) {
        throw Error('개인 링크의 텔레그램 중계 설정을 확인하세요.');
      }
      return { relayUrl: url.href, relayKey };
    }

    const botToken = String(config.botToken ?? '').trim();
    const chatId = String(config.chatId ?? '').trim();
    const threadId = String(config.threadId ?? '').trim();
    if (!botToken || !chatId) throw Error('봇 토큰과 Chat ID를 입력하세요.');
    if (!/^\d+:[\w-]+$/.test(botToken)) throw Error('봇 토큰 형식을 확인하세요.');
    if (threadId && (!/^[1-9]\d*$/.test(threadId) || !Number.isSafeInteger(Number(threadId)))) {
      throw Error('Topic ID는 양의 정수만 입력하세요. 일반 채팅이면 비워두세요.');
    }
    return { botToken, chatId, threadId };
  }

  async request(method, target, body, reqOptions = {}) {
    const sending = Boolean(body);
    const relay = Boolean(target.relayUrl);
    const relayCacheKey = relay ? target.relayUrl + '\0' + target.relayKey : '';
    let url, options;
    if (relay) {
      if (['getUpdates', 'answerCallbackQuery', 'editMessageReplyMarkup', 'editMessageText'].includes(method)) {
        return { ok: false, unsupported: true, message: '현재 중계 서버는 텔레그램 콜백 확인을 지원하지 않습니다.' };
      }
      if (method === 'sendMessage' && !(reqOptions?.skipRelayChatCheck && this.verifiedPrivateRelays.has(relayCacheKey))) {
        const chat = await this.request('getChat', target);
        if (!chat.ok) return chat;
        if (chat.data?.type !== 'private') return {ok:false,message:'개인 대화만 지원합니다.'};
      }
      if (sending && method !== 'sendMessage' && method !== 'sendPhoto') {
        return { ok: false, message: '텔레그램 중계는 텍스트 메시지를 지원합니다.' };
      }
      url = new URL(target.relayUrl);
      const payload = { method, text: body?.get('text') };
      if (method === 'sendMessage' && body?.has('reply_markup')) {
        try { payload.reply_markup = JSON.parse(body.get('reply_markup')); } catch { /* ignore invalid markup */ }
      }
      options = {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + target.relayKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      };
      if (method === 'sendPhoto') {
        body.set('method', method);
        delete options.headers['Content-Type'];
        options.body = body;
      }
    } else {
      const needsChatId = sending && method !== 'getUpdates' && method !== 'answerCallbackQuery';
      if (needsChatId && (!/^[1-9]\d*$/.test(target.chatId) || target.threadId)) {
        return {ok:false, message:'텔레그램은 개인 대화만 지원합니다. 텔레그램 연결에서 본인 기기를 등록하세요.'};
      }
      url = new URL('https://api.telegram.org/bot' + target.botToken + '/' + method);
      if (needsChatId) {
        body.set('chat_id', target.chatId);
        if (target.threadId && !method.startsWith('editMessage')) body.set('message_thread_id', target.threadId);
      } else if (method === 'getChat') {
        url.searchParams.set('chat_id', target.chatId);
      }
      options = { method: sending ? 'POST' : 'GET', body };
    }

    let response;
    try {
      response = await fetch(url.href, {
        ...options, credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(relay ? 18000 : (!sending || method === 'sendMessage' ? 15000 : 45000))
      });
    } catch (error) {
      const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
      let message;
      if (relay) message = timeout ? '중계 서버 응답 시간 초과.' : '중계 서버에 연결하지 못했습니다.';
      else if (timeout) message = sending ? '전송 시간 초과. 채팅에 도착했는지 먼저 확인하세요.' : 'Telegram API 응답 시간 초과.';
      else message = 'Telegram 연결 실패. 네트워크 또는 브라우저 차단 설정을 확인하세요.';
      return { ok: false, uncertain: sending, message };
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok === true) {
      if (relay && method === 'getChat' && data.result?.type === 'private') {
        this.verifiedPrivateRelays.add(relayCacheKey);
      }
      return sending && method !== 'getUpdates' && method !== 'answerCallbackQuery'
        ? { ok: true, message: '텔레그램 전송 성공', messageUrl: telegramMessageUrl(data.result), watch:data.watch, data:data.result }
        : { ok: true, data: data.result };
    }
    if (relay && data?.relay_error) {
      const errors = {
        private_chat_required: '감지 사진은 개인 대화로만 전송합니다.',
        unauthorized: '중계 인증 실패. 이 기기 연결 해제 후 새 코드로 등록하세요.',
        configuration: '중계 서버의 텔레그램 설정을 확인하세요.',
        bad_request: '중계 서버가 요청 형식을 받지 못했습니다.',
        telegram_timeout: '중계 서버에서 Telegram API 응답 시간이 초과됐습니다.',
        telegram_network: '중계 서버에서 Telegram API에 연결하지 못했습니다.',
        telegram_response: '중계 서버가 Telegram API에서 예상과 다른 응답을 받았습니다.',
      };
      return {
        ok: false,
        message: Object.hasOwn(errors, data.relay_error) ? errors[data.relay_error] : '중계 서버 오류가 발생했습니다.',
        uncertain: sending && ['telegram_timeout', 'telegram_network', 'telegram_response'].includes(data.relay_error),
      };
    }
    const code = data?.error_code ?? response.status;
    const description = String(data?.description ?? '').toLowerCase();
    let message;
    if (relay && (code === 401 || code === 404)) message = '이 브라우저에 예전 중계 서버 설정이 남아 있습니다. 이 기기 연결 해제 후 새 코드로 등록하세요.';
    else if ((code === 401 || code === 404) && data?.ok === false) message = 'Telegram 봇 인증 실패. 이 기기 연결 해제 후 새 코드로 등록하세요.';
    else if (!data) message = '전송 경로에서 Telegram 응답이 아닌 HTTP ' + code + ' 응답을 받았습니다. 네트워크 경로를 확인하세요.';
    else if (data?.parameters?.migrate_to_chat_id != null) message = '그룹이 변경되었습니다. 새 Chat ID: ' + data.parameters.migrate_to_chat_id;
    else if (code === 403) message = '봇이 차단되었거나 채팅에 보낼 권한이 없습니다. 개인 채팅에서는 봇을 열어 시작을 누르세요.';
    else if (code >= 500) {
      message = 'Telegram 연결 경로에 오류가 발생했습니다 (HTTP ' + code + ').';
      if (sending) message += ' 채팅에서 수신 여부를 확인하세요.';
    }
    else if (code === 409) message = 'Telegram 콜백 폴링이 다른 연결(웹훅)과 충돌했습니다 (HTTP 409).';
    else if (code === 429) message = '전송이 너무 잦습니다. 잠시 뒤 다시 시도하세요.';
    else if (/thread|topic/.test(description)) message = 'Topic ID가 잘못되었거나 토픽이 닫혀 있습니다.';
    else if (/chat not found|chat_id/.test(description)) message = 'Chat ID를 확인하고 봇을 채팅에 추가하세요.';
    else message = 'Telegram이 전송을 거부했습니다 (HTTP ' + code + ').';
    const retryAfterRaw = Number(data?.parameters?.retry_after);
    const retryAfter = Number.isFinite(retryAfterRaw) && retryAfterRaw > 0 ? retryAfterRaw : undefined;
    return { ok: false, message, errorCode: code, retryAfter, uncertain: sending && method !== 'getUpdates' && (!data || code >= 500) };
  }

  async deliver(text, force, action) {
    this.syncSavedConfig();
    if (!this.config.enabled && !force) return this.report({ ok: false, skipped: true, reason: 'disabled', message: '자동 텔레그램 알림이 꺼져 있습니다. 자동 알림 모두 켜기를 눌러주세요.' });
    let target;
    try { target = this.getTarget(); }
    catch (error) { return this.report({ ok: false, message: force ? error.message : '미연결 · 텔레그램 연결을 눌러 이 브라우저를 등록하세요.' }); }
    const destination = target.relayUrl || (target.chatId + ':' + target.threadId);
    const key = destination + ':' + text;
    const now = Date.now();
    for (const [entry, at] of this.sent) if (now - at >= 3000) this.sent.delete(entry);
    if (this.pending.has(key) || (!force && this.sent.has(key))) return { ok: false, skipped: true };
    this.pending.add(key);
    try {
      const result = await action(target);
      if (result.ok) this.sent.set(key, Date.now());
      return this.report(result);
    } finally { this.pending.delete(key); }
  }

  report(result) {
    this.onStatus?.(result);
    return result;
  }

  sendText(target, text, options = {}) {
    const params = new URLSearchParams({ text: String(text) });
    if (options?.replyMarkup) {
      params.set('reply_markup', typeof options.replyMarkup === 'string'
        ? options.replyMarkup
        : JSON.stringify(options.replyMarkup));
    }
    return this.request('sendMessage', target, params, options?.skipRelayChatCheck ? { skipRelayChatCheck: true } : undefined);
  }

  send(text, force = false) {
    return this.deliver(text, force, target => this.sendText(target, text));
  }

  async sendPopupRepeat(text, eventId) {
    this.syncSavedConfig();
    if (!this.config.enabled) return { ok: false, skipped: true, reason: 'disabled', message: '자동 텔레그램 알림이 꺼져 있습니다.' };
    let target;
    try { target = this.getTarget(); }
    catch (error) { return this.report({ ok: false, message: '미연결 · 텔레그램 연결을 눌러 이 브라우저를 등록하세요.' }); }
    const result = await this.sendText(target, text, { replyMarkup: popupAckMarkup(eventId) });
    return this.report(result);
  }

  async sendPriorityText(text, options = {}) {
    this.syncSavedConfig();
    if (!this.config.enabled) return { ok: false, skipped: true, reason: 'disabled', message: '자동 텔레그램 알림이 꺼져 있습니다.' };
    let target;
    try { target = this.getTarget(); }
    catch { return this.report({ ok: false, message: '미연결 · 텔레그램 연결을 눌러 이 브라우저를 등록하세요.' }); }
    const destination = target.relayUrl || (target.chatId + ':' + target.threadId);
    const key = destination + ':' + String(options?.dedupeKey ?? text);
    const now = Date.now();
    for (const [entry, at] of this.prioritySent) if (now - at >= 3000) this.prioritySent.delete(entry);
    if (!options?.retry && (this.priorityPending.has(key) || this.prioritySent.has(key))) {
      return { ok: false, skipped: true, reason: 'duplicate' };
    }
    this.priorityPending.add(key);
    try {
      // Immediate same-tick fetch without setTimeout, polling locks, or repeat-ping queuing.
      const result = await this.sendText(target, text, {
        skipRelayChatCheck: true,
        replyMarkup: options?.replyMarkup,
      });
      if (result.ok) this.prioritySent.set(key, Date.now());
      return this.report(result);
    } finally {
      this.priorityPending.delete(key);
    }
  }

  resolveVariantPhotoBlob(photoPayload) {
    if (!photoPayload) return null;
    if (typeof Blob === 'function' && photoPayload instanceof Blob) {
      const ext = photoPayload.type === 'image/png' ? 'png' : 'jpg';
      return { blob: photoPayload, filename: 'maple-lie-detector.' + ext };
    }
    if (photoPayload?.blob && typeof Blob === 'function' && photoPayload.blob instanceof Blob) {
      const mime = photoPayload.mimeType || photoPayload.blob.type || 'image/png';
      const ext = mime === 'image/png' ? 'png' : 'jpg';
      return { blob: photoPayload.blob, filename: 'maple-lie-detector.' + ext };
    }
    const dataUrl = typeof photoPayload === 'string' ? photoPayload : photoPayload?.dataUrl;
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return null;
      const header = dataUrl.slice(5, comma);
      const mimeMatch = /^([^;]+)/.exec(header);
      const mime = mimeMatch ? mimeMatch[1] : 'image/png';
      const payload = dataUrl.slice(comma + 1);
      let bytes;
      if (/;base64$/i.test(header)) {
        if (typeof atob === 'function') {
          const bin = atob(payload);
          bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        } else if (typeof Buffer === 'function') {
          bytes = new Uint8Array(Buffer.from(payload, 'base64'));
        }
      }
      if (bytes && typeof Blob === 'function') {
        const ext = mime === 'image/png' ? 'png' : 'jpg';
        return { blob: new Blob([bytes], { type: mime }), filename: 'maple-lie-detector.' + ext };
      }
    }
    return null;
  }

  async sendVariantPhoto(caption, photoPayload, options = {}) {
    this.syncSavedConfig();
    if (!this.config.enabled) {
      return { ok: false, skipped: true, reason: 'disabled', message: '자동 텔레그램 알림이 꺼져 있습니다.' };
    }
    let target;
    try { target = this.getTarget(); }
    catch { return this.report({ ok: false, message: '미연결 · 텔레그램 연결을 눌러 이 브라우저를 등록하세요.' }); }

    if (!target.relayUrl && (!/^[1-9]\d*$/.test(target.chatId) || target.threadId)) {
      return this.report({ ok: false, message: '감지 사진은 개인 대화로만 보냅니다. 텔레그램 연결에서 다시 등록하세요.' });
    }

    const destination = target.relayUrl || (target.chatId + ':' + target.threadId);
    const key = destination + ':variant:' + String(options?.dedupeKey ?? caption);
    const now = Date.now();
    for (const [entry, at] of this.prioritySent) if (now - at >= 3000) this.prioritySent.delete(entry);
    if (!options?.retry && (this.priorityPending.has(key) || this.prioritySent.has(key))) {
      return { ok: false, skipped: true, reason: 'duplicate' };
    }

    this.priorityPending.add(key);
    try {
      const text = String(caption ?? '').slice(0, 1024);
      const replyMarkup = options?.popupEventId ? popupAckMarkup(options.popupEventId) : null;
      const relayCacheKey = target.relayUrl ? target.relayUrl + '\0' + target.relayKey : '';
      if (target.relayUrl && !this.verifiedPrivateRelays.has(relayCacheKey)) {
        const chat = await this.request('getChat', target);
        if (!chat.ok) return this.report(chat);
        if (chat.data?.type !== 'private') {
          return this.report({ ok: false, message: '개인 대화 확인 실패 · 사진을 전송하지 않았습니다.' });
        }
      }

      let resolved = null;
      try { resolved = this.resolveVariantPhotoBlob(photoPayload); } catch { resolved = null; }

      let photoResult = null;
      if (resolved?.blob) {
        const form = new FormData();
        form.set('caption', text);
        form.set('photo', resolved.blob, resolved.filename);
        if (replyMarkup && !target.relayUrl) {
          form.set('reply_markup', JSON.stringify(replyMarkup));
        }
        photoResult = await this.request('sendPhoto', target, form);
        if (photoResult.ok) {
          this.prioritySent.set(key, Date.now());
          return this.report(photoResult);
        }
        // 429·인증 오류·불확실 전송은 텍스트 폴백으로 중복/폭주를 만들지 않고 그대로 반환한다.
        if (photoResult.errorCode === 429 || photoResult.errorCode === 401 || photoResult.errorCode === 403
            || photoResult.errorCode === 404 || photoResult.uncertain) {
          return this.report(photoResult);
        }
      }

      // 사진 캡처/전송 실패 시 최소한 텍스트 알림은 반드시 전송되도록 폴백한다.
      const fallback = await this.sendText(target, text, {
        replyMarkup,
        skipRelayChatCheck: true,
      });
      if (fallback.ok) this.prioritySent.set(key, Date.now());
      return this.report({
        ...fallback,
        fallbackToText: true,
        photoError: photoResult?.message || '사진을 준비하지 못해 텍스트 알림으로 대체했습니다.',
      });
    } finally {
      this.priorityPending.delete(key);
    }
  }

  async getUpdates(offset = this.updateOffset, timeout = 0) {
    this.syncSavedConfig();
    let target;
    try { target = this.getTarget(); }
    catch (error) { return { ok: false, message: error.message }; }
    if (target.relayUrl) return { ok: false, unsupported: true, message: '현재 중계 서버는 텔레그램 콜백 확인을 지원하지 않습니다.' };
    return this.request('getUpdates', target, new URLSearchParams({
      offset: String(offset),
      timeout: String(timeout),
      allowed_updates: JSON.stringify(['callback_query']),
    }));
  }

  async answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
    let target;
    try { target = this.getTarget(); }
    catch (error) { return { ok: false, message: error.message }; }
    if (target.relayUrl) return { ok: false, unsupported: true };
    const params = new URLSearchParams({ callback_query_id: String(callbackQueryId) });
    if (text) params.set('text', String(text).slice(0, 200));
    if (showAlert) params.set('show_alert', 'true');
    return this.request('answerCallbackQuery', target, params);
  }

  async editMessageReplyMarkup(messageId, replyMarkup) {
    let target;
    try { target = this.getTarget(); }
    catch (error) { return { ok: false, message: error.message }; }
    if (target.relayUrl) return { ok: false, unsupported: true };
    return this.request('editMessageReplyMarkup', target, new URLSearchParams({
      message_id: String(messageId),
      reply_markup: JSON.stringify(replyMarkup ?? { inline_keyboard: [] }),
    }));
  }

  async editMessageText(messageId, text, replyMarkup) {
    let target;
    try { target = this.getTarget(); }
    catch (error) { return { ok: false, message: error.message }; }
    if (target.relayUrl) return { ok: false, unsupported: true };
    const params = new URLSearchParams({
      message_id: String(messageId),
      text: String(text),
    });
    if (replyMarkup) params.set('reply_markup', JSON.stringify(replyMarkup));
    return this.request('editMessageText', target, params);
  }

  async acknowledgePopupMessage(callbackQuery) {
    const message = callbackQuery?.message;
    const messageId = message?.message_id;
    if (!Number.isSafeInteger(messageId) || messageId < 1) return { ok: false, skipped: true };
    try {
      const keyboard = message.reply_markup?.inline_keyboard;
      const remainingRows = Array.isArray(keyboard)
        ? keyboard
          .map(row => Array.isArray(row) ? row.filter(btn => !String(btn?.callback_data ?? '').startsWith(POPUP_ACK_PREFIX)) : [])
          .filter(row => row.length > 0)
        : [];
      if (remainingRows.length > 0) {
        return await this.editMessageReplyMarkup(messageId, { inline_keyboard: remainingRows });
      }
      if (typeof message.text === 'string') {
        return await this.editMessageText(messageId, POPUP_ACK_DONE_TEXT, { inline_keyboard: [] });
      }
      return await this.editMessageReplyMarkup(messageId, { inline_keyboard: [] });
    } catch {
      return { ok: false };
    }
  }

  scheduleNextPoll(delayMs) {
    if (!this.polling) return;
    if (this.pollTimer != null) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.runPollCycle();
    }, Math.max(0, delayMs));
  }

  async runPollCycle() {
    if (!this.polling) return;
    if (this.pollInFlight) {
      this.scheduleNextPoll(this.fastPolling ? this.activePollIntervalMs : this.idlePollIntervalMs);
      return;
    }
    this.pollInFlight = true;
    let nextDelay = this.fastPolling ? this.activePollIntervalMs : this.idlePollIntervalMs;
    try {
      const result = await this.pollUpdatesOnce();
      if (result?.unsupported || result?.reason === 'disabled') {
        this.stopCallbackPolling();
        return;
      }
      if (result?.errorCode === 409) {
        nextDelay = 15000;
      } else if (result?.errorCode === 429) {
        nextDelay = Math.max(1000, Math.ceil((result.retryAfter || 1) * 1000));
      } else if (result?.errorCode === 401 || result?.errorCode === 403 || result?.errorCode === 404) {
        this.stopCallbackPolling();
        return;
      } else {
        nextDelay = this.fastPolling ? this.activePollIntervalMs : this.idlePollIntervalMs;
      }
    } finally {
      this.pollInFlight = false;
      if (this.polling) this.scheduleNextPoll(nextDelay);
    }
  }

  async pollUpdatesOnce() {
    this.syncSavedConfig();
    if (!this.config.enabled) return { ok: false, skipped: true, reason: 'disabled' };
    let target;
    try { target = this.getTarget(); }
    catch (error) { return { ok: false, message: error.message }; }
    if (target.relayUrl) return { ok: false, unsupported: true, message: '현재 중계 서버는 텔레그램 콜백 확인을 지원하지 않습니다.' };
    const result = await this.getUpdates(this.updateOffset, 0);
    if (!result.ok || !Array.isArray(result.data)) return result;
    for (const update of result.data) {
      if (Number.isInteger(update?.update_id) && update.update_id >= this.updateOffset) {
        this.updateOffset = update.update_id + 1;
      }
      const cq = update?.callback_query;
      if (!cq || typeof cq !== 'object') continue;
      const chatId = cq.message?.chat?.id ?? cq.from?.id;
      if (chatId != null && String(chatId) !== String(target.chatId)) continue;
      const data = String(cq.data ?? '');
      if (data.startsWith('mt1:')) {
        try { this.onCallbackQuery?.(cq); } catch { /* 룬·거탐 분류 콜백 오류는 알람 폴링을 막지 않는다. */ }
        continue;
      }
      if (data.startsWith(POPUP_ACK_PREFIX)) {
        const eventId = data.slice(POPUP_ACK_PREFIX.length);
        const handled = Boolean(this.onPopupAck?.(eventId, cq));
        if (cq.id) {
          try { await this.answerCallbackQuery(cq.id, handled ? POPUP_ACK_TOAST : POPUP_ACK_STALE_TOAST); } catch { /* ignore */ }
        }
        if (handled) {
          try { await this.acknowledgePopupMessage(cq); } catch { /* ignore */ }
        }
        continue;
      }
      try { this.onCallbackQuery?.(cq); } catch { /* ignore */ }
    }
    return result;
  }

  startCallbackPolling(fast = this.fastPolling) {
    const escalating = Boolean(fast) && !this.fastPolling;
    this.fastPolling = Boolean(fast);
    if (this.polling && !escalating) return;
    this.polling = true;
    this.scheduleNextPoll(0);
  }

  setPopupPolling(active) {
    if (active) {
      this.startCallbackPolling(true);
      return;
    }
    this.fastPolling = false;
    if (this.onCallbackQuery && this.polling) {
      this.scheduleNextPoll(this.idlePollIntervalMs);
    } else {
      this.stopCallbackPolling();
    }
  }

  stopCallbackPolling() {
    this.polling = false;
    this.fastPolling = false;
    if (this.pollTimer != null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  sendAlert(text, category = 'chime', force = false) {
    const message = formatTelegramAlert(text, category);
    // Deduplicate by the original event text so the timestamp does not affect it.
    return this.deliver(text, force, target => this.sendText(target, message));
  }

  async sendDetectionPhoto(text, category, evidence = {}) {
    const time = new Date(evidence.sampledAt ?? Date.now());
    return this.deliver(text, false, async target => {
      if (!target.relayUrl && (!/^[1-9]\d*$/.test(target.chatId) || target.threadId)) {
        return {ok:false, message:'감지 사진은 개인 대화로만 보냅니다. 텔레그램 연결에서 다시 등록하세요.'};
      }
      try {
        // Freeze the frame before the first network request.
        const photo = await (evidence.snapshot || this.capturePhoto(category, time, evidence));
        const chat = await this.request('getChat', target);
        if (!chat.ok) return chat;
        if (chat.data?.type !== 'private' || (!target.relayUrl && String(chat.data.id) !== target.chatId)) {
          return {ok:false, message:'개인 대화 확인 실패 · 사진을 전송하지 않았습니다.'};
        }
        // 처음에 못 읽은 숫자를 위의 대화 확인 동안 읽었을 수 있어 보내기 직전에 설명을 만든다.
        const timing = category === 'popup' ? globalThis.popupCountdown?.caption(evidence.countdown) : '';
        const caption = formatTelegramAlert(text, category, time, timing).slice(0, 1024);
        const form = new FormData();
        form.set('caption', caption);
        form.set('photo', photo, 'maple-detection.jpg');
        if (category === 'popup' && globalThis.crypto?.subtle) {
          await attachPopupReview(form, target, evidence);
        }
        if (category === 'runeCooldown' && evidence.cooldown && globalThis.crypto?.subtle) {
          await attachCooldownReview(form, target, evidence.cooldown);
        }
        this.syncSavedConfig();
        if (!this.config.enabled || this.config.botToken !== (target.botToken || '') ||
            this.config.chatId !== (target.chatId || '') || this.config.relayKey !== (target.relayKey || '')) {
          return {ok:false, skipped:true, message:'연결 설정이 바뀌어 사진 전송을 중지했습니다.'};
        }
        const result = await this.request('sendPhoto', target, form);
        // 중계 연결은 서버가 사본을 보낸다. 직접 연결만 여기서 요청하고 기다리지 않는다.
        if (!target.relayUrl && (category === 'popup' || category === 'rune')) void requestReportCopy(target, caption, photo);
        if (result.ok && target.relayUrl && result.watch) {
          try { evidence.watch?.(target.relayUrl,result.watch); } catch { /* 사진은 이미 전송했다. */ }
        }
        return result;
      } catch {
        return {ok:false, message:'감지 화면을 캡처하지 못했습니다.'};
      }
    });
  }

  capturePhoto(category, time, {video, imageData, roi, analysisBox, analysisSize, runeBoxes}) {
    let source = video;
    if (imageData) {
      source = document.createElement('canvas');
      source.width = imageData.width;
      source.height = imageData.height;
      source.getContext('2d').putImageData(imageData, 0, 0);
    }
    const width = imageData?.width || video?.videoWidth;
    const height = imageData?.height || video?.videoHeight;
    if (!width || !height) throw Error('frame unavailable');
    let box;
    if (imageData) box = {x:0,y:0,width,height};
    else if (analysisBox && analysisSize) {
      box = {x:analysisBox.x * width / analysisSize.width, y:analysisBox.y * height / analysisSize.height,
        width:analysisBox.width * width / analysisSize.width, height:analysisBox.height * height / analysisSize.height};
    } else if (roi) {
      box = {x:width*roi.x/100,y:height*roi.y/100,width:width*roi.w/100,height:height*roi.h/100};
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#17202a';
    ctx.fillRect(0,0,1080,1080);
    if (!box) throw Error('missing evidence region');
    const x = Math.max(0, box.x), y = Math.max(0, box.y);
    const w = Math.min(width, box.x+box.width)-x, h = Math.min(height, box.y+box.height)-y;
    if (!(w>0 && h>0 && Number.isFinite(w+h))) throw Error('invalid evidence region');
    const overview = category === 'popup' && !imageData && sharesOneWindow(video);
    if (overview) {
      // 확대 사진과 전체 화면이 같은 순간이 되도록 한 장을 복사해 함께 쓴다.
      source = document.createElement('canvas');
      source.width = width;
      source.height = height;
      source.getContext('2d').drawImage(video, 0, 0, width, height);
    }
    const area = overview ? POPUP_PHOTO.crop : {x:40, y:110, width:1000, height:900};
    const scale = Math.min(area.width/w,area.height/h);
    const dw=w*scale, dh=h*scale, dx=area.x+(area.width-dw)/2, dy=area.y+(area.height-dh)/2;
    ctx.drawImage(source,x,y,w,h,dx,dy,dw,dh);
    ctx.strokeStyle='#ffd35b'; ctx.lineWidth=4; ctx.strokeRect(dx,dy,dw,dh);
    // 감지한 미니맵을 출력용 캔버스에 복사한 후 그린다. 가장자리에서는 여백까지 테두리를 넓힌다.
    if (category === 'rune' && imageData && Array.isArray(runeBoxes)) {
      for (const hit of runeBoxes) {
        if (!hit || ![hit.x,hit.y,hit.width,hit.height].every(Number.isFinite)) continue;
        const left = Math.max(0,hit.x), top = Math.max(0,hit.y);
        const right = Math.min(width,hit.x+hit.width), bottom = Math.min(height,hit.y+hit.height);
        if (right<=left || bottom<=top) continue;
        const pad = Math.max(14,Math.min(24,Math.max(right-left,bottom-top)*scale*0.22));
        const rect = [dx+left*scale-pad, dy+top*scale-pad,
          (right-left)*scale+2*pad, (bottom-top)*scale+2*pad];
        ctx.strokeStyle='#230505'; ctx.lineWidth=13; ctx.strokeRect(...rect);
        ctx.strokeStyle='#ff2020'; ctx.lineWidth=9; ctx.strokeRect(...rect);
      }
    }
    if (overview) this.drawPopupScreen(ctx, source, {x,y,width:w,height:h}, time);
    else {
      ctx.fillStyle='#fff'; ctx.font='32px sans-serif';
      ctx.fillText(TELEGRAM_ALERT_TEMPLATES[category]?.title || '감지 영역',40,54);
      ctx.font='24px sans-serif';
      ctx.fillText(time.toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})+' KST',40,1050);
    }
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('encoding failed')),'image/jpeg',0.89));
  }

  // 사진 아래쪽: 감지한 순간의 게임 창 전체와 감지한 자리, 오른쪽에 제목과 시각.
  drawPopupScreen(ctx, source, hit, time) {
    const {line, screen} = POPUP_PHOTO;
    ctx.fillStyle = line.color;
    ctx.fillRect(0, line.y, 1080, line.height);
    const scale = Math.min(screen.width/source.width, screen.height/source.height);
    const width = source.width*scale, height = source.height*scale;
    const left = screen.x+(screen.width-width)/2, top = screen.y+(screen.height-height)/2;
    // 한 번에 크게 줄이면 작은 글자가 끊긴다. 절반 크기를 거쳐 부드럽게 줄인다.
    let small = source;
    if (scale < 0.5) {
      small = document.createElement('canvas');
      small.width = Math.round(source.width/2);
      small.height = Math.round(source.height/2);
      small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, small.width, small.height, left, top, width, height);
    // 감지한 자리의 바깥을 감싼다. 화면 끝에 붙은 자리도 테두리가 사진 밖으로 나가지 않는다.
    const pad = 5;
    const rect = [left+hit.x*scale-pad, top+hit.y*scale-pad, hit.width*scale+2*pad, hit.height*scale+2*pad];
    ctx.strokeStyle='#230505'; ctx.lineWidth=8; ctx.strokeRect(...rect);
    ctx.strokeStyle='#ffd35b'; ctx.lineWidth=4; ctx.strokeRect(...rect);
    const at = options => new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul', hour12:false, ...options}).format(time);
    const x = screen.x+screen.width+26;
    ctx.fillStyle='#fff'; ctx.font='32px sans-serif';
    ctx.fillText(TELEGRAM_ALERT_TEMPLATES.popup.title, x, 752);
    ctx.font='24px sans-serif';
    ctx.fillText(at({dateStyle:'medium'}), x, 806);
    ctx.fillText(at({timeStyle:'medium'})+' KST', x, 842);
    ctx.fillStyle='#ffd35b';
    ctx.fillText('위: 감지한 자리 확대', x, 1012);
    ctx.fillText('왼쪽: 전체 화면 속 그 자리', x, 1048);
  }

  async sendVideo(videoBlob, caption) {
    if (!videoBlob?.size) return false;
    const result = await this.deliver(String(caption), false, async target => {
      const send = field => {
        const form = new FormData();
        form.set('caption', String(caption || '').slice(0, 1024));
        form.set(field, videoBlob, 'maple-alert.webm');
        if (field === 'video') form.set('supports_streaming', 'true');
        return this.request(field === 'video' ? 'sendVideo' : 'sendDocument', target, form);
      };
      const first = await send('video');
      return first.ok || first.uncertain ? first : send('document');
    });
    return result.ok;
  }

  sendTestMessage() {
    const detail = '실제 감지 알림과 같은 형식의 테스트입니다.';
    return this.deliver(detail, true, async target => {
      const bot = await this.request('getMe', target);
      if (!bot.ok) return { ...bot, message: '봇 인증 확인 실패 · ' + bot.message };
      const chat = await this.request('getChat', target);
      if (!chat.ok) return { ...chat, message: '채팅 확인 실패 · ' + chat.message };
      const chatType = chat.data?.type;
      if (target.threadId && chatType && chatType !== 'private' && !chat.data.is_forum) {
        return { ok: false, message: '채팅은 연결됐지만 토픽이 없는 채팅입니다. 개인 링크의 Topic ID를 확인하세요.' };
      }
      const result = await this.sendText(target, formatTelegramAlert(detail, 'test'));
      if (result.ok) return result;
      return { ...result, message: '테스트 메시지 전송 확인 실패 · ' + result.message };
    });
  }
}

window.telegramNotifier = new TelegramNotifier();
