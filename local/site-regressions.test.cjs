'use strict';
// 로컬 실행본의 기존 사이트 모듈 제공 범위와 PiP 상태 갱신 회귀 테스트.
// 실행: node --test local/site-regressions.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createServer,legacyPolicy,relayOrigin}=require('./server.cjs');
const {PipController}=require('../js/pipController.js');

async function withServer(run){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'maple-site-test-')),instance=await createServer({offline:true,cacheRoot:dir});
 await new Promise(r=>instance.server.listen(0,'127.0.0.1',r));const port=instance.server.address().port;
 const request=(url,method='GET')=>new Promise((resolve,reject)=>{const req=http.request({hostname:'127.0.0.1',port,path:encodeURI(url),method,headers:{host:'127.0.0.1:8765'}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));});req.on('error',reject);req.end();});
 try{await run(request);}finally{await new Promise(r=>instance.server.close(r));await fs.rm(dir,{recursive:true,force:true});}
}

test('기존 모드는 감시 모듈과 그 모듈이 쓰는 정밀 런타임 파일을 제공한다',()=>withServer(async request=>{
 for(const url of ['/legacy/js/monitors/main.js','/legacy/js/monitors/popup-recording.js','/legacy/js/monitors/state.js','/legacy/js/monitors/workers.js','/legacy/js/monitors/region-picker.js','/legacy/js/monitors/experience.worker.js','/legacy/js/monitors/sounds.json','/legacy/js/monitors/telegram-vault.js']){
  const res=await request(url);assert.equal(res.status,200,url);
 }
 assert.match((await request('/legacy/js/monitors/main.js')).headers['content-type'],/javascript/);
 // 워커는 자기 응답의 CSP를 따르므로 WebAssembly가 가능한 정책을, 문서용 모듈은 기존 정책을 받는다.
 assert.match((await request('/legacy/js/monitors/experience.worker.js')).headers['content-security-policy'],/'wasm-unsafe-eval'/);
 assert.doesNotMatch((await request('/legacy/js/monitors/main.js')).headers['content-security-policy'],/unsafe-eval/);
 // workers.js는 ../../precise/runtime/assets/ 상대경로, 워커 내부는 /maple-timer/precise/runtime/ 절대경로를 쓴다.
 const worker=await request('/legacy/precise/runtime/assets/runeDetection.worker-B_C0yRcq.js');assert.equal(worker.status,200);
 assert.match(worker.headers['content-security-policy'],/'wasm-unsafe-eval'/);
 const wasm=await request('/maple-timer/precise/runtime/vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm');assert.equal(wasm.status,200);assert.equal(wasm.headers['content-type'],'application/wasm');
 const sound=await request('/legacy/precise/runtime/sounds/adam-booster-expiry.m4a');assert.equal(sound.status,200);assert.equal(sound.headers['content-type'],'audio/mp4');
 assert.equal((await request('/maple-timer/precise/runtime/assets/runeDetection.worker-B_C0yRcq.js','HEAD')).status,200);
}));

test('추가 경로는 저장소 밖이나 허용되지 않은 파일로 넓어지지 않는다',()=>withServer(async request=>{
 assert.equal((await request('/legacy/js/monitors/../../local/server.cjs')).status,400);
 assert.equal((await request('/legacy/js/monitors/nested/x.js')).status,404);
 assert.equal((await request('/legacy/js/monitors/main.html')).status,404);
 assert.equal((await request('/legacy/local/server.cjs')).status,404);
 assert.equal((await request('/legacy/.git/config')).status,404);
 // 런타임 하위 폴더 밖이거나 허용 확장자가 아니면 런타임 경로로 처리하지 않는다.
 assert.notEqual((await request('/legacy/precise/runtime/build-info.json')).status,200);
 assert.notEqual((await request('/maple-timer/precise/runtime/assets/index.html')).status,200);
 assert.notEqual((await request('/maple-timer/precise/sw.js')).status,200);
 assert.equal((await request('/legacy/precise/runtime/assets/missing.js')).status,404);
}));

test('기존 모드 CSP는 중계 서버와 사용자 알림음만 추가로 허용한다',()=>withServer(async request=>{
 const csp=(await request('/legacy/index.html')).headers['content-security-policy'];
 assert.match(csp,/connect-src 'self' https:\/\/api\.telegram\.org https:\/\/\*\.workers\.dev;/);
 assert.match(csp,/media-src 'self' blob: data:;/);assert.match(csp,/worker-src 'self' blob:/);assert.match(csp,/object-src 'none'/);
 assert.doesNotMatch(csp,/unsafe-eval/);
 assert.equal(relayOrigin('https://relay.example.workers.dev'),'https://relay.example.workers.dev');
 for(const bad of ['http://relay.example.workers.dev','https://user:pw@relay.example','https://relay.example/telegram','not a url',''])assert.equal(relayOrigin(bad),'https://*.workers.dev',bad);
 assert.match(legacyPolicy('https://relay.example.workers.dev'),/connect-src 'self' https:\/\/api\.telegram\.org https:\/\/relay\.example\.workers\.dev;/);
}));

test('PiP 경고색은 정밀 룬 발견을 포함하고 오류 문구는 제외한다',()=>{
 const detected={classList:{contains:name=>name==='detected'}},idle={classList:{contains:()=>false}};
 const cases=[['룬 발견',idle,true],['미니맵에서 룬이 감지됐어요.',idle,true],['🚨 룬 감지됨! (마름모 형태, 12픽셀)',idle,true],['🚨 원형 클릭형 거짓말 탐지기 감지',idle,true],
  ['정밀 미니맵 감시 중',idle,false],['🟢 거탐 감시 중 (재알림 제한 중)',idle,false],['감지 오류 · 모델 응답 시간 초과',idle,false],['거탐 영상 준비 실패',idle,false],['화면 공유 대기',idle,false],['임의 문구',detected,true]];
 for(const [text,element,expected] of cases)assert.equal(PipController.isAlertStatus(text,element),expected,text);
});

test('Document PiP 갱신은 메인 문서 rAF가 아니라 PiP 창 타이머로 돈다',()=>{
 const makeEl=()=>({textContent:'',className:''});
 const pills={'rune-status-pill':{textContent:'정밀 미니맵 감시 중',classList:{contains:()=>false}},'popup-status-pill':{textContent:'🟢 거탐 감시 중',classList:{contains:()=>false}}};
 const saved={document:global.document,requestAnimationFrame:global.requestAnimationFrame};
 global.document={getElementById:id=>pills[id]||null,createElement:()=>({getContext:()=>({})})};
 let rafCalls=0;global.requestAnimationFrame=()=>{rafCalls++;};
 try{
  const pipEls={'pip-rune-pill':makeEl(),'pip-popup-pill':makeEl()},timers=new Map();let nextId=1,cleared=[];
  const pipWindow={document:{getElementById:id=>pipEls[id]},setInterval:(fn,ms)=>{assert.equal(ms,250);timers.set(nextId,fn);return nextId++;},clearInterval:id=>{cleared.push(id);timers.delete(id);}};
  const pip=new PipController();pip.pipWindow=pipWindow;pip.isPipActive=true;pip.startUpdateLoop();
  assert.equal(rafCalls,0);assert.equal(timers.size,1);assert.equal(pipEls['pip-rune-pill'].className,'alert-pill');
  // 메인 탭이 숨겨진 동안 상태가 바뀌어도 PiP 창 타이머 한 번이면 반영된다.
  pills['rune-status-pill'].textContent='룬 발견';[...timers.values()][0]();
  assert.equal(pipEls['pip-rune-pill'].textContent,'룬: 룬 발견');assert.equal(pipEls['pip-rune-pill'].className,'alert-pill warn');
  pip.startUpdateLoop();assert.equal(timers.size,1,'재시작 시 이전 타이머 정리');
  pip.stopUpdateLoop();assert.equal(timers.size,0);assert.equal(cleared.length,2);
 }finally{global.document=saved.document;global.requestAnimationFrame=saved.requestAnimationFrame;}
});
