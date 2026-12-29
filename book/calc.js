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
  // # 뒤의 이동 값: c=<캐릭터 구분값>, t=<탭>. 위젯 앱이 "그 캐릭터 숙제" 같은 칸으로 바로 열 때 쓴다(열쇠와 함께 # 뒤로만).
  const NAV_TABS = ["home", "char", "todo", "money", "auction", "grow", "news"];
  function navFromHash(hash) {
    const h = String(hash || "").replace(/^#/, ""), out = {};
    for (const part of h.split("&")) {
      const i = part.indexOf("="); if (i < 1) continue;
      const k = part.slice(0, i), v = part.slice(i + 1);
      if (k === "c" && /^[A-Za-z0-9_-]{1,40}$/.test(v)) out.c = v;
      else if (k === "t" && NAV_TABS.includes(v)) out.t = v;
    }
    return out.c || out.t ? out : null;
  }
  function b64urlToBytes(s) {
    const b = String(s).replace(/-/g, "+").replace(/_/g, "/");
    const bin = (typeof atob === "function" ? atob : (x) => Buffer.from(x, "base64").toString("binary"))(b + "===".slice((b.length + 3) % 4));
    const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
  }


  // ---------- 스펙업 효율 (README "스펙업 효율 계산") ----------
  // 보스 딜 지수 = (주스탯×4 + 부스탯) × 공/마 × (1 + (데미지+보스 데미지)%) × 크리티컬 × 방어 × (1 + 최종 데미지%)
  //   크리티컬 = 1 + min(크리 확률,100%) × (0.35 + 크뎀%)   (기본 크리티컬 데미지 20~50%의 가운데 35%)
  //   방어     = max(0, 1 − 보스 방어율 × (1 − 방무%))
  // 지수의 비율만 쓰므로 무기·직업 상수는 지워진다.
  const BOSS_DEF = [
    { v: 300, label: "300% · 검은 마법사" },
    { v: 380, label: "380% · 선택받은 세렌" },
  ];
  const DEF_DEFAULT = 300;
  // 한 줄 크기 기본값: 지금 캐릭터들 장비에 실제로 붙어 있는 레전드리 잠재 한 줄(장비 레벨 160~249) 값. 화면에서 고칠 수 있다.
  const LINES = [
    { key: "mainPct", label: "주스탯 %", size: 12, unit: "%", why: "레전드리 잠재 한 줄" },
    { key: "attPct", label: "공/마 %", size: 12, unit: "%", why: "레전드리 무기·보조·엠블렘 한 줄" },
    { key: "boss", label: "보스 데미지", size: 30, unit: "%", why: "무기·보조·엠블렘 잠재 한 줄(30~40%)" },
    { key: "ign", label: "방어율 무시", size: 30, unit: "%", why: "무기·보조·엠블렘 잠재 한 줄" },
    { key: "cd", label: "크리티컬 데미지", size: 8, unit: "%", why: "레전드리 장갑 한 줄" },
    { key: "mainFlat", label: "깡 주스탯", size: 100, unit: "", why: "주문서·추가옵션 등 고정 수치" },
    { key: "attFlat", label: "공/마", size: 10, unit: "", why: "에디셔널 한 줄" },
  ];
  function critMul(cr, cd) { return 1 + Math.min(Math.max(cr || 0, 0), 100) / 100 * (0.35 + (cd || 0) / 100); }
  function defMul(def, ign) { return Math.max(0, 1 - (def || 0) / 100 * (1 - (ign || 0) / 100)); }
  // st: { main, sub, att, dmg, boss, ign, cd, cr, fd }
  function dealIndex(st, def) {
    if (!st) return null;
    const need = ["main", "sub", "att", "dmg", "boss", "ign", "cd", "cr", "fd"];
    if (need.some((k) => st[k] == null || !isFinite(st[k]))) return null;
    return (4 * st.main + st.sub) * st.att * (1 + (st.dmg + st.boss) / 100) * critMul(st.cr, st.cd) * defMul(def, st.ign) * (1 + st.fd / 100);
  }
  const addIgn = (ign, x) => 100 - (100 - ign) * (1 - x / 100);
  const removeIgn = (ign, x) => (x >= 100 ? ign : 100 - (100 - ign) / (1 - x / 100));
  // %가 붙는 몫(B)과 %합(P)의 가능한 경우. 설명 안 되는 나머지(R)가 어디서 왔는지 몰라 세 경우로 본다:
  //   나머지가 %가 안 붙는 몫(헥사 스탯 등) / %가 붙는 몫 / % 합.
  function partCases(F, B, P, U) {
    const cases = [{ B, P }];
    if (F != null && B > 0) {
      const rest = F - U;
      const Bh = rest / (1 + P / 100), Ph = (rest / B - 1) * 100;
      if (Bh > B) cases.push({ B: Bh, P });
      if (Ph > P) cases.push({ B, P: Ph });
    }
    return cases;
  }
  // 바뀌는 양(d)을 넣어 새 능력치와 딜 지수 변화(%)를 [적게 본 값, 많게 본 값]으로.
  // d: { mainPct, mainFlat, subPct, subFlat, attPct, attFlat, boss, dmg, cd, ignAdd:[], ignRemove:[] }
  function specChange(spec, d, def) {
    if (!spec || !spec.ok || !spec.stat) return null;
    const s0 = spec.stat, base = dealIndex(s0, def);
    if (!(base > 0)) return null;
    const mp = spec.mainParts, ap = spec.attParts;
    const mCases = partCases(s0.main, mp.B, mp.pct, mp.U);
    const aCases = partCases(s0.att, ap.B, ap.pct, 0);
    const subs = spec.subParts || [];
    let lo = Infinity, hi = -Infinity;
    for (const m of mCases) for (const a of aCases) {
      const dM = (m.B + (d.mainFlat || 0)) * (1 + (m.P + (d.mainPct || 0)) / 100) - m.B * (1 + m.P / 100);
      const dA = (a.B + (d.attFlat || 0)) * (1 + (a.P + (d.attPct || 0)) / 100) - a.B * (1 + a.P / 100);
      let dS = 0;
      for (const x of subs) dS += (x.B + (d.subFlat || 0)) * (1 + (x.pct + (d.subPct || 0)) / 100) - x.B * (1 + x.pct / 100);
      let ign = s0.ign;
      for (const x of d.ignRemove || []) ign = removeIgn(ign, x);
      for (const x of d.ignAdd || []) ign = addIgn(ign, x);
      const s1 = { ...s0, main: s0.main + dM, sub: s0.sub + dS, att: s0.att + dA, boss: s0.boss + (d.boss || 0), dmg: s0.dmg + (d.dmg || 0), cd: s0.cd + (d.cd || 0), ign };
      const g = (dealIndex(s1, def) / base - 1) * 100;
      lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    return { lo, hi };
  }
  const lineDelta = (key, size) => {
    const n = Number(size); if (!(n > 0)) return null;
    return { mainPct: { mainPct: n }, mainFlat: { mainFlat: n }, attPct: { attPct: n }, attFlat: { attFlat: n }, boss: { boss: n }, cd: { cd: n }, ign: { ignAdd: [n] } }[key] || null;
  };
  // 한 줄씩 올릴 때 보스 딜 증가 %. 적게 본 값이 큰 순서.
  function specLines(spec, def, sizes) {
    if (!spec || !spec.ok) return null;
    if (!(defMul(def, spec.stat && spec.stat.ign) > 0)) return { blocked: true, rows: [] };
    const rows = LINES.map((l) => {
      const size = sizes && sizes[l.key] != null && Number(sizes[l.key]) > 0 ? Number(sizes[l.key]) : l.size;
      const r = specChange(spec, lineDelta(l.key, size), def);
      return { ...l, size, lo: r ? r.lo : null, hi: r ? r.hi : null, exact: r ? Math.abs(r.hi - r.lo) < 0.005 : false };
    }).filter((x) => x.lo != null);
    rows.sort((a, b) => b.lo - a.lo);
    return { blocked: false, rows };
  }

  // ---------- 옥션 매물로 바꾸면 ----------
  // 세트 소속(이름 규칙). 우리 캐릭터 12명의 넥슨 세트 개수와 맞는지 확인한 표(README).
  const SET_RULES = [
    ["칠흑의 보스 세트", /^(거대한 공포|고통의 근원|미트라의 분노|저주받은 .+의 마도서|창세의 뱃지|몽환의 벨트|마력이 깃든 안대|루즈 컨트롤 머신 마크|커맨더 포스 이어링)/],
    ["여명의 보스 세트", /^(여명의 가디언 엔젤 링|트와일라이트 마크|에스텔라 이어링|데이브레이크 펜던트)$/],
    ["보스 장신구 세트", /^(응축된 힘의 결정석|아쿠아틱 레터 눈장식|블랙빈 마크|파풀라투스 마크|데아 시두스 이어링|실버블라썸 링|고귀한 이피아의 반지|가디언 엔젤 링|매커네이터 펜던트|도미네이터 펜던트|혼테일의 목걸이|카오스 혼테일의 목걸이|골든 클로버 벨트|분노한 자쿰의 벨트|로얄 블랙메탈 숄더|핑크빛 성배|크리스탈 웬투스 뱃지)$/],
    ["마이스터 세트", /^마이스터(링| 이어링| 숄더)$/],
    ["에테르넬 세트", /^에테르넬 /], ["아케인셰이드 세트", /^아케인셰이드 /], ["앱솔랩스 세트", /^앱솔랩스 /],
    ["루타비스 세트", /^(하이네스|이글아이|트릭스터) /], ["도전자의 장비 세트", /^도전자의 /],
  ];
  function setOf(name) { for (const [s, re] of SET_RULES) if (re.test(String(name || ""))) return s; return null; }
  // 세트 단계 글 → 능력치 (updater spec.mjs parseSetOption과 같은 규칙)
  function parseSetText(text) {
    const o = {};
    for (const part of String(text || "").split(",")) {
      const s = part.replace(/\s+/g, " ").trim(); let x;
      if ((x = /^올스탯 \+(\d+)$/.exec(s))) o.ALL = (o.ALL || 0) + +x[1];
      else if ((x = /^(STR|DEX|INT|LUK) \+(\d+)$/.exec(s))) o[x[1]] = (o[x[1]] || 0) + +x[2];
      else if ((x = /^(공격력|마력) \+(\d+)$/.exec(s))) o[x[1]] = (o[x[1]] || 0) + +x[2];
      else if ((x = /^보스 몬스터 데미지 \+(\d+)%$/.exec(s))) o.boss = (o.boss || 0) + +x[1];
      else if ((x = /^몬스터 방어율 무시 \+(\d+)%$/.exec(s))) o.ign = (o.ign || []).concat(+x[1]);
      else if ((x = /^크리티컬 데미지 \+(\d+)%$/.exec(s))) o.cd = (o.cd || 0) + +x[1];
      else if ((x = /^데미지 \+(\d+)%$/.exec(s))) o.dmg = (o.dmg || 0) + +x[1];
    }
    return o;
  }
  // 세트 개수 a → b 로 바뀔 때 얻거나 잃는 단계 효과
  function setStep(tiers, a, b, spec) {
    const d = { mainFlat: 0, subFlat: 0, attFlat: 0, boss: 0, cd: 0, dmg: 0, ignAdd: [], ignRemove: [] };
    const lo = Math.min(a, b), hi = Math.max(a, b), sign = b > a ? 1 : -1;
    const steps = (tiers || []).filter((t) => t.n > lo && t.n <= hi);
    for (const t of steps) {
      const o = parseSetText(t.o);
      d.mainFlat += sign * ((o[spec.main] || 0) + (o.ALL || 0));
      d.subFlat += sign * (o.ALL || 0);
      d.attFlat += sign * (o[spec.att] || 0);
      d.boss += sign * (o.boss || 0); d.cd += sign * (o.cd || 0); d.dmg += sign * (o.dmg || 0);
      for (const x of o.ign || []) (sign > 0 ? d.ignAdd : d.ignRemove).push(x);
    }
    return { d, steps: steps.length * sign };
  }
  const JOB_SUFFIX = { INT: "마법사", STR: "전사", DEX: "궁수", LUK: "도적" };
  function findSet(spec, table, base) {
    const have = (spec.sets || []).find((s) => s.name && s.name.startsWith(base));
    const key = have ? have.name : table[base] ? base : table[`${base}(${JOB_SUFFIX[spec.main]})`] ? `${base}(${JOB_SUFFIX[spec.main]})` : null;
    return { key, n: have ? have.n : 0, tiers: key ? table[key] : null };
  }
  // 잠재 줄 묶음 → 딜 관련 합 (주스탯 %, 올스탯 %, 공/마 %, 보공, 크뎀, 방무 줄 목록, 데미지)
  function potSum(lines, spec, level) {
    const s = { mainPct: 0, subPct: 0, mainFlat: 0, attPct: 0, attFlat: 0, boss: 0, cd: 0, dmg: 0, ign: [] };
    for (const l of lines || []) {
      const t = String(l || "").trim(); let x;
      if ((x = /^(STR|DEX|INT|LUK) \+(\d+)%$/.exec(t))) { if (x[1] === spec.main) s.mainPct += +x[2]; else if ((spec.sub || []).includes(x[1])) s.subPct += +x[2]; }
      else if ((x = /^올스탯 \+(\d+)%$/.exec(t))) { s.mainPct += +x[1]; s.subPct += +x[1]; }
      else if ((x = /^(STR|DEX|INT|LUK) \+(\d+)$/.exec(t))) { if (x[1] === spec.main) s.mainFlat += +x[2]; }
      else if ((x = /^캐릭터 기준 (\d+)레벨 당 (STR|DEX|INT|LUK) \+(\d+)/.exec(t))) { if (x[2] === spec.main) s.mainFlat += Math.floor(Math.min(level || 0, 300) / +x[1]) * +x[3]; }
      else if ((x = /^(공격력|마력) \+(\d+)%$/.exec(t))) { if (x[1] === spec.att) s.attPct += +x[2]; }
      else if ((x = /^(공격력|마력) \+(\d+)$/.exec(t))) { if (x[1] === spec.att) s.attFlat += +x[2]; }
      else if ((x = /^보스 몬스터 데미지 \+(\d+)%$/.exec(t))) s.boss += +x[1];
      else if ((x = /^몬스터 방어율 무시 \+(\d+)%$/.exec(t))) s.ign.push(+x[1]);
      else if ((x = /^크리티컬 데미지 \+(\d+(?:\.\d+)?)%$/.exec(t))) s.cd += +x[1];
      else if ((x = /^데미지 \+(\d+)%$/.exec(t))) s.dmg += +x[1];
    }
    return s;
  }
  // 옥션 감시 조건(최소 조건) → 잠재 합. 모르는 조건이 있으면 null(계산하지 않음)
  const COND_STAT = { strPercent: "STR", dexPercent: "DEX", intPercent: "INT", lukPercent: "LUK" };
  function condPot(cond, spec) {
    const p = cond && cond.pot; if (!p || !Object.keys(p).length) return null;
    const s = { mainPct: 0, subPct: 0, mainFlat: 0, attPct: 0, attFlat: 0, boss: 0, cd: 0, dmg: 0, ign: [], notes: [] };
    for (const [k, v] of Object.entries(p)) {
      const n = Number(v); if (!(n > 0)) continue;
      if (COND_STAT[k]) { if (COND_STAT[k] === spec.main) s.mainPct += n; else return { off: "이 캐릭터 주스탯과 다른 조건이에요" }; }
      else if (k === "allStatPercent") { s.mainPct += n; s.subPct += n; }
      else if (k === "criticalDamagePercent") { s.cd += Math.max(n, 8); s.notes.push("크리티컬 데미지는 한 줄 8%로 봄"); }
      else if (k === "bossDamagePercent") s.boss += n;
      else if (k === "skillCooldownReduction") s.notes.push("재사용 대기시간 줄은 딜 계산에서 뺌");
      else return null;
    }
    return s;
  }
  // 시드링(반지 기술 효과)은 능력치로 값을 매길 수 없어 바꿀 칸에서 뺀다. ring(넥슨 special_ring_level)이 있으면 그걸로, 없으면 이름으로.
  const SEED_RING = /(리스트레인트|컨티뉴어스|웨폰퍼프|리스크테이커|크라이시스|링 오브 썸|얼티메이덤|듀라빌리티|오버패스|레벨퍼프|버든리프트|스위프트|헬스컷|마나컷|크리데미지|크리디펜스|리밋|타워 인핸스먼트|실드 스와프)/;
  const isSeedRing = (e) => (e && e.ring != null ? e.ring > 0 : SEED_RING.test(String((e && e.name) || "")));
  const SLOT_OF_PART = { 반지: ["반지1", "반지2", "반지3", "반지4"], 펜던트: ["펜던트", "펜던트2"] };
  // 감시 품목 하나를 이 캐릭터 장비와 바꿨을 때. 결과: { state: ok|est|no, why, slot, cur, lo, hi, per1e8Lo, per1e8Hi, set: [..], notes: [..] }
  function swapEstimate(spec, equip, row, opts) {
    const o = opts || {}, def = o.def ?? DEF_DEFAULT, table = o.setTable || {}, partIndex = o.partIndex || new Map(), level = o.level || 0;
    const no = (why) => ({ state: "no", why, label: row && row.label });
    if (!spec || !spec.ok) return no("이 캐릭터는 아직 계산 못 해요");
    if (!equip || !equip.length) return no("장비 자료 없음");
    if (!row || !row.cond) return no("감시 조건 자료 없음");
    if (row.cond.seedRing) return no("반지 기술 효과라 능력치로 비교 못 해요");
    if (row.cond.exact === false) return no("이름이 하나로 정해지지 않은 품목이에요");
    const np = condPot(row.cond, spec);
    if (!np) return no("잠재 조건이 없거나 알 수 없는 조건이라 옵션을 확실히 몰라요");
    if (np.off) return no(np.off);
    const part = partIndex.get(row.name);
    if (!part) return no("어느 부위인지 확인 못 했어요");
    const slots = (SLOT_OF_PART[part] || [part]).filter((sl) => equip.some((e) => e.slot === sl));
    const same = equip.filter((e) => e.name === row.name && slots.includes(e.slot));
    const cands = same.length ? same : equip.filter((e) => slots.includes(e.slot) && !(part === "반지" && isSeedRing(e)));
    if (!cands.length) return no(part === "반지" ? "시드링이 아닌 반지 칸이 없어요" : "바꿀 칸이 비어 있어요");
    let best = null;
    for (const cur of cands) {
      const cp = potSum(cur.potLines, spec, level);
      const d = { mainPct: np.mainPct - cp.mainPct, subPct: np.subPct - cp.subPct, mainFlat: np.mainFlat - cp.mainFlat, subFlat: 0,
        attPct: np.attPct - cp.attPct, attFlat: np.attFlat - cp.attFlat, boss: np.boss - cp.boss, cd: np.cd - cp.cd, dmg: np.dmg - cp.dmg, ignAdd: np.ign.slice(), ignRemove: cp.ign.slice() };
      const set = [];
      const sOld = setOf(cur.name), sNew = setOf(row.name);
      let setUnknown = false;
      if (sOld !== sNew) {
        for (const [base, delta] of [[sOld, -1], [sNew, +1]]) {
          if (!base) continue;
          const f = findSet(spec, table, base);
          if (!f.tiers) { setUnknown = true; set.push({ name: base, from: f.n, to: f.n + delta, unknown: true }); continue; }
          const st = setStep(f.tiers, f.n, f.n + delta, spec);
          for (const k of ["mainFlat", "subFlat", "attFlat", "boss", "cd", "dmg"]) d[k] += st.d[k];
          d.ignAdd.push(...st.d.ignAdd); d.ignRemove.push(...st.d.ignRemove);
          set.push({ name: f.key, from: f.n, to: f.n + delta, steps: st.steps });
        }
      }
      const r = specChange(spec, d, def);
      if (!r) continue;
      const cand = { cur, r, set, setUnknown };
      if (!best || r.lo > best.r.lo) best = cand;
    }
    if (!best) return no("계산 못 했어요");
    const notes = np.notes.slice();
    if (best.cur.name !== row.name) notes.push("별·추가옵션·기본 능력치 차이는 빼고 잠재·세트만 비교");
    else notes.push("별·추가옵션은 지금 것과 같다고 봄");
    notes.push("에디셔널은 지금 것과 같다고 봄");
    if (best.setUnknown) notes.push("세트 단계 효과를 확인 못 한 세트가 있어 뺐어요");
    const price = row.best;
    const per = (x) => (price > 0 ? x / (price / 1e8) : null);
    return { state: "est", label: row.label, slot: best.cur.slot, cur: best.cur.name, curIcon: best.cur.icon || null, lo: best.r.lo, hi: best.r.hi, price: price ?? null,
      per1e8Lo: per(best.r.lo), per1e8Hi: per(best.r.hi), set: best.set, setBreak: best.set.some((s) => s.steps < 0), notes };
  }

  // ---------- 성장 기록 ----------
  // series: [[날짜, 레벨, 경험치%, 전투력, 원래 경험치], ...] 날짜순. 최근 7일 속도로 다음 레벨 날짜.
  // 점이 2개 미만이거나, 3일보다 짧거나, 늘지 않았으면 예상하지 않는다(null).
  function dayDiff(a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5); }
  function nextLevel(series, today) {
    const pts = (series || []).filter((p) => p && p[1] != null && p[2] != null && dayDiff(p[0], today) <= 7 && dayDiff(p[0], today) >= 0);
    if (pts.length < 2) return { why: "최근 7일 기록이 모자라요" };
    const a = pts[0], b = pts[pts.length - 1];
    const days = dayDiff(a[0], b[0]);
    if (days < 3) return { why: "최근 기록이 3일보다 짧아요" };
    const xa = a[1] + a[2] / 100, xb = b[1] + b[2] / 100;
    if (!(xb > xa)) return { why: "최근 7일 동안 경험치가 늘지 않았어요" };
    const perDay = (xb - xa) / days;
    const left = (1 - b[2] / 100) / perDay - 1e-9;
    const at = new Date(Date.parse(b[0] + "T00:00:00Z") + Math.ceil(left) * 864e5).toISOString().slice(0, 10);
    return { perDay: perDay * 100, days: Math.ceil(left), date: at, from: a[0], to: b[0], crossed: b[1] > a[1] };
  }
  // 빠진 날을 이어 붙이지 않도록, 그래프는 하루 간격이 끊기면 선을 나눈다.
  function splitRuns(series, idx) {
    const runs = []; let cur = [];
    for (let i = 0; i < (series || []).length; i++) {
      const p = series[i]; const v = p[idx];
      if (v == null) { if (cur.length) runs.push(cur); cur = []; continue; }
      if (cur.length && dayDiff(cur[cur.length - 1][0], p[0]) > 1) { runs.push(cur); cur = []; }
      cur.push([p[0], v]);
    }
    if (cur.length) runs.push(cur);
    return runs;
  }

  // ---------- 연무장 ----------
  // 두 기록의 능력치로 본 예상 변화와 실제 초당 데미지 변화. 능력치가 없으면 예상은 null.
  function battleStats(info, spec) {
    if (!info || !info.stats || !spec || !spec.ok) return null;
    const m = new Map(info.stats);
    const n = (k) => { const v = Number(m.get(k)); return m.has(k) && isFinite(v) ? v : null; };
    const st = { main: n(spec.main), sub: (spec.sub || []).reduce((t, k) => (t == null || n(k) == null ? null : t + n(k)), 0), att: n(spec.att), dmg: n("데미지"), boss: n("보스 몬스터 데미지"), ign: n("방어율 무시"), cd: n("크리티컬 데미지"), cr: n("크리티컬 확률"), fd: n("최종 데미지") };
    return Object.values(st).some((v) => v == null) ? null : st;
  }
  function battleCompare(a, b, spec, def) {
    if (!a || !b || !(a.dps > 0) || !(b.dps > 0)) return null;
    const actual = (b.dps / a.dps - 1) * 100;
    const sa = battleStats(a.info, spec), sb = battleStats(b.info, spec);
    const ia = sa && dealIndex(sa, def), ib = sb && dealIndex(sb, def);
    const predicted = ia > 0 && ib > 0 ? (ib / ia - 1) * 100 : null;
    const diffs = [];
    if (sa && sb) for (const [k, label] of [["main", "주스탯"], ["sub", "부스탯"], ["att", "공/마"], ["dmg", "데미지"], ["boss", "보스 데미지"], ["ign", "방어율 무시"], ["cd", "크리티컬 데미지"], ["fd", "최종 데미지"]]) if (sa[k] !== sb[k]) diffs.push([label, sa[k], sb[k]]);
    return { actual, predicted, error: predicted == null ? null : actual - predicted, diffs };
  }

  // ---------- 경험치 계산 ----------
  // 콘텐츠 1번에 오르는 경험치 %는 exp-data.json(메이플로드 수치, 공식 값이 있으면 공식 먼저)에서 읽는다.
  // 레벨이 오르면 같은 경험치라도 %가 줄어드는데, 레벨 사이 필요 경험치 비율은 성장의 비약(259) 값의 비율로 구한다.
  const EXP_MIN = 260, EXP_MAX = 300;
  const AQ = ["yeoro", "chewchew", "lacheln", "arcana", "morass", "esfera", "moonbridge", "maze", "limen"];
  const GQ = ["cernium", "arcs", "odium", "dowonkyung", "arteria", "carcion", "tallahart", "geardrak", "ultima"];
  const EPIC = ["high_mountain", "angler_company", "nightmare_paradise", "aurum_regis"];
  function expLevel(data, L) {
    if (!data || !data.levels) return null;
    const base = data.levels[L]; if (!base) return null;
    const off = data.official && data.official[L];
    if (!off) return base;
    const m = JSON.parse(JSON.stringify(base));
    for (const [g, o] of Object.entries(off)) { if (o && typeof o === "object" && m[g] && typeof m[g] === "object") Object.assign(m[g], o); else m[g] = o; }
    return m;
  }
  // 레벨 a의 1%가 레벨 b에서 몇 %인지(레벨 b가 더 높으면 1보다 작다)
  function reqRatio(data, a, b) {
    if (a === b) return 1;
    const x = expLevel(data, a), y = expLevel(data, b);
    const ea = x && x.elixir && x.elixir.e259, eb = y && y.elixir && y.elixir.e259;
    return ea > 0 && eb > 0 ? eb / ea : null;
  }
  const pos = (x) => (typeof x === "number" && x > 0 ? x : 0);
  // 하루에 오르는 % (그 레벨 기준). plan: { aq:[], gq:[], auto, mpRuns, mpMode, epic:{key:"1배"}, mpx, aqw, huntPct, huntH, huntLv, addPct }
  function expDay(data, L, plan, dow) {
    const x = expLevel(data, L); if (!x) return null;
    const p = plan || {};
    const parts = { quest: 0, mp: 0, weekly: 0, hunt: 0 };
    const pick = (list, have, chosen) => list.filter((k) => pos(have && have[k]) && (chosen.includes(k) || (p.auto && p.newAt && !(p.newAt[k] <= (p.fromLv || 0)))));
    const aq = pick(AQ, x.aq, p.aq || []), gq = pick(GQ, x.gq, p.gq || []);
    for (const k of aq) parts.quest += x.aq[k];
    for (const k of gq) parts.quest += x.gq[k];
    const runs = Math.max(0, Number(p.mpRuns) || 0);
    if (runs) {
      const best = Math.max(0, ...Object.values(x.mp || {}).map(pos));
      const mm = (data.mult && data.mult.mp) || { normal: 1, sunday: 1.5, special: 4 };
      const f = p.mpMode === "special" ? mm.special : p.mpMode === "sunday" && dow === 0 ? mm.sunday : 1;
      parts.mp = runs * best * f;
    }
    let wk = 0;
    const em = (data.mult && data.mult.epic) || { "1배": 1, "4배": 5, "8배": 9 };
    for (const [k, m] of Object.entries(p.epic || {})) wk += pos(x.epic && x.epic[k]) * (em[m] || 1);
    if (p.mpx) wk += pos(x.mpx);
    if (p.aqw) for (const k of AQ) wk += pos(x.aqw && x.aqw[k]);
    parts.weekly = wk / 7;
    const h = Math.max(0, Number(p.huntH) || 0), hp = Math.max(0, Number(p.huntPct) || 0);
    if (h && hp) {
      const r = reqRatio(data, p.huntLv || L, L);
      if (r != null) parts.hunt = h * hp * r * (1 + Math.max(0, Number(p.addPct) || 0) / 100);
    }
    return { total: parts.quest + parts.mp + parts.weekly + parts.hunt, parts, aq, gq };
  }
  // 새 지역 퀘스트가 처음 열리는 레벨(데이터에서 값이 처음 생기는 레벨)
  function expUnlocks(data) {
    const at = {};
    for (let L = EXP_MIN; L < EXP_MAX; L++) {
      const x = expLevel(data, L); if (!x) continue;
      for (const k of AQ) if (pos(x.aq && x.aq[k]) && at[k] == null) at[k] = L;
      for (const k of GQ) if (pos(x.gq && x.gq[k]) && at[k] == null) at[k] = L;
    }
    return at;
  }
  // 버닝: 260~284 사이에서 레벨이 오를 때 더 오르는 레벨 수(끝나는 날이 지나면 안 씀)
  function burnExtra(burn, L, date) {
    if (!burn || !burn.on) return 0;
    if (burn.end && date > burn.end) return 0;
    const from = burn.from || 260, to = burn.to || 284;
    return L >= from && L < to ? Math.max(0, Number(burn.extra) || 1) : 0;
  }
  // 하루씩 더해 목표 레벨까지 며칠 걸리는지. perDayFixed가 있으면 그 레벨 기준 하루 %를 레벨에 맞춰 줄여 쓴다.
  function expDays(data, start, target, plan, opt) {
    const o = opt || {};
    let L = Number(start.level), rate = Number(start.rate) || 0;
    const T = Math.min(EXP_MAX, Number(target));
    if (!(L >= EXP_MIN && L < EXP_MAX) || !(T > L)) return { why: L >= EXP_MAX ? "300레벨부터는 수치가 없어요" : L < EXP_MIN ? "260레벨 아래는 수치를 아직 안 담았어요" : "목표 레벨이 지금보다 높아야 해요" };
    const t0 = Date.parse((o.today || new Date().toISOString().slice(0, 10)) + "T00:00:00Z");
    const path = [];
    for (let d = 1; d <= 3650; d++) {
      const date = new Date(t0 + d * 864e5).toISOString().slice(0, 10);
      const dow = new Date(t0 + d * 864e5).getUTCDay();
      let g;
      if (o.fixed) { const r = reqRatio(data, o.fixed.level, L); g = r == null ? 0 : o.fixed.perDay * r; }
      else { const day = expDay(data, L, plan, dow); g = day ? day.total : 0; }
      if (!(g > 0)) return { why: d === 1 ? "하루에 오르는 경험치가 0이에요" : `${L}레벨 수치가 없어 더 못 셌어요` };
      rate += g;
      while (rate >= 100 && L < T) {
        const nl = Math.min(T, L + 1 + burnExtra(o.burn, L, date));
        const r = reqRatio(data, L, nl);
        rate = (rate - 100) * (r == null ? 0 : r);
        L = nl;
      }
      path.push([date, L, rate]);
      if (L >= T) return { days: d, date, path };
    }
    return { why: "10년 넘게 걸려 세지 않았어요" };
  }
  // 한 가지 콘텐츠만 반복할 때 목표까지 몇 번(레벨이 오르면 그 레벨 값으로 바꿔 센다)
  function expRuns(data, start, target, valueAt) {
    let L = Number(start.level), rate = Number(start.rate) || 0, n = 0;
    const T = Math.min(EXP_MAX, Number(target));
    while (L < T) {
      const lx = expLevel(data, L); if (!lx) return null;
      const v = valueAt(lx, L);
      if (!(v > 0)) return null;
      const need = Math.ceil((100 - rate) / v - 1e-9);
      if (need > 1e7) return null;
      n += need; rate = rate + need * v - 100;
      const r = reqRatio(data, L, L + 1); rate = rate * (r == null ? 0 : r); L += 1;
    }
    return n;
  }
  // 스케줄러에 등록한 숙제를 경험치 계산 고르기로 바꾼다.
  function expFromSched(data, sched) {
    const names = (data && data.names) || {};
    const d = (sched && sched.daily) || [], w = (sched && sched.weekly) || [];
    const reg = (list) => list.filter((t) => t && t.reg).map((t) => String(t.name || ""));
    const dn = reg(d), wn = reg(w);
    const has = (list, k) => names[k] && list.some((n) => n.includes(names[k]));
    const plan = { aq: AQ.filter((k) => has(dn, k)), gq: GQ.filter((k) => has(dn, k)), epic: {}, mpRuns: 0, mpx: false, aqw: false };
    if (dn.some((n) => n.includes("몬스터파크"))) plan.mpRuns = 7;
    for (const k of EPIC) if (has(wn, k)) plan.epic[k] = "1배";
    if (wn.some((n) => n.includes("익스트림"))) plan.mpx = true;
    plan.fromSched = dn.length + wn.length > 0;
    return plan;
  }
  // 날짜가 지난 이벤트는 저절로 뺀다.
  function liveEvents(list, today) {
    return (list || []).filter((e) => e && (!e.start || e.start <= today) && (!e.end || e.end >= today));
  }

  const api = { navFromHash, DIFF, CYCLE, korStat, meso, power, freshness, agoText, kstText, taskState, homework, weeklyBoss, monthlyBoss, bossText, boardCounts, boardDefault, boardPick, priceIndex, bossIncome, splitUpload, keyFromHash, b64urlToBytes, isReboot, isChallengers,
    BOSS_DEF, DEF_DEFAULT, LINES, dealIndex, critMul, defMul, specChange, specLines, SET_RULES, setOf, parseSetText, setStep, findSet, potSum, condPot, swapEstimate, isSeedRing, dayDiff, nextLevel, splitRuns, battleStats, battleCompare,
    EXP_MIN, EXP_MAX, AQ, GQ, EPIC, expLevel, reqRatio, expDay, expUnlocks, burnExtra, expDays, expRuns, expFromSched, liveEvents };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BookCalc = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
