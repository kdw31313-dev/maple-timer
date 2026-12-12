'use strict';
// 로컬 정밀 모드(/precise)의 기존 거탐 → 텔레그램 전달 회귀 테스트. 실제 전송 없이 fetch를 가로챈다.
// 실행: node --test local/precise-telegram.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http'),vm=require('node:vm');
const {createServer,preciseDocumentPolicy}=require('./server.cjs');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const FAKE={enabled:true,botToken:'111:fake_token_for_tests',chatId:'12345',threadId:''};

function storage(initial={}){const map=new Map(Object.entries(initial));return{getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};}
function element(){const children=[];return{children,style:{},textContent:'',append(...x){children.push(...x);},setAttribute(k,v){this[k]=v;},addEventListener(){},querySelector:()=>null};}

// 정밀 모드 페이지에 주입되는 순서(기존 감지기 → telegramNotifier → popup-bridge)를 그대로 실행한다.
function precisePage({saved=FAKE,monitors,respond}={}){
 const requests=[],nav=element();
 const local=storage({...(saved?{maple_timer_telegram_config:JSON.stringify(saved)}:{}),...(monitors?{'maple-native-monitors-v1':JSON.stringify(monitors)}:{})});
 const document={readyState:'complete',querySelector:s=>s==='.local-mode-nav'?nav:null,querySelectorAll:()=>[],createElement:()=>element(),addEventListener(){}};
 const window={addEventListener(){}};
 const ctx=vm.createContext({window,document,navigator:{mediaDevices:{}},localStorage:local,URL,URLSearchParams,FormData,AbortSignal,Intl,Date,Map,Set,Promise,console,setTimeout,clearTimeout,
  fetch:async(url,options)=>{requests.push({url:String(url),body:options.body});const r=respond?respond(url):{status:200,body:{ok:true,result:{type:'private',id:12345,message_id:7,chat:{id:12345}}}};return{ok:r.status<300,status:r.status,json:async()=>r.body};}});
 window.window=window;window.document=document;window.localStorage=local;
 vm.runInContext(read('js/imageAnalyzer.js'),ctx);
 vm.runInContext(read('js/telegramNotifier.js'),ctx);
 window.telegramNotifier.capturePhoto=async()=>new Blob(['frame'],{type:'image/jpeg'});
 vm.runInContext(read('local/popup-bridge.js'),ctx);
 const telegramStatus=nav.children.find(x=>x.className==='local-telegram-status');
 return{window,requests,telegramStatus,settle:()=>new Promise(r=>setTimeout(r,10))};
}

test('/precise 문서는 텔레그램 전송기를 브리지보다 먼저 싣고, 문서 CSP에만 텔레그램·중계 출처를 더한다',async()=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'maple-precise-tg-')),instance=await createServer({offline:true,cacheRoot:dir});
 await new Promise(r=>instance.server.listen(0,'127.0.0.1',r));const port=instance.server.address().port;
 const get=url=>new Promise((resolve,reject)=>{http.get({hostname:'127.0.0.1',port,path:encodeURI(url),headers:{host:'127.0.0.1:8765'}},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));}).on('error',reject);});
 try{
  const page=await get('/precise');assert.equal(page.status,200);
  const notifierAt=page.body.indexOf('/legacy/js/telegramNotifier.js'),bridgeAt=page.body.indexOf('/local/popup-bridge.js');
  assert.ok(notifierAt>0&&notifierAt<bridgeAt,'telegramNotifier가 popup-bridge보다 먼저 실행돼야 한다');
  assert.match(page.headers['content-security-policy'],/connect-src 'self' blob: https:\/\/api\.telegram\.org https:\/\/\*\.workers\.dev;/);
  assert.equal((await get('/legacy/js/telegramNotifier.js')).status,200);
  const worker=await get('/legacy/precise/runtime/assets/runeDetection.worker-B_C0yRcq.js');
  assert.match(worker.headers['content-security-policy'],/connect-src 'self' blob:;/,'워커·자산은 외부 연결을 허용하지 않는다');
  assert.match(preciseDocumentPolicy('https://relay.example.workers.dev'),/connect-src 'self' blob: https:\/\/api\.telegram\.org https:\/\/relay\.example\.workers\.dev;/);
 }finally{await new Promise(r=>instance.server.close(r));await fsp.rm(dir,{recursive:true,force:true});}
});

test('정밀 모드의 실제 거탐 확정은 텔레그램으로 한 번만 가고, 재알림은 소리만 낸다',async()=>{
 const page=precisePage();
 assert.equal(page.telegramStatus.textContent,'텔레그램: 거탐 알림 대기');
 page.window.imageAnalyzer.triggerPopupStructureAlert('원형 클릭형 거짓말 탐지기');
 await page.settle();
 assert.equal(page.requests.length,2);
 assert.match(page.requests[1].url,/^https:\/\/api\.telegram\.org\/bot111:fake_token_for_tests\/sendPhoto$/);
 assert.equal(page.requests[1].body.get('chat_id'),'12345');
 assert.match(page.requests[1].body.get('caption'),/🚨 거짓말 탐지기[\s\S]*원형 클릭형 거짓말 탐지기가 감지되었습니다/);
 assert.equal(page.telegramStatus.textContent,'텔레그램: 거탐 알림 전송됨');
 page.window.imageAnalyzer.triggerPopupStructureAlert('원형 클릭형 거짓말 탐지기',{telegram:false,repeat:true});
 await page.settle();
 assert.equal(page.requests.length,2,'재알림은 텔레그램으로 보내지 않는다');
});

test('연결 설정이 없으면 보내지 않고 기존 모드 개인 링크 연결 방법을 보여 준다',async()=>{
 const page=precisePage({saved:null});
 assert.match(page.telegramStatus.textContent,/연결 설정 없음/);
 page.window.imageAnalyzer.triggerPopupStructureAlert('비올레타');await page.settle();
 assert.equal(page.requests.length,0);
 assert.match(page.telegramStatus.textContent,/\/legacy\/index\.html.*#telegram-key/);
});

test('기존 모드의 거탐 텔레그램 끄기와 자동 알림 끄기를 정밀 모드도 따른다',async()=>{
 const off=precisePage({monitors:{version:1,items:{popup:{telegram:false}}}});
 assert.equal(off.telegramStatus.textContent,'텔레그램: 거탐 전송 꺼짐');
 off.window.imageAnalyzer.triggerPopupStructureAlert('비올레타');await off.settle();
 assert.equal(off.requests.length,0);assert.match(off.telegramStatus.textContent,/거탐 텔레그램 알림이 꺼져/);
 const disabled=precisePage({saved:{...FAKE,enabled:false}});
 disabled.window.imageAnalyzer.triggerPopupStructureAlert('비올레타');await disabled.settle();
 assert.equal(disabled.requests.length,0);assert.match(disabled.telegramStatus.textContent,/자동 텔레그램 알림이 꺼져/);
});

test('중계 설정은 중계 주소로 보내고, 거부 응답은 실패 이유를 화면에 남긴다',async()=>{
 const relay=precisePage({saved:{enabled:true,relayUrl:'https://relay.example.workers.dev/telegram',relayKey:'A'.repeat(43)}});
 relay.window.imageAnalyzer.triggerPopupStructureAlert('비올레타');await relay.settle();
 assert.equal(relay.requests.length,2);assert.match(relay.requests[0].url,/^https:\/\/relay\.example\.workers\.dev\/telegram/);
 const denied=precisePage({respond:()=>({status:403,body:{ok:false,error_code:403,description:'Forbidden: bot was blocked'}})});
 denied.window.imageAnalyzer.triggerPopupStructureAlert('비올레타');await denied.settle();
 assert.equal(denied.requests.length,1);
 assert.match(denied.telegramStatus.textContent,/^텔레그램: 봇이 차단되었거나/);
});
