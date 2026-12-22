// 장비 주스탯 %, 숙제 한눈에 순서, 강화 기록 요약, 열쇠 꺼내기. 화면(app.js)과 시험(node)에서 함께 쓴다.
(function (root) {
  "use strict";
  const C = root.BookCalc || (typeof require === "function" ? require("./calc.js") : null);

  // ---------- 직업의 주스탯 ----------
  const CLASS_MAIN = {
    STR: ["히어로", "팔라딘", "다크나이트", "소울마스터", "미하일", "블래스터", "데몬슬레이어", "아란", "카이저", "아델", "제로", "바이퍼", "캐논마스터", "캐논슈터", "스트라이커", "은월", "아크", "렌"], // 렌: 넥슨 공식 능력치에서 힘만 크게 높은 것으로 확인(2026-12-23)
    INT: ["아크메이지(불,독)", "아크메이지(썬,콜)", "비숍", "플레임위자드", "배틀메이지", "에반", "루미너스", "일리움", "라라", "키네시스"],
    DEX: ["보우마스터", "신궁", "패스파인더", "윈드브레이커", "와일드헌터", "메르세데스", "카인", "캡틴", "메카닉", "엔젤릭버스터"],
    LUK: ["나이트로드", "나이트워커", "팬텀", "호영", "섀도어", "듀얼블레이더", "듀얼블레이드", "카데나", "칼리"],
  };
  const XENON = ["STR", "DEX", "LUK"];
  const KOR = { STR: "힘", DEX: "민첩", INT: "지력", LUK: "운", HP: "체력" };
  // 돌려주는 값: { kind: "one"|"hp"|"xenon", keys, label, att } 또는 null(모름 → 계산하지 않음)
  function mainStat(cls, spec) {
    if (cls === "데몬어벤져") return { kind: "hp", keys: ["HP"], label: "체력", att: "공격력" };
    if (cls === "제논") return { kind: "xenon", keys: XENON, label: "힘·민첩·운 공통", att: "공격력" };
    let k = spec && spec.ok && spec.cls === cls && KOR[spec.main] ? spec.main : null; // 넥슨 스탯공격력으로 검산된 값
    if (!k) for (const s of Object.keys(CLASS_MAIN)) if (CLASS_MAIN[s].includes(cls)) k = s;
    return k ? { kind: "one", keys: [k], label: KOR[k], att: k === "INT" ? "마력" : "공격력" } : null;
  }

  // ---------- 잠재 줄 읽기 ----------
  const zero = () => ({ STR: 0, DEX: 0, INT: 0, LUK: 0, HP: 0, all: 0 });
  function pctOf(lines) {
    const p = zero();
    for (const l of lines || []) {
      const m = /^(STR|DEX|INT|LUK|올스탯|최대 HP)\s*\+\s*(\d+(?:\.\d+)?)\s*%$/.exec(String(l).trim());
      if (m) p[m[1] === "올스탯" ? "all" : m[1] === "최대 HP" ? "HP" : m[1]] += Number(m[2]);
    }
    return p;
  }
  // 올스탯은 네 스탯에만 붙고 체력에는 붙지 않는다. 제논은 세 스탯이 함께 오르는 만큼만(가장 적게 오른 것 기준).
  function mainPct(p, ms) {
    if (!ms) return null;
    if (ms.kind === "hp") return p.HP;
    return p.all + Math.min(...ms.keys.map((k) => p[k]));
  }
  const has = (lines) => (lines || []).some((l) => l);
  // 장비 하나: { up, down } — 잠재가 없으면 null, 있는데 주스탯이 없으면 0
  function itemMain(e, ms) {
    if (!e || !ms) return { up: null, down: null };
    return { up: has(e.potLines) ? mainPct(pctOf(e.potLines), ms) : null, down: has(e.addLines) ? mainPct(pctOf(e.addLines), ms) : null };
  }
  // 전체 합계. '예비' 칸 반지는 능력치에 들어가지 않으므로 뺀다.
  function totalMain(eq, ms) {
    if (!ms || !eq) return null;
    const u = zero(), d = zero();
    for (const e of eq) {
      if (/^예비/.test(e.slot || "")) continue;
      for (const [t, lines] of [[u, e.potLines], [d, e.addLines]]) { const p = pctOf(lines); for (const k of Object.keys(t)) t[k] += p[k]; }
    }
    return { up: mainPct(u, ms), down: mainPct(d, ms) };
  }
  // "캐릭터 기준 9레벨 당 INT +2 (최대 300레벨)" → 지금 레벨이면 얼마인지. %에는 섞지 않는다.
  function perLevel(lines, ms, level) {
    const out = [];
    for (const l of lines || []) {
      const m = /기준\s*(\d+)\s*레벨\s*당\s*(STR|DEX|INT|LUK|올스탯)\s*\+\s*(\d+)(?:.*최대\s*(\d+)\s*레벨)?/.exec(String(l));
      if (!m || (ms && m[2] !== "올스탯" && !ms.keys.includes(m[2]))) continue;
      const lv = Number(level) > 0 ? Math.min(Number(level), m[4] ? Number(m[4]) : Infinity) : null;
      out.push({ per: Number(m[1]), stat: KOR[m[2]] || m[2], add: Number(m[3]), now: lv == null ? null : Math.floor(lv / Number(m[1])) * Number(m[3]) });
    }
    return out;
  }
  // 주스탯 말고 볼 만한 줄 합계(공/마·보공·방무·크뎀 등). 방어율 무시는 더하지 않고 곱으로 쌓는다.
  function extras(lines, ms) {
    const sum = {}; let keep = 1, ign = false, cool = 0;
    const NAMES = { "보스 몬스터 데미지": "보스 데미지", 데미지: "데미지", "크리티컬 데미지": "크리티컬 데미지", "크리티컬 확률": "크리티컬 확률", "아이템 드롭률": "아이템 드롭률", "메소 획득량": "메소 획득량" };
    for (const a of ms ? [ms.att] : ["공격력", "마력"]) NAMES[a] = a;
    for (const l of lines || []) {
      const s = String(l).trim();
      let m = /^(.+?)\s*\+\s*(\d+(?:\.\d+)?)\s*%$/.exec(s);
      if (m && m[1] === "몬스터 방어율 무시") { keep *= 1 - Number(m[2]) / 100; ign = true; }
      else if (m && Object.prototype.hasOwnProperty.call(NAMES, m[1])) sum[NAMES[m[1]]] = (sum[NAMES[m[1]]] || 0) + Number(m[2]);
      else if ((m = /재사용 대기시간\s*-\s*(\d+)\s*초/.exec(s))) cool += Number(m[1]);
    }
    const out = Object.entries(sum).map(([k, n]) => `${k} +${n}%`);
    if (ign) out.push(`방어율 무시 +${Math.round((1 - keep) * 1000) / 10}%`);
    if (cool) out.push(`재사용 대기시간 −${cool}초`);
    return out;
  }

  // ---------- 숙제 한눈에: 등록 안 한 캐릭터는 아래로 ----------
  // list: [{id, level, sched}]. 조회 실패(자료 없음)는 '등록 안 함'으로 보지 않고 위에 둔다.
  // save: 저장할 순서. 등록 안 한 캐릭터를 뒤에 붙여 두어, 나중에 등록하면 저절로 위로 올라온다.
  function boardPlan(saved, list, n) {
    n = n || 6; list = list || [];
    const off = new Set(list.filter((c) => { const k = C.boardCounts(c.sched); return !k.missing && !k.registered; }).map((c) => c.id));
    const ids = new Set(list.map((c) => c.id));
    const base = C.boardDefault(list, Math.max(1, list.length));
    let order = Array.isArray(saved) ? saved.filter((id, i, a) => ids.has(id) && a.indexOf(id) === i) : [];
    const custom = order.some((id) => !off.has(id));
    order = custom ? order.concat(base.filter((id) => off.has(id) && !order.includes(id))) : base;
    return { show: order.filter((id) => !off.has(id)).slice(0, n), off: base.filter((id) => off.has(id)), save: custom ? order : null };
  }

  // ---------- 강화 기록 ----------
  function sfSummary(arr) {
    const r = { n: 0, ok: 0, fail: 0, boom: 0, other: 0, ticket: 0 };
    for (const x of arr || []) {
      r.n++; const t = String(x.result || "");
      if (/파괴/.test(t)) r.boom++; else if (/^성공/.test(t)) r.ok++; else if (/^실패/.test(t)) r.fail++; else r.other++;
      if (/강화권/.test(x.use || "")) r.ticket++;
    }
    return r;
  }
  // 큐브·재설정의 '성공'은 등급이 올랐다는 뜻
  function cubeSummary(arr) {
    const r = { n: 0, up: 0, types: [] }, m = new Map();
    for (const x of arr || []) { r.n++; if (/^성공/.test(x.result || "")) r.up++; const t = x.type || "종류 모름"; m.set(t, (m.get(t) || 0) + 1); }
    r.types = [...m].sort((a, b) => b[1] - a[1]);
    return r;
  }
  // 확인한 기간. 시작은 '확실히 조회한 가장 이른 날'(어제 조회일 또는 남아 있는 가장 오래된 기록의 날).
  function logSpan(sec, all) {
    if (!sec || !sec.fetchedAt) return null;
    const day = (iso) => { const t = Date.parse(iso); return isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : null; };
    const days = [sec.lastYday];
    for (const s of all || [sec]) for (const x of (s && s.data) || []) days.push(day(x.at));
    const min = new Date(Date.parse(sec.fetchedAt) + 9 * 3600e3 - 14 * 864e5).toISOString().slice(0, 10);
    const from = days.filter(Boolean).sort()[0] || day(sec.fetchedAt);
    return { from: from < min ? min : from, to: sec.fetchedAt };
  }

  // ---------- 열쇠 ----------
  // 붙여 넣은 글에서 열쇠 꺼내기: 전용 링크 전체, 앞뒤에 다른 글이 붙은 것, 열쇠만 모두 받는다.
  function keyFromText(text) {
    const s = String(text || "").trim();
    const m = /[#&]k=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(s);
    return m ? m[1] : /^[A-Za-z0-9_-]{43}$/.test(s) ? s : null;
  }
  // 앱 안에 든 브라우저인지: "telegram" / "app"(이름이 확인된 다른 앱) / "webview"(이름 없는 앱 화면, 우리 위젯 앱 포함: 안내를 띄우지 않음) / null
  function inApp(ua, w) {
    if ((w && (w.TelegramWebviewProxy || w.TelegramWebview)) || /Telegram/i.test(ua || "") || /^android-app:\/\/org\.telegram\./.test((w && w.document && w.document.referrer) || "")) return "telegram";
    if (/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|\bLine\//i.test(ua || "")) return "app";
    return /;\s*wv\)/.test(ua || "") ? "webview" : null;
  }
  // 안드로이드에서 크롬으로 넘기는 주소. 열쇠는 이 기기 안에서 크롬으로만 건네진다.
  function chromeIntent(host, path, key) {
    return `intent://${host}${path}${key ? "#k=" + key : ""}#Intent;scheme=https;package=com.android.chrome;end`;
  }

  const api = { mainStat, pctOf, mainPct, itemMain, totalMain, perLevel, extras, boardPlan, sfSummary, cubeSummary, logSpan, keyFromText, inApp, chromeIntent };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BookEnh = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
