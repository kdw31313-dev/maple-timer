const PAGE_ORIGIN = 'https://kdw31313-dev.github.io';
import {validDevice,attachButtons,watchTicket} from './pair.mjs';
import {mini,ownerProof} from './mini.mjs';
export {Pairing} from './pair.mjs';
const METHODS = new Set(['getMe', 'getChat', 'sendMessage']);
const MAX_REQUEST_BYTES = 25_000;

function json(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: {
      'Access-Control-Allow-Origin': PAGE_ORIGIN,
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
    },
  });
}

function authorized(header, secret) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret ?? '')) return false;
  const expected = 'Bearer ' + secret;
  if (header?.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

// 비밀값 TELEGRAM_TOPIC_ID가 올바른 숫자일 때만 개인 대화의 그 칸으로 보낸다. 없거나 틀리면 칸 없이 보낸다.
function topicId(env) {
  const id = String(env.TELEGRAM_TOPIC_ID ?? '').trim();
  return /^[1-9]\d{0,14}$/.test(id) ? id : null;
}

async function telegram(method, text, env, photoForm) {
  const body = new URLSearchParams();
  if (method !== 'getMe') body.set('chat_id', env.TELEGRAM_CHAT_ID);
  if (method === 'sendMessage') {
    if (env.TELEGRAM_THREAD_ID) body.set('message_thread_id', env.TELEGRAM_THREAD_ID);
    body.set('text', text);
  }

  try {
    const url = new URL('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method);
    const sending = method === 'sendMessage' || method === 'sendPhoto';
    if (!sending) url.search = body.toString();
    const post = topic => {
      const target = photoForm ?? body;
      if (topic) target.set('message_thread_id', topic);
      return fetch(url.href, {
        method: sending ? 'POST' : 'GET',
        ...(photoForm ? {body:photoForm} : sending ? {
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(Object.fromEntries(body)),
        } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      });
    };
    const topic = sending ? topicId(env) : null;
    let response = await post(topic);
    // 칸이 있는 전송이 분명히 거절되면(4xx) 칸 없이 한 번 더 보낸다. 응답이 불확실하면 겹칠 수 있어 다시 보내지 않는다.
    if (topic && response.status >= 400 && response.status < 500) {
      (photoForm ?? body).delete('message_thread_id');
      response = await post(null);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('Location');
      const target = location ? new URL(location, url) : null;
      const telegramHost = target?.hostname === 'api.telegram.org' || target?.hostname === 'core.telegram.org' ||
        target?.hostname === 'telegram.org' || target?.hostname === 't.me';
      return json({
        ok:false, relay_error:'telegram_response', upstream_status:response.status,
        redirect_host:telegramHost ? target.hostname : (target ? 'other' : 'missing'),
        redirect_path:target?.pathname === '/' ? 'root' : target?.pathname === '/bots' ? 'bot_docs' :
          target?.pathname === url.pathname ? 'same' : 'different',
        redirect_https:target?.protocol === 'https:',
      }, 502);
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok === true) {
      const result = data.result;
      if (method === 'getMe') return json({ok:true});
      if (method === 'getChat') {
        if (env.TELEGRAM_THREAD_ID && result?.type !== 'private' && !result?.is_forum) {
          return json({ok:false, error_code:400, description:'message thread not found in this chat'}, 400);
        }
        return json({ok:true, result:{type:result?.type, is_forum:result?.is_forum}});
      }
      return json({ok:true, result:{
        chat:{id:result?.chat?.id},
        message_id:result?.message_id,
        is_topic_message:result?.is_topic_message,
        message_thread_id:result?.message_thread_id,
      }});
    }
    if (data?.ok !== false || response.status < 400) {
      return json({ok:false, relay_error:'telegram_response', upstream_status:response.status}, 502);
    }
    return json({
      ok:false,
      error_code:data.error_code,
      description:typeof data.description === 'string'
        ? data.description.replaceAll(env.TELEGRAM_BOT_TOKEN, '[redacted]').slice(0, 200) : undefined,
      parameters:{migrate_to_chat_id:data.parameters?.migrate_to_chat_id},
    }, response.status);
  } catch (error) {
    const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
    const failure = {ok:false, relay_error:timeout ? 'telegram_timeout' : 'telegram_network'};
    if (method === 'getMe' && !timeout) {
      const detail = String(error.message ?? '');
      if (/dns|resolve|name lookup/i.test(detail)) failure.network_stage = 'dns';
      else if (/certificate|tls|ssl/i.test(detail)) failure.network_stage = 'tls';
      else if (/connect|socket|network/i.test(detail)) failure.network_stage = 'connection';
      else if (/redirect/i.test(detail)) failure.network_stage = 'redirect';
      else failure.network_stage = 'unknown';
      try {
        const control = await fetch('https://api.telegram.org/bot123:invalid_control_token/getMe', {
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        });
        failure.control_status = control.status;
      } catch {
        failure.control_status = 0;
      }
    }
    return json(failure, timeout ? 504 : 502);
  }
}

// 거짓말 탐지기·룬 사진을 보고 봇 대화에도 한 장 더 보낸다. 원래 전송과 무관하며 실패해도 원래 결과를 바꾸지 않는다.
// 비밀값 REPORT_BOT_TOKEN·REPORT_CHAT_ID가 없으면 보내지 않는다. REPORT_TOPIC_ID가 없거나 거절되면 칸 없이 보낸다.
const COPY_ALERT = /^(?:🚨 거짓말 탐지기|💎 룬 발견)/;
async function sendCopy(env, caption, photo) {
  try {
    if (!COPY_ALERT.test(caption) || !/^\d+:[\w-]+$/.test(env.REPORT_BOT_TOKEN ?? '') ||
        !/^[1-9]\d*$/.test(env.REPORT_CHAT_ID ?? '')) return null;
    const form = new FormData();
    form.set('chat_id', env.REPORT_CHAT_ID);
    form.set('caption', caption.split('\n사건 ')[0].slice(0, 900).trimEnd() + '\n\n📝 분류는 주식군 대화에서');
    form.set('photo', photo, 'maple-detection.jpg');
    const response = await telegram('sendPhoto', null, {
      TELEGRAM_BOT_TOKEN: env.REPORT_BOT_TOKEN,
      TELEGRAM_CHAT_ID: env.REPORT_CHAT_ID,
      TELEGRAM_TOPIC_ID: env.REPORT_TOPIC_ID,
    }, form);
    const data = await response.json();
    // 번호나 내용은 남기지 않는다.
    console.log('report_copy', response.status, data.result?.message_thread_id ? 'topic' : 'no_topic');
    return {ok:response.ok, topic:Boolean(data.result?.message_thread_id)};
  } catch {
    console.log('report_copy', 'error');
    return {ok:false};
  }
}

// 개인 링크 브라우저는 텔레그램으로 직접 보내므로 사본만 여기로 요청한다. 봇 토큰을 아는 쪽만 만들 수 있는 서명으로 확인한다.
async function copyRequest(request, env) {
  const bytes = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 2_000_000) return new Response(null, {status:413});
  let fields;
  try { fields = await request.formData(); }
  catch { return new Response(null, {status:400}); }
  const [caption, photo, at, sign] = ['caption','photo','at','sign'].map(name => fields.get(name));
  if (typeof caption !== 'string' || !/^\d{13}$/.test(at) || !/^[a-f0-9]{64}$/.test(sign) ||
      Math.abs(Date.now() - Number(at)) > 600000 || !env.TELEGRAM_BOT_TOKEN) return new Response(null, {status:401});
  const text = caption.replace(/\r\n?/g,'\n');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.TELEGRAM_BOT_TOKEN), {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
  const given = Uint8Array.from(sign.match(/../g), x => parseInt(x,16));
  if (!await crypto.subtle.verify('HMAC', key, given, encoder.encode('copy:' + at + ':' + text))) return new Response(null, {status:401});
  if (!photo?.size || photo.type !== 'image/jpeg' || !COPY_ALERT.test(text) || text.length > 1024) return new Response(null, {status:400});
  const result = await sendCopy(env, text, photo);
  return Response.json(result ?? {ok:false, skipped:true}, {headers:{'Cache-Control':'no-store'}});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const auth=request.headers.get('Authorization');
    if(url.pathname==='/connect' && !url.search && request.method==='GET')return mini();
    if(url.pathname==='/mini-issue' && !url.search && request.method==='POST'){
      if(!env.PAIRS||request.headers.get('Origin')!==url.origin||!(Number(request.headers.get('Content-Length'))<=8192))return json({ok:false},403);
      const proof=await ownerProof(await request.text(),env);
      if(!proof)return json({ok:false},403);
      const stub=env.PAIRS.get(env.PAIRS.idFromName('owner'));
      const result=await stub.fetch('https://internal/issue',{method:'POST',headers:{'X-Proof':proof}});
      return new Response(result.body,{status:result.status,headers:{'Cache-Control':'no-store','Content-Type':'application/json'}});
    }
    if(url.pathname==='/watch' && request.headers.get('Origin')===PAGE_ORIGIN &&
       request.headers.get('Upgrade')==='websocket' && !url.search && env.PAIRS){
      const protocol=request.headers.get('Sec-WebSocket-Protocol')||'';
      const match=/^mt1\.([a-f0-9]{24})\.(\d{13})\.([a-f0-9]{32})$/.exec(protocol);
      if(!match || +match[2]<=Date.now() || protocol!==await watchTicket(env,match[1],+match[2]))return json({ok:false},403);
      const stub=env.PAIRS.get(env.PAIRS.idFromName('owner'));
      const connection=await stub.fetch('https://internal/watch',{headers:{Upgrade:'websocket','X-Event':match[1]}});
      return new Response(null,{status:101,webSocket:connection.webSocket,headers:{'Sec-WebSocket-Protocol':protocol}});
    }
    if(url.pathname==='/unsure' && request.method==='POST' && env.PAIRS &&
       authorized(auth,env.ISSUER_SECRET) && request.headers.get('Content-Length')==='24'){
      const id=await request.text();
      if(!/^[a-f0-9]{24}$/.test(id))return json({ok:false},400);
      const stub=env.PAIRS.get(env.PAIRS.idFromName('owner'));
      return stub.fetch('https://internal/unsure',{method:'POST',headers:{'X-Event':id}});
    }
    if (url.pathname==='/issue' && !url.search && request.method==='POST' &&
        env.PAIRS && authorized(auth,env.ISSUER_SECRET)) {
      const stub=env.PAIRS.get(env.PAIRS.idFromName('owner'));
      const result=await stub.fetch('https://internal/issue',{method:'POST'});
      return json(await result.json(),result.status);
    }
    if (url.pathname==='/copy' && !url.search && request.method==='POST') return copyRequest(request, env);
    if (!['/telegram','/pair'].includes(url.pathname) || url.search || request.headers.get('Origin') !== PAGE_ORIGIN) {
      return new Response(null, {status:404});
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status:204,
        headers:{
          'Access-Control-Allow-Origin': PAGE_ORIGIN,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
          'Vary': 'Origin',
        },
      });
    }
    if (request.method !== 'POST') return json({ok:false, relay_error:'bad_request'}, 405);
    if (url.pathname==='/pair') {
      if(!env.PAIRS || Number(request.headers.get('Content-Length'))!==20) return json({ok:false},400);
      const code=await request.text();
      if(!/^[a-f0-9]{20}$/.test(code))return json({ok:false},400);
      const stub=env.PAIRS.get(env.PAIRS.idFromName('owner'));
      const result=await stub.fetch('https://internal/pair',{method:'POST',body:code});
      return json(await result.json(),result.status);
    }
    if (!authorized(auth, env.MAPLE_RELAY_KEY) && !await validDevice(auth,env)) {
      return json({ok:false, relay_error:'unauthorized'}, 401);
    }
    if (!/^\d+:[\w-]+$/.test(env.TELEGRAM_BOT_TOKEN ?? '') ||
        !/^[1-9]\d*$/.test(env.TELEGRAM_CHAT_ID ?? '') || env.TELEGRAM_THREAD_ID) {
      return json({ok:false, relay_error:'configuration'}, 503);
    }

    if (request.headers.get('Content-Type')?.startsWith('multipart/form-data;')) {
      const bytes = Number(request.headers.get('Content-Length'));
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 2_000_000) {
        return json({ok:false, relay_error:'bad_request'}, 413);
      }
      let fields;
      try { fields = await request.formData(); }
      catch { return json({ok:false, relay_error:'bad_request'}, 400); }
      const photo = fields.get('photo'), rawCaption = fields.get('caption');
      const caption = typeof rawCaption === 'string' ? rawCaption.replace(/\r\n?/g,'\n') : null;
      if (fields.get('method') !== 'sendPhoto' || !photo?.size || photo.type !== 'image/jpeg' ||
          typeof caption !== 'string' || !caption.trim() || caption.length > 1024) {
        return json({ok:false, relay_error:'bad_request'}, 400);
      }
      const original = await sendOriginal();
      // 원래 전송의 응답을 먼저 돌려주고 사본은 뒤에서 보낸다.
      const copy = sendCopy(env, caption, photo);
      ctx?.waitUntil?.(copy);
      return original;

      async function sendOriginal() {
      const check = await telegram('getChat', null, env);
      if (!check.ok) return check;
      if ((await check.json()).result?.type !== 'private') return json({ok:false, relay_error:'private_chat_required'}, 403);
      const outgoing = new FormData();
      outgoing.set('chat_id', env.TELEGRAM_CHAT_ID);
      outgoing.set('caption', caption);
      outgoing.set('photo', photo, 'maple-detection.jpg');
      const id=fields.get('reviewId');
      if (/^[a-f0-9]{24}$/.test(id) && caption.includes('\n사건 '+id+'\n감지 근거 ')) {
        await attachButtons(outgoing,env,id,caption);
      }
      const result=await telegram('sendPhoto', null, env, outgoing);
      if(result.ok && env.PAIRS && outgoing.has('reply_markup')){
        return json({ok:true,watch:await watchTicket(env,id)});
      }
      return result;
      }
    }

    let data;
    try {
      if (Number(request.headers.get('Content-Length')) > MAX_REQUEST_BYTES) throw Error();
      const raw = await request.text();
      if (raw.length > MAX_REQUEST_BYTES) throw Error();
      data = JSON.parse(raw);
    } catch {
      return json({ok:false, relay_error:'bad_request'}, 400);
    }
    if (!METHODS.has(data?.method) ||
        (data.method === 'sendMessage' && (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 4096))) {
      return json({ok:false, relay_error:'bad_request'}, 400);
    }
    return telegram(data.method, data.text, env);
  },
};
