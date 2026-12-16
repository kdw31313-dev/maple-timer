const bytes=new TextEncoder();
async function mac(key,value){
 const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return new Uint8Array(await crypto.subtle.sign('HMAC',k,bytes.encode(value)));
}
export async function ownerProof(raw,env){
 if(!raw||raw.length>8192||!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_CHAT_ID)return null;
 const data=new URLSearchParams(raw),hash=data.get('hash');
 if(!/^[a-f0-9]{64}$/.test(hash||'')||data.size!==new Set(data.keys()).size)return null;
 data.delete('hash');data.sort();
 const age=Date.now()/1000-Number(data.get('auth_date'));
 if(!Number.isFinite(age)||age< -15||age>120||!data.get('query_id'))return null;
 const key=await mac(bytes.encode('WebAppData'),env.TELEGRAM_BOT_TOKEN);
 const digest=await mac(key,Array.from(data,([k,v])=>k+'='+v).join('\n'));
 let diff=0;
 for(let i=0;i<32;i++)diff|=digest[i]^parseInt(hash.slice(2*i,2*i+2),16);
 if(diff)return null;
 try{
  const user=JSON.parse(data.get('user'));
  if(user.is_bot||!Number.isSafeInteger(user.id)||String(user.id)!==env.TELEGRAM_CHAT_ID)return null;
 }catch{return null}
 return hash;
}
export function mini(){
 return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>메이플 타이머 기기 연결</title>
<style>body{background:#fff6e6;color:#45291f;margin:0;font:16px/1.55 system-ui;text-align:center}main{max-width:460px;margin:6vh auto;padding:20px}h1{font-size:23px}code{display:block;background:white;border:1px solid #f3c78e;border-radius:15px;padding:18px 0;font:bold clamp(16px,6vw,25px) monospace;user-select:all}button{background:#a33c12;color:white;border:0;border-radius:12px;font:bold 17px system-ui;padding:14px 24px;margin:16px}small{display:block;color:#725039}</style>
<main>🍁 메이플 타이머<h1>기기 연결 코드</h1><p id="state">텔레그램 계정을 확인하고 있어요.</p>
<div hidden id="card"><code></code><button>코드 복사</button><small>게임을 실행할 컴퓨터에서 메이플 타이머의<br>‘텔레그램 연결’에 입력해 주세요.<br>한 번만 사용할 수 있어요.</small></div></main>
<script>
const raw=new URLSearchParams(location.hash.slice(1)).get('tgWebAppData');
const state=document.querySelector('#state'),card=document.querySelector('#card'),box=document.querySelector('code'),btn=document.querySelector('button');
(async()=>{try{
 if(!raw)throw Error();
 const r=await fetch('/mini-issue',{method:'POST',body:raw,credentials:'omit',redirect:'error',cache:'no-store'});
 if(!r.ok)throw Error();
 const data=await r.json();
 if(!/^[a-f0-9]{20}$/.test(data.code))throw Error();
 box.textContent=data.code;card.hidden=false;
 const until=Date.now()+298000;
 const tick=()=>{let left=Math.floor((until-Date.now())/1000);
 if(left<=0){clearInterval(timer);box.textContent='';card.hidden=true;state.textContent='시간이 지났어요. 창을 닫고 버튼을 다시 눌러 주세요.';return}
 state.textContent='남은 시간 '+Math.floor(left/60)+'분 '+left%60+'초'};
 const timer=setInterval(tick,1000);tick();
 btn.onclick=async()=>{try{await navigator.clipboard.writeText(box.textContent);btn.textContent='복사했어요'}catch{btn.textContent='코드를 길게 눌러 복사해 주세요'}};
 }catch{state.textContent='본인 텔레그램 대화에서 ‘연결 코드 받기’를 다시 열어 주세요.'}})();
</script></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'"}});
}
