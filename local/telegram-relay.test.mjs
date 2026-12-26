import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import relay from '../relay/worker.mjs';

const site = 'https://kdw31313-dev.github.io';
const relayUrl = 'https://maple-test.workers.dev/telegram';
const relayKey = 'R'.repeat(43);
const env = {
  MAPLE_RELAY_KEY: relayKey,
  TELEGRAM_BOT_TOKEN: '123:fixture_token',
  TELEGRAM_CHAT_ID: '2468',
  TELEGRAM_THREAD_ID: undefined,
};

function browserRequest(body, headers = {}) {
  return new Request(relayUrl, {
    method: 'POST',
    headers: {Origin:site, Authorization:'Bearer '+relayKey, 'Content-Type':'application/json', ...headers},
    body: JSON.stringify(body),
  });
}

test('relay requires the private key and origin and rejects malformed and unauthenticated requests', async () => {
  for (const [request, status] of [
    [browserRequest({method:'sendMessage',text:'test'},{Authorization:'Bearer wrong'}),401],
    [browserRequest({method:'sendMessage',text:'test'},{Origin:'https://unrelated.example'}),404],
    [browserRequest({method:'sendPhoto'}),400],
    [browserRequest({method:'sendMessage',text:' '.repeat(40)}),400],
  ]) {
    assert.equal((await relay.fetch(request, env)).status, status);
  }
  const preflight = await relay.fetch(new Request(relayUrl,{method:'OPTIONS',headers:{Origin:site}}),env);
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),site);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'),/Authorization/);
});

test('browser test and all detector alerts use the relay and receive the Telegram receipt', async t => {
  const calls = [];
  const messages = [];
  const alerts = [
    ['rune','모의 룬 감지','💎 룬 발견'],
    ['popup','모의 거탐 감지','🚨 거짓말 탐지기'],
    ['buff','경험치 쿠폰 종료까지 10초','⏳ 버프 종료 임박'],
    ['exp','경험치가 10초 동안 오르지 않았어요.','📉 경험치 정체'],
  ];
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const url = new URL(address);
    assert.equal(url.origin, 'https://api.telegram.org');
    assert.equal(options.redirect, 'manual');
    assert.ok(url.pathname.startsWith('/bot'+env.TELEGRAM_BOT_TOKEN+'/'));
    const method = url.pathname.split('/').at(-1);
    calls.push(method);
    if (method === 'getMe') return Response.json({ok:true,result:{id:123}});
    if (method === 'getChat') {
      assert.equal(options.method,'GET');
      assert.equal(url.searchParams.get('chat_id'),env.TELEGRAM_CHAT_ID);
      assert.equal(url.searchParams.has('message_thread_id'),false);
      return Response.json({ok:true,result:{type:'private'}});
    }
    assert.equal(options.method,'POST');
    const body = JSON.parse(options.body);
    assert.equal(body.chat_id,env.TELEGRAM_CHAT_ID);
    assert.equal(body.message_thread_id,env.TELEGRAM_THREAD_ID);
    messages.push(body.text);
    return Response.json({ok:true,result:{
      chat:{id:2468},message_id:42,
    }});
  });

  const window = {};
  runInNewContext(readFileSync(new URL('../js/telegramNotifier.js', import.meta.url),'utf8'),{
    window, URL, URLSearchParams, AbortSignal,
    localStorage:{getItem:()=>JSON.stringify({relayUrl,relayKey})},
    fetch: async (address, options) => {
      assert.equal(address,relayUrl);
      assert.equal(options.headers.Authorization,'Bearer '+relayKey);
      assert.doesNotMatch(options.body,/chat_id|thread_id|fixture_token/);
      return relay.fetch(new Request(address,{...options,headers:{...options.headers,Origin:site}}),env);
    },
  });
  const testResult = await window.telegramNotifier.sendTestMessage();
  assert.equal(testResult.messageUrl,undefined);
  assert.match(messages[0],/^🔔 알림 전송 테스트/);
  for (const [category,detail,title] of alerts) {
    const result = await window.telegramNotifier.sendAlert(detail,category);
    assert.equal(result.messageUrl,testResult.messageUrl);
    assert.equal(messages.at(-1).split('\n')[0],title);
    assert.ok(messages.at(-1).includes(detail));
    assert.match(messages.at(-1),/🕒 발생 시각/);
  }
  assert.deepEqual(calls,['getMe','getChat',...Array(5).fill(['getChat','sendMessage']).flat()]);
});

test('relay controls the destination and marks upstream timeouts as uncertain', async t => {
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.chat_id,env.TELEGRAM_CHAT_ID);
    assert.equal(body.message_thread_id,env.TELEGRAM_THREAD_ID);
    throw new DOMException('timeout','TimeoutError');
  });
  const response = await relay.fetch(browserRequest({
    method:'sendMessage',text:'test',chat_id:'-1000000',message_thread_id:'1',
  }),env);
  assert.equal(response.status,504);
  assert.equal((await response.json()).relay_error,'telegram_timeout');
});

test('photo relay uses the verified private destination and ignores client routing fields', async t => {
  const targets = [];
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const method = new URL(address).pathname.split('/').at(-1);
    targets.push(method);
    if (method === 'getChat') return Response.json({ok:true,result:{type:'private',id:2468}});
    assert.equal(method,'sendPhoto');
    assert.equal(options.body.get('chat_id'),env.TELEGRAM_CHAT_ID);
    assert.equal(options.body.has('message_thread_id'),false);
    assert.equal(options.body.get('photo').type,'image/jpeg');
    return Response.json({ok:true,result:{message_id:8}});
  });
  function photoRequest() {
    const fields=new FormData();
    fields.set('method','sendPhoto');
    fields.set('caption','감지 영역');
    fields.set('photo',new Blob(['fixture'],{type:'image/jpeg'}),'shot.jpg');
    fields.set('chat_id','-100123');
    return new Request(relayUrl,{method:'POST',body:fields,headers:{
      Origin:site,Authorization:'Bearer '+relayKey,'Content-Length':'1024',
    }});
  }
  const denied=await relay.fetch(photoRequest(),{...env,TELEGRAM_CHAT_ID:'-100123'});
  assert.equal(denied.ok,false);
  assert.deepEqual(targets,[]);
  const sent=await relay.fetch(photoRequest(),env);
  assert.equal(sent.ok,true);
  assert.deepEqual(targets,['getChat','sendPhoto']);
});

test('topic secret routes alerts, and a missing, invalid or rejected topic never loses one', async t => {
  let sent = [], reject = null;
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    if (address.includes('/getChat')) {
      assert.equal(new URL(address).searchParams.has('message_thread_id'), false);
      return Response.json({ok:true,result:{type:'private',id:2468}});
    }
    const form = options.body instanceof FormData;
    const body = form ? Object.fromEntries(options.body) : JSON.parse(options.body);
    sent.push(body.message_thread_id ?? null);
    assert.equal(body.chat_id, env.TELEGRAM_CHAT_ID);
    if (form) {
      assert.equal(await body.photo.text(), 'fixture');
      assert.equal(body.caption, '감지 영역');
    } else assert.equal(body.text, '룬 감지');
    if (reject === 'timeout') throw new DOMException('timeout','TimeoutError');
    if (body.message_thread_id && reject) return Response.json({ok:false,error_code:reject,description:'message thread not found'},{status:reject});
    return Response.json({ok:true,result:{message_id:9,chat:{id:2468}}});
  });
  const photo = () => {
    const fields = new FormData();
    fields.set('method','sendPhoto');
    fields.set('caption','감지 영역');
    fields.set('message_thread_id','999');
    fields.set('photo',new Blob(['fixture'],{type:'image/jpeg'}),'shot.jpg');
    return new Request(relayUrl,{method:'POST',body:fields,headers:{Origin:site,Authorization:'Bearer '+relayKey,'Content-Length':'1024'}});
  };
  const text = () => browserRequest({method:'sendMessage',text:'룬 감지',message_thread_id:'999'});
  const run = async (request, topic) => {
    sent = [];
    return (await relay.fetch(request,{...env,TELEGRAM_TOPIC_ID:topic})).status;
  };
  for (const make of [photo,text]) {
    reject = null;
    assert.equal(await run(make(),' 31\n'),200);
    assert.deepEqual(sent,['31']);
    for (const bad of [undefined,'','0','-3','abc','3.1']) {
      assert.equal(await run(make(),bad),200);
      assert.deepEqual(sent,[null]);
    }
    for (reject of [400,403,429]) {
      assert.equal(await run(make(),'31'),200);
      assert.deepEqual(sent,['31',null]);
    }
    reject = 'timeout';
    assert.equal(await run(make(),'31'),504);
    assert.deepEqual(sent,['31']);
  }
});

const report = {REPORT_BOT_TOKEN:'999:report_fixture',REPORT_CHAT_ID:'1357',REPORT_TOPIC_ID:'31'};
const popupCaption = '🚨 거짓말 탐지기\n────────────\n감지\n사건 '+'a'.repeat(24)+'\n감지 근거 1\n[]';
function alertPhoto(caption = popupCaption) {
  const fields = new FormData();
  fields.set('method','sendPhoto');
  fields.set('caption',caption);
  fields.set('reviewId','a'.repeat(24));
  fields.set('photo',new Blob(['fixture'],{type:'image/jpeg'}),'shot.jpg');
  return new Request(relayUrl,{method:'POST',body:fields,headers:{Origin:site,Authorization:'Bearer '+relayKey,'Content-Length':'1024'}});
}
function mockTelegram(t, {copy, original} = {}) {
  const sent = [];
  t.mock.method(globalThis,'fetch',async (address,{body}) => {
    if (address.includes('/getChat')) return Response.json({ok:true,result:{type:'private',id:2468}});
    const isCopy = address.includes(report.REPORT_BOT_TOKEN);
    const row = {isCopy, ...Object.fromEntries(body)};
    sent.push(row);
    const custom = await (isCopy ? copy : original)?.(row);
    return custom ?? Response.json({ok:true,result:{message_id:9,message_thread_id:row.message_thread_id}});
  });
  return sent;
}

test('report copy follows the unchanged original without buttons', async t => {
  const sent = mockTelegram(t), waits = [];
  const response = await relay.fetch(alertPhoto(),{...env,...report},{waitUntil:p=>waits.push(p)});
  assert.equal(response.status,200);
  await Promise.all(waits);
  assert.deepEqual(sent.map(x=>x.isCopy),[false,true]);
  assert.equal(sent[0].chat_id,'2468');
  assert.equal(sent[0].caption,popupCaption);
  assert.equal(sent[0].message_thread_id,undefined);
  assert.equal(JSON.parse(sent[0].reply_markup).inline_keyboard[0].length,3);
  assert.equal(sent[1].chat_id,'1357');
  assert.equal(sent[1].message_thread_id,'31');
  assert.equal(sent[1].reply_markup,undefined);
  assert.equal(sent[1].caption,'🚨 거짓말 탐지기\n────────────\n감지\n\n📝 분류는 주식군 대화에서');
  assert.equal(await sent[1].photo.text(),'fixture');
});

test('a hanging or failing copy never delays or changes the original, and a rejected topic retries without it', async t => {
  let mode = 'hang';
  const sent = mockTelegram(t,{copy:row => mode==='hang' ? new Promise(()=>{}) : mode==='throw' ? Promise.reject(Error('x')) :
    mode==='topic' && row.message_thread_id ? Response.json({ok:false,error_code:400},{status:400}) :
    mode==='deny' ? Response.json({ok:false,error_code:403},{status:403}) : undefined});
  for (mode of ['hang','throw','deny','topic']) {
    sent.length = 0;
    const waits = [];
    const response = await relay.fetch(alertPhoto(),{...env,...report},{waitUntil:p=>waits.push(p)});
    assert.equal(response.status,200);
    assert.equal(waits.length,1);
    if (mode !== 'hang') await Promise.all(waits);
    if (mode === 'topic') assert.deepEqual(sent.map(x=>x.message_thread_id),[undefined,'31',undefined]);
  }
});

test('no copy without secrets or for other alerts, and an original failure is still reported', async t => {
  let fail = false;
  const sent = mockTelegram(t,{original:()=>fail ? Response.json({ok:false,error_code:403},{status:403}) : undefined});
  const run = async (caption, extra) => {
    sent.length = 0;
    const waits = [];
    const response = await relay.fetch(alertPhoto(caption),{...env,...extra},{waitUntil:p=>waits.push(p)});
    await Promise.all(waits);
    return [response.status, ...sent.map(x=>x.isCopy)];
  };
  assert.deepEqual(await run(popupCaption,{}),[200,false]);
  assert.deepEqual(await run(popupCaption,{...report,REPORT_CHAT_ID:''}),[200,false]);
  assert.deepEqual(await run('📉 경험치 정체\n본문',report),[200,false]);
  assert.deepEqual(await run('💎 룬 발견\n본문',report),[200,false,true]);
  fail = true;
  assert.deepEqual(await run(popupCaption,report),[403,false,true]);
});

test('direct private link asks for a signed copy that forged requests cannot make', async t => {
  const direct = [], copies = [];
  let copyDown = false;
  const window = {};
  runInNewContext(readFileSync(new URL('../js/telegramNotifier.js', import.meta.url),'utf8'),{
    window, URL, URLSearchParams, AbortSignal, FormData, TextEncoder, crypto,
    localStorage:{getItem:()=>JSON.stringify({enabled:true,botToken:env.TELEGRAM_BOT_TOKEN,chatId:'2468'})},
    fetch:async (address,options) => {
      if (address.endsWith('/copy')) {
        assert.equal(direct.at(-1),'sendPhoto');
        assert.equal(options.mode,'no-cors');
        copies.push(options.body);
        if (copyDown) throw TypeError('offline');
        return new Response();
      }
      direct.push(address.split('/').at(-1).split('?')[0]);
      return Response.json({ok:true,result:{type:'private',id:2468,chat:{id:2468},message_id:3}});
    },
  });
  const notifier = window.telegramNotifier;
  notifier.capturePhoto = async () => new Blob(['fixture'],{type:'image/jpeg'});
  assert.equal((await notifier.sendDetectionPhoto('모의 룬','rune')).ok,true);
  assert.equal((await notifier.sendDetectionPhoto('모의 경험치','exp')).ok,true);
  await new Promise(r=>setTimeout(r,30));
  assert.equal(copies.length,1);
  copyDown = true;
  assert.equal((await notifier.sendDetectionPhoto('모의 거탐','popup')).ok,true);

  const sent = mockTelegram(t);
  const post = body => relay.fetch(new Request('https://maple-test.workers.dev/copy',{method:'POST',body,headers:{'Content-Length':'1024'}}),{...env,...report});
  const accepted = await post(copies[0]);
  assert.deepEqual([accepted.status,await accepted.json()],[200,{ok:true,topic:true}]);
  assert.deepEqual(sent.map(x=>x.isCopy),[true]);
  for (const [name,value] of [['caption','🚨 거짓말 탐지기 위조'],['at',String(Date.now()-700000)],['sign','0'.repeat(64)]]) {
    const forged = new FormData();
    for (const [k,v] of copies[0]) forged.set(k,v);
    forged.set(name,value);
    assert.equal((await post(forged)).status,401);
  }
  assert.equal(sent.length,1);
});
