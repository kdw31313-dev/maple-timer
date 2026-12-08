const el = id => document.getElementById(id);
let revision = 0;
async function api(path,options) {
  const response = await fetch(path,options);
  const data = await response.json();
  if(!response.ok)throw new Error(data.error || '조회 오류');
  return data;
}
function rows(id,items) {
  const list=el(id);
  list.replaceChildren();
  for(const [name,state] of items){
    const li=document.createElement('li');
    for(const value of [name,state]){
      const span=document.createElement('span');span.textContent=value;li.append(span);
    }
    if(state==='완료')li.className='done';
    list.append(li);
  }
  if(!items.length)list.textContent='조회된 항목이 없습니다.';
}
async function loadState() {
  const seq=++revision;
  el('results').hidden=true;
  el('status').textContent='스케줄러 조회 중…';
  try {
    const s=await api('/api/scheduler?ocid='+encodeURIComponent(el('character').value));
    if(seq!==revision)return;
    if(!Array.isArray(s.daily_contents)||!Array.isArray(s.boss_contents))throw new Error('이 캐릭터의 스케줄러 정보가 아직 제공되지 않았습니다.');
    rows('daily',s.daily_contents.filter(x=>x.type==='quest').map(x=>[x.content_name,
      ({'2':'완료','1':'진행 중','0':'미완료 · 기타'})[x.quest_state]||'상태 미제공']));
    rows('boss',s.boss_contents.filter(x=>x.cycle==='bossWeekly').sort((a,b)=>a.list_order_no-b.list_order_no)
      .map(x=>[[x.content_name,x.difficulty].filter(Boolean).join(' · '),({'true':'완료','false':'미완료'})[x.complete_flag]||'상태 미제공']));
    el('count').textContent=s.weekly_boss_clear_count!=null && s.weekly_boss_clear_limit_count!=null?
      '이번 주 처치 '+s.weekly_boss_clear_count+' / '+s.weekly_boss_clear_limit_count+'회':'';
    el('stamp').textContent=[s.character_name,s.world_name,s.date].filter(Boolean).join(' · ');
    el('status').textContent='넥슨 스케줄러 기준 · 같은 캐릭터의 조회 결과는 1분 동안 재사용합니다.';
    el('results').hidden=false;
  }catch(error){if(seq===revision)el('status').textContent=error.message;}
}
async function loadCharacters(){
  const {characters}=await api('/api/characters');
  el('setup').hidden=true;
  if(!characters.length){el('status').textContent='이 계정에 조회 가능한 캐릭터가 없습니다.';return;}
  characters.sort((a,b)=>b.character_level-a.character_level);
  el('character').replaceChildren(...characters.map(c=>new Option(c.character_name+' · '+c.world_name+' · Lv.'+c.character_level,c.ocid)));
  el('controls').hidden=false;
  await loadState();
}
el('refresh').onclick=loadState;
el('character').onchange=loadState;
el('keyForm').onsubmit=async event=>{
  event.preventDefault();
  const button=el('keyForm').querySelector('button');
  button.disabled=true;
  try{
    const body=JSON.stringify({key:el('key').value.trim()});
    el('key').value='';
    await api('/api/key',{method:'POST',headers:{'Content-Type':'application/json'},body});
    await loadCharacters();
  }catch(error){el('status').textContent=error.message;}
  finally{button.disabled=false;}
};
if(location.origin==='http://127.0.0.1:8766'){
  loadCharacters().catch(error=>{el('setup').hidden=false;el('keyForm').hidden=false;el('status').textContent=error.message;});
}else{el('setup').hidden=false;el('localLink').hidden=false;}
