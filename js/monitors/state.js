export const BUFFS = [{id:'unionWealth',name:'유니온의 부'},{id:'unionLuck',name:'유니온의 행운'},{id:'potion',name:'비약'},{id:'expCoupon',name:'경험치 쿠폰'}];
export const LABELS={rune:'룬',popup:'거짓말 탐지기',buff:'버프 종료',exp:'경험치 정체'};
export const KEY='maple-native-monitors-v1';
export function defaults() {
  const sound = { sound: 'chime', volume: 80, repeat: 0, telegram: true };
  return {
    version: 1,
    items: {
      rune: { ...sound, enabled: true, sound: 'rune', mode: 'combined', cooldown: true, roi: { x: .3, y: 8.3, w: 14.5, h: 13 } },
      popup: { ...sound, enabled: true, sound: 'siren' },
      buff: { ...sound, enabled: false, lead: 20, roi: { x: 50, y: 0, w: 50, h: 35 }, groups: BUFFS.map(buff => buff.id) },
      exp: { ...sound, enabled: false, stall: 10, roi: { x: 25, y: 94, w: 50, h: 6 } },
    },
    customSounds: [],
  };
}
export function loadConfig(legacy) {
  const config = defaults();
  if (legacy) {
    config.items.popup.sound = legacy.customSounds?.popup || 'siren';
    config.items.popup.volume = Number.isFinite(legacy.volume) ? legacy.volume : 80;
    config.items.popup.enabled = legacy.popupDetectionEnabled ?? true;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved?.version !== 1) return config;
    // Only load current detectors so older backups remain compatible.
    for (const key of Object.keys(config.items)) {
      config.items[key] = { ...config.items[key], ...saved.items?.[key] };
    }
    if (Array.isArray(saved.customSounds)) config.customSounds = saved.customSounds;
  } catch {
    // Use defaults when browser storage cannot be read.
  }
  return config;
}
export function saveConfig(c){localStorage.setItem(KEY,JSON.stringify(c));}
// Reset on unreadable frames. A stale OCR value must never look like stopped hunting.
export class ExperienceTracker {
 constructor(){this.reset();}
 reset(){this.value=null;this.changedAt=0;this.lastAt=0;this.samples=0;}
 observe(reading,now,threshold){const value=reading?.recognizedText;if(!value||reading.confidence<.5){this.reset();return {ready:false,stalled:false};}if(this.lastAt&&now-this.lastAt>4000)this.reset();if(this.value!==value){this.value=value;this.changedAt=now;this.samples=0;}this.lastAt=now;this.samples++;return {ready:this.samples>=2,stalled:this.samples>=2&&now-this.changedAt>=threshold*1000,seconds:Math.floor((now-this.changedAt)/1000),value};}
}
// 읽은 글자는 "12,345,678 [12.345%]" 모양이다. 숫자가 가려지면 "-- [12.345%]"로 온다.
function parseExperience(text){const m=/^\s*([\d,]+|--)\s*\[(\d+(?:\.\d+)?)%\]/.exec(String(text||''));return m?{amount:m[1]==='--'?null:BigInt(m[1].replaceAll(',','')||0),percent:Number(m[2])}:null;}
// 1: 올랐다, -1: 내렸다, 0: 같다, null: 퍼센트는 같은데 숫자 자릿수가 어긋나 비교할 수 없다.
// 실제 화면에서 숫자 앞자리가 빠지거나 더 붙어 읽히므로, 숫자와 퍼센트의 비율이 맞을 때만 숫자를 비교한다.
// 레벨이 오르면 둘 다 0 근처로 돌아가므로 퍼센트가 크게 떨어진 것은 오른 것으로 본다.
export function compareExperience(next,prev){
 const both=next.amount!==null&&prev.amount!==null;
 if(prev.percent-next.percent>=50&&(!both||next.amount<prev.amount))return 1;
 if(next.percent!==prev.percent)return next.percent>prev.percent?1:-1;
 if(!both||next.amount===prev.amount)return 0;
 const ratio=Number(next.amount)/Math.max(1,Number(prev.amount));
 if(Math.abs(ratio-1)>.01+.002/Math.max(.001,next.percent))return null;
 return next.amount>prev.amount?1:-1;
}
// 기준 시간(초)만큼 그대로일 때마다 정체 1번. 이어서 REST_AFTER번이면 휴식이고, 경험치가 올라야만 풀린다.
// 숫자를 잠깐 못 읽어도 횟수와 휴식은 유지한다. 한 장만 잘못 읽은 값에 풀리지 않게 연속 두 번 확인한다.
export const REST_AFTER=5;
export class ExperienceRest {
 constructor(){this.reset();}
 reset(){this.count=0;this.resting=false;this.base=null;this.counted=0;this.up=0;this.down=0;this.odd=0;}
 observe(state,threshold){
  const value=state.value===undefined?null:parseExperience(state.value);
  if(value){
   const change=this.base?compareExperience(value,this.base):0;
   this.base||=value;this.up=change>0?this.up+1:0;this.down=change!==null&&change<0?this.down+1:0;this.odd=change===null?this.odd+1:0;
   if(this.up>=2){this.count=0;this.resting=false;this.counted=0;}
   if(this.up>=2||this.down>=2||this.odd>=2){this.base=value;this.up=this.down=this.odd=0;}
  }
  if(!state.stalled)this.counted=0;
  else{const total=Math.max(1,Math.floor(state.seconds/threshold));if(total>this.counted){this.count+=total-this.counted;this.counted=total;}}
  if(this.count>=REST_AFTER){this.count=REST_AFTER;this.resting=true;}
  return {count:this.count,resting:this.resting};
 }
}
export class AlertGate {
 constructor(){this.states=new Map();}
 reset(key){if(key)this.states.delete(key);else this.states.clear();}
 accept(key,active,now,repeat=0){if(!active){this.reset(key);return false;}const prev=this.states.get(key);if(prev!==undefined&&(!repeat||now-prev<repeat*1000))return false;this.states.set(key,now);return true;}
}
