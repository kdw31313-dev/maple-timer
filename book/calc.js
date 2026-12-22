// 메이플 참고서 계산 모음. 화면(app.js)과 시험(node)에서 함께 쓴다.
(function (root) {
  "use strict";
  const DIFF = { easy: "이지", normal: "노멀", hard: "하드", chaos: "카오스", extreme: "익스트림" };
  const CYCLE = { bossWeekly: "주간", bossMonthly: "월간", bossDaily: "일간" };
  const STAT_WORD = [[/(?<![A-Za-z])STR(?![A-Za-z])/g, "힘"], [/(?<![A-Za-z])DEX(?![A-Za-z])/g, "민첩"], [/(?<![A-Za-z])INT(?![A-Za-z])/g, "지력"], [/(?<![A-Za-z])LUK(?![A-Za-z])/g, "운"], [/(?<![A-Za-z])HP(?![A-Za-z])/g, "체력"], [/(?<![A-Za-z])MP(?![A-Za-z])/g, "마나"]];

  function korStat(s) {
    if (s == null) return s;
    let t = String(s);
    for (const [re, w] of STAT_WORD) t = t.replace(re, w);
    return t;
  }

  // 메소 표기: 1억 이상은 "12.34억", 그 아래는 "1,234만". 값이 없으면 null (화면에서 '–'로)
  function meso(v) {
    if (v == null || !isFinite(v)) return null;
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e8) return s + (a / 1e8).toFixed(a >= 1e10 ? 1 : 2).replace(/\.?0+$/, "") + "억";
    if (a >= 1e4) return s + Math.round(a / 1e4).toLocaleString("ko-KR") + "만";
    return s + Math.round(a).toLocaleString("ko-KR");
  }
  function power(v) { // 전투력: 1억 2,345만
    const n = Number(v); if (v == null || v === "" || !isFinite(n)) return null;
    const eok = Math.floor(n / 1e8), man = Math.floor((n % 1e8) / 1e4);
    return eok ? `${eok}억 ${man.toLocaleString("ko-KR")}만` : man ? `${man.toLocaleString("ko-KR")}만` : n.toLocaleString("ko-KR");
  }

  // 자료가 얼마나 오래됐는지: fresh / old / none
  function freshness(iso, hours, now) {
    if (!iso) return { state: "none", ago: null };
    const ms = (now ?? Date.now()) - Date.parse(iso);
    if (!isFinite(ms)) return { state: "none", ago: null };
    return { state: ms > hours * 3600e3 ? "old" : "fresh", ago: ms };
  }
  function agoText(ms) {
    if (ms == null) return "";
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 1) return "방금";
    if (m < 60) return `${m}분 전`;
    const h = Math.floor(m / 60); if (h < 48) return `${h}시간 전`;
    return `${Math.floor(h / 24)}일 전`;
  }
  function kstText(iso) {
    if (!iso) return null;
    const d = new Date(Date.parse(iso) + 9 * 3600e3);
    if (isNaN(d)) return null;
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }

  // 숙제 한 줄의 상태: done / left / none(확인 불가) / off(해당 없음)
  function taskState(t) {
    if (!t) return "none";
    if (t.type === "quest") {
      if (t.qs === 2) return "done";
      if (t.qs === 1) return "left";
      if (t.qs === 0) return "off";
      return "none";
    }
    if (t.max != null && t.max > 0 && t.now != null) return t.now >= t.max ? "done" : "left";
    return "off";
  }
  function homework(sched) {
    if (!sched) return null;
    const pick = (arr) => (arr || []).filter((t) => t.reg === true);
    const sum = (arr) => {
      const r = { done: 0, left: 0, other: 0, items: [] };
      for (const t of pick(arr)) { const s = taskState(t); r.items.push({ ...t, state: s }); if (s === "done") r.done++; else if (s === "left") r.left++; else r.other++; }
      return r;
    };
    const bosses = (sched.bosses || []).filter((b) => b.reg === true || b.done === true)
      .map((b) => ({ ...b, cycleName: CYCLE[b.cycle] || b.cycle, diffName: DIFF[b.diff] || b.diff }));
    const by = (c) => bosses.filter((b) => b.cycle === c);
    return {
      daily: sum(sched.daily), weekly: sum(sched.weekly),
      boss: { weekly: by("bossWeekly"), monthly: by("bossMonthly"), daily: by("bossDaily"), clear: sched.clear, limit: sched.limit },
      unregistered: { daily: (sched.daily || []).filter((t) => t.reg !== true).length, weekly: (sched.weekly || []).filter((t) => t.reg !== true).length },
    };
  }

  // 주간 보스 판단(모든 화면이 이 함수 하나를 쓴다).
  // 처치 제한(예: 12/12)을 채웠으면 남은 보스가 등록돼 있어도 '끝'(left 0, capped true).
  // 못 채웠으면 남은 수 = min(제한 − 처치, 등록됐지만 아직 안 잡은 주간 보스 수). 제한 값이 없으면 등록된 남은 수.
  // 등록된 주간 보스가 없고 처치 기록도 없으면 null(= 미등록).
  function weeklyBoss(hw) {
    if (!hw) return null;
    const list = hw.boss.weekly, clear = hw.boss.clear, limit = hw.boss.limit;
    if (!list.length && !(clear > 0)) return null;
    const undone = list.filter((b) => !b.done).length;
    const capped = limit != null && clear != null && limit > 0 && clear >= limit;
    const left = capped ? 0 : limit != null && clear != null ? Math.max(0, Math.min(limit - clear, undone)) : undone;
    return { total: list.length, undone, left, clear, limit, capped };
  }
  // 월간 보스: 등록된 것 중 안 잡은 수. 없으면 null
  function monthlyBoss(hw) {
    if (!hw || !hw.boss.monthly.length) return null;
    return { total: hw.boss.monthly.length, left: hw.boss.monthly.filter((b) => !b.done).length };
  }
  // 보스 상태 짧은 글: "끝 12/12", "3개 남음", "끝"
  function bossText(wb) {
    if (!wb) return null;
    if (wb.left) return `${wb.left}개 남음`;
    return wb.limit != null && wb.clear != null ? `끝 ${wb.clear}/${wb.limit}` : "끝";
  }
  // 한눈에 보기 칸: 남은 일일·주간·주간 보스·월간 보스. 등록이 없으면 null(= '등록 안 됨', 완료로 보이지 않게)
  function boardCounts(sched) {
    const hw = homework(sched);
    if (!hw) return { missing: true };
    const part = (items) => (items.length ? { total: items.length, left: items.filter((t) => t.state !== "done").length } : null);
    const daily = part(hw.daily.items), weekly = part(hw.weekly.items);
    const boss = weeklyBoss(hw), monthly = monthlyBoss(hw);
    return { missing: false, daily, weekly, boss, monthly, capped: !!(boss && boss.capped), registered: !!(daily || weekly || boss || monthly) };
  }
  // 기본 순서: 숙제·보스를 등록한 캐릭터 먼저, 그다음 레벨 높은 순. 최대 n명.
  function boardDefault(list, n) {
    return (list || []).map((c, i) => ({ c, i, reg: boardCounts(c.sched).registered ? 1 : 0, lv: Number(c.level) || 0 }))
      .sort((a, b) => b.reg - a.reg || b.lv - a.lv || a.i - b.i).slice(0, n || 6).map((x) => x.c.id);
  }
  // 저장된 선택을 지금 있는 캐릭터로 정리(없어진 캐릭터는 빼고, 최대 n명). 남는 게 없으면 기본값.
  function boardPick(saved, list, n) {
    const ids = new Set((list || []).map((c) => c.id));
    const out = [];
    for (const id of Array.isArray(saved) ? saved : []) if (ids.has(id) && !out.includes(id)) out.push(id);
    return out.length ? out.slice(0, n || 6) : boardDefault(list, n);
  }

  function priceIndex(pricesDoc) {
    const m = new Map();
    for (const p of (pricesDoc && pricesDoc.prices) || []) m.set(p.boss + "|" + p.diff, p);
    return m;
  }
  const isReboot = (world) => /^리부트|에오스|핼리오스/.test(String(world || ""));
  const isChallengers = (world) => /^챌린저스/.test(String(world || ""));

  // 이번 주(주간·월간) 처치한 보스 수익. party: { "<캐릭터id>|<보스>|<난이도>": 인원 } (기기에만 저장)
  function bossIncome(chars, pricesDoc, party) {
    const idx = priceIndex(pricesDoc);
    const perChar = [];
    const groups = { normal: 0, challengers: 0 };
    let total = 0, unknown = 0, monthly = 0;
    for (const c of chars || []) {
      const s = c.sched && c.sched.data;
      if (!s) { perChar.push({ id: c.id, rows: [], total: null, missing: true }); continue; }
      const reboot = isReboot(c.world);
      const rows = [];
      let ct = 0;
      for (const b of s.bosses || []) {
        if (b.done !== true || (b.cycle !== "bossWeekly" && b.cycle !== "bossMonthly")) continue;
        const p = idx.get(b.name + "|" + b.diff);
        const key = c.id + "|" + b.name + "|" + b.diff;
        const n = Math.max(1, Math.min(6, parseInt((party || {})[key], 10) || 1));
        const price = !reboot && p ? p.price : null;
        const share = price == null ? null : Math.floor(price / n);
        rows.push({ key, name: b.name, diff: b.diff, diffName: DIFF[b.diff] || b.diff, cycle: b.cycle, price, party: n, share, src: p && !reboot ? p.src : null, why: price != null ? null : reboot ? "리부트 월드 가격 미확인" : "가격 미확인" });
        if (share == null) unknown++;
        else if (b.cycle === "bossMonthly") monthly += share;
        else { ct += share; }
        if (b.cycle === "bossWeekly") groups[isChallengers(c.world) ? "challengers" : "normal"]++;
      }
      total += ct;
      perChar.push({ id: c.id, rows, total: ct });
    }
    const limit = pricesDoc && pricesDoc.saleLimit ? pricesDoc.saleLimit.count : null;
    return { perChar, total, monthly, unknown, groups, limit, over: limit ? { normal: groups.normal > limit, challengers: groups.challengers > limit } : null };
  }

  // 분배금: 올릴 금액 = 실수령액 ÷ (인원 − 수수료율)
  function splitUpload(net, people, feeRate) {
    const T = Number(net), n = Number(people), f = Number(feeRate);
    if (!(T > 0) || !(n >= 2) || !(f >= 0 && f < 1) || !Number.isInteger(n)) return null;
    const upload = T / (n - f);
    return { upload: Math.floor(upload), each: Math.floor(upload * (1 - f)), leaderKeeps: Math.floor(T - (n - 1) * Math.floor(upload)) };
  }

  // 링크의 # 뒤에서 열쇠 꺼내기 (#k=<base64url 32바이트>)
  function keyFromHash(hash) {
    const m = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(String(hash || ""));
    return m ? m[1] : null;
  }
  function b64urlToBytes(s) {
    const b = String(s).replace(/-/g, "+").replace(/_/g, "/");
    const bin = (typeof atob === "function" ? atob : (x) => Buffer.from(x, "base64").toString("binary"))(b + "===".slice((b.length + 3) % 4));
    const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
  }

  const api = { DIFF, CYCLE, korStat, meso, power, freshness, agoText, kstText, taskState, homework, weeklyBoss, monthlyBoss, bossText, boardCounts, boardDefault, boardPick, priceIndex, bossIncome, splitUpload, keyFromHash, b64urlToBytes, isReboot, isChallengers };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BookCalc = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
