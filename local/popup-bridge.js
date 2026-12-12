/* Integration adapter: shares the original page's user-selected stream with the existing popup detector. */
(function(root){
 'use strict';
 class PopupBridge{
  constructor({video,canvas,analyzer,onStatus,isPaused=()=>false,now=()=>Date.now(),schedule=setTimeout,cancel=clearTimeout}){
   Object.assign(this,{video,canvas,analyzer,onStatus,isPaused,now,schedule,cancel});this.enabled=true;this.stream=null;this.timer=null;this.generation=0;this.lastErrorAt=0;this.wasPaused=false;
  }
  attach(stream){this.detach();this.stream=stream;this.video.srcObject=stream;this.analyzer.reset();const generation=this.generation;for(const track of stream.getVideoTracks())track.addEventListener('ended',()=>{if(generation===this.generation)this.detach();},{once:true});Promise.resolve(this.video.play()).then(()=>{if(generation===this.generation)this.tick(generation);}).catch(e=>this.onStatus('거탐 영상 준비 실패: '+e.message));}
  detach(){this.generation++;if(this.timer!==null)this.cancel(this.timer);this.timer=null;this.video.pause();this.video.srcObject=null;this.stream=null;this.analyzer.reset();this.onStatus('거탐: 화면 공유 대기');}
  setEnabled(enabled){this.enabled=enabled;this.analyzer.reset();this.onStatus(enabled?(this.stream?'거탐 감시 중':'거탐: 화면 공유 대기'):'거탐 감시 꺼짐');}
  tick(generation){if(generation!==this.generation||!this.stream)return;const paused=this.isPaused();if(paused&&!this.wasPaused){this.analyzer.reset();this.onStatus('거탐: 전체 비활성화');}this.wasPaused=paused;if(this.enabled&&!paused&&this.video.readyState>=2){try{const ctx=this.canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(this.video,0,0,240,135);this.analyzer.processPopupStructureFrame(ctx.getImageData(0,0,240,135));}catch(e){if(this.now()-this.lastErrorAt>5000){this.lastErrorAt=this.now();this.onStatus('거탐 분석 오류: '+e.message);}}}this.timer=this.schedule(()=>this.tick(generation),300);}
 }
 // 정밀 모드(/precise)에는 기존 사이트의 audioNotifier가 없다. 기존 거탐 감지기는 window.audioNotifier.notify(message,'popup',options)로
 // 알리므로 같은 이름의 작은 알림기를 두어, 첫 알림만 텔레그램으로 보내고(options.telegram===false인 재알림은 소리만) 결과를 화면에 남긴다.
 // 텔레그램 연결 정보는 같은 출처(127.0.0.1:8765)의 기존 모드 개인 링크가 저장한 설정을 telegramNotifier가 그대로 읽는다.
 const MONITORS_KEY='maple-native-monitors-v1';
 function popupTelegramEnabled(storage){try{const saved=JSON.parse(storage?.getItem(MONITORS_KEY));return saved?.version!==1||saved.items?.popup?.telegram!==false;}catch{return true;}}
 async function sendPopupTelegram({notifier,message,storage,evidence}){
  if(!notifier||typeof notifier.sendDetectionPhoto!=='function')return{ok:false,message:'텔레그램 모듈을 불러오지 못했습니다. 페이지를 새로고침하세요.'};
  if(!popupTelegramEnabled(storage))return{ok:false,skipped:true,message:'거탐 텔레그램 알림이 꺼져 있습니다 (기존 모드 감시 설정).'};
  notifier.syncSavedConfig?.();
  try{notifier.getTarget();}catch{return{ok:false,missingConfig:true,message:'텔레그램 연결 설정이 없습니다. 같은 주소의 기존 모드(/legacy/index.html)를 개인 실행 링크(#telegram-key=…)로 한 번 열어 연결하세요.'};}
  if(!notifier.config?.enabled)return{ok:false,skipped:true,message:'자동 텔레그램 알림이 꺼져 있습니다. 기존 모드에서 자동 알림 받기를 켜세요.'};
  try{const result=await notifier.sendDetectionPhoto(message,'popup',evidence);return result?.skipped&&!result.message?{...result,message:'같은 거탐 알림을 방금 보냈습니다.'}:(result||{ok:false,message:'전송 결과를 확인하지 못했습니다.'});}
  catch(e){return{ok:false,message:'텔레그램 전송 중 오류: '+e.message};}
 }
 function createPopupNotifier({getNotifier,storage,playAlert,onTelegram,video}){
  return{notify(message,category,options={}){
   if(category!=='popup')return;
   try{playAlert(message,options);}catch{}
   if(options?.telegram===false)return;
   return sendPopupTelegram({notifier:getNotifier(),message,storage,evidence:{video,...options.evidence}}).then(result=>{try{onTelegram(result);}catch{}return result;});
  }};
 }
 function wrapCapture(devices,attach){
  if(!devices||typeof devices.getDisplayMedia!=='function')return()=>{};
  const original=devices.getDisplayMedia;
  const wrapped=async function(...args){const stream=await original.apply(this,args);try{attach(stream);}catch(e){console.error('기존 거탐 연결 실패',e);}return stream;};
  devices.getDisplayMedia=wrapped;return()=>{if(devices.getDisplayMedia===wrapped)devices.getDisplayMedia=original;};
 }
 if(typeof module==='object'&&module.exports){module.exports={PopupBridge,wrapCapture,sendPopupTelegram,createPopupNotifier,popupTelegramEnabled};return;}
 const init=()=>{
  const analyzer=root.imageAnalyzer;if(!analyzer)return;
  const nav=document.querySelector('.local-mode-nav'),label=document.createElement('label'),toggle=document.createElement('input'),status=document.createElement('span');
  toggle.type='checkbox';toggle.checked=localStorage.getItem('local-popup-enabled')!=='false';label.append(toggle,' 기존 거탐 함께 감시');status.textContent='거탐: 화면 공유 대기';nav.append(label,status);
  const video=document.createElement('video'),canvas=document.createElement('canvas');video.muted=true;video.playsInline=true;canvas.width=240;canvas.height=135;
  const bridge=new PopupBridge({video,canvas,analyzer,onStatus:text=>{status.textContent=text;},isPaused:()=>[...document.querySelectorAll('label')].some(label=>label.textContent.includes('전체 비활성화')&&label.querySelector('input')?.checked)});
  root.screenCaptureManager={get isStreaming(){return!!bridge.stream;}};
  let audio=null;
  const unlock=()=>{if(!audio){const AudioCtx=root.AudioContext||root.webkitAudioContext;if(AudioCtx)audio=new AudioCtx();}if(audio?.state==='suspended')audio.resume().catch(()=>{});};
  document.addEventListener('pointerdown',unlock,{once:true});
  const telegramStatus=document.createElement('span');telegramStatus.className='local-telegram-status';telegramStatus.setAttribute('role','status');nav.append(telegramStatus);
  const playAlert=()=>{const master=document.querySelector('[aria-label^="마스터 볼륨"]')?.getAttribute('aria-label')?.match(/(\d+)%/);const volume=master?Math.min(1,Number(master[1])/100):1;if(volume<=0)return;
   try{if(audio){const osc=audio.createOscillator(),gain=audio.createGain();osc.type='square';osc.frequency.value=880;gain.gain.value=.12*volume;osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+.6);}if('speechSynthesis'in root){const utterance=new SpeechSynthesisUtterance('거짓말 탐지기가 감지되었습니다. 화면을 확인하세요.');utterance.lang='ko-KR';utterance.volume=volume;speechSynthesis.speak(utterance);}}catch(e){status.textContent+=' · 소리 확인 필요';}};
  const showTelegram=result=>{telegramStatus.textContent='텔레그램: '+(result.ok?'거탐 알림 전송됨':(result.message||'전송하지 못했습니다.'));telegramStatus.style.color=result.ok?'':'#ffb5ad';};
  if(!root.audioNotifier)root.audioNotifier=createPopupNotifier({getNotifier:()=>root.telegramNotifier,storage:localStorage,playAlert,onTelegram:showTelegram,video});
  // 연결 설정이 없으면 감지 전에 미리 알려 둔다(전송은 하지 않는다).
  {const notifier=root.telegramNotifier;let ready=false;try{notifier?.getTarget();ready=Boolean(notifier);}catch{}
   telegramStatus.textContent=!notifier?'텔레그램: 모듈 없음':!ready?'텔레그램: 연결 설정 없음 · 기존 모드에서 개인 실행 링크로 연결':!notifier.config.enabled?'텔레그램: 자동 알림 꺼짐':!popupTelegramEnabled(localStorage)?'텔레그램: 거탐 전송 꺼짐':'텔레그램: 거탐 알림 대기';}
  analyzer.onPopupStatusChange=(text,detected)=>{status.textContent=text;status.style.color=detected?'#ffb5ad':'';};
  bridge.setEnabled(toggle.checked);toggle.addEventListener('change',()=>{localStorage.setItem('local-popup-enabled',String(toggle.checked));bridge.setEnabled(toggle.checked);});
  const restore=wrapCapture(navigator.mediaDevices,stream=>bridge.attach(stream));
  root.addEventListener('pagehide',()=>{restore();bridge.detach();},{once:true});
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(typeof window==='object'?window:globalThis);
