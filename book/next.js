// 다음에 뭐 할까: 지금 장비를 목표 세팅(goal-data.json)과 부위별로 비교해 할 일을 줄 세운다. 화면(app.js)과 시험(node)에서 함께 쓴다.
// 근거가 없는 상승·비용은 null(화면 '모름'). 지어내지 않는다.
(function (root) {
  "use strict";
  const C = root.BookCalc || (typeof require === "function" ? require("./calc.js") : null);
  const EOK = 1e8, MIN_GAIN = 0.2; // 이보다 작게 오르는 잠재·에디 차이는 '목표만큼 됨'으로 본다

  // ---------- 스타포스로 붙는 능력치(무기 제외, 널리 공개된 표. 우리 캐릭터 장비 합계로 확인) ----------
  const BANDS = [ // [장비 레벨 아래, 위, 16~22성 한 번에 붙는 스탯, 16성부터 붙는 공/마]
    [128, 137, 7, [7, 8, 9, 10, 11, 12, 14]], [138, 149, 9, [8, 9, 10, 11, 12, 13, 15]], [150, 159, 11, [9, 10, 11, 12, 13, 14, 16]],
    [160, 199, 13, [10, 11, 12, 13, 14, 15, 17]], [200, 249, 15, [12, 13, 14, 15, 16, 17, 19]], [250, 299, 17, [14, 15, 16, 17, 18, 19, 21]]];
  function starStat(level, star) {
    const n = Number(star) || 0;
    if (n > 22) return null;
    let stat = 0, att = 0;
    for (let i = 1; i <= Math.min(n, 15); i++) stat += i <= 5 ? 2 : 3;
    if (n > 15) {
      const b = BANDS.find((x) => level >= x[0] && level <= x[1]);
      if (!b) return null; // 15성까지는 레벨과 상관없이 같지만 그 위는 레벨을 알아야 한다
      for (let i = 16; i <= n; i++) { stat += b[2]; att += b[3][i - 16]; }
    }
    return { stat, att };
  }

  // ---------- 잠재 ----------
  const KEYS = ["mainPct", "subPct", "mainFlat", "subFlat", "attPct", "attFlat", "boss", "cd", "dmg"];
  const blank = () => ({ mainPct: 0, subPct: 0, mainFlat: 0, subFlat: 0, attPct: 0, attFlat: 0, boss: 0, cd: 0, dmg: 0, ignAdd: [], ignRemove: [] });
  function put(d, s, sign) {
    for (const k of KEYS) d[k] += sign * (s[k] || 0);
    (sign > 0 ? d.ignAdd : d.ignRemove).push(...(s.ign || []));
    return d;
  }
  const goalPot = (g) => ({ mainPct: g.main || 0, attPct: g.attPct || 0, attFlat: g.attFlat || 0, boss: g.boss || 0, ign: g.ign || [] });
  // 이 직업 딜에 도움이 안 되는 줄
  function offLines(lines, spec) {
    return (lines || []).filter((l) => {
      if (!l || /재사용 대기시간|크리티컬 확률/.test(l)) return false;
      const s = C.potSum([l], spec, 300);
      return !s.ign.length && !["mainPct", "subPct", "mainFlat", "attPct", "attFlat", "boss", "cd", "dmg"].some((k) => s[k]);
    });
  }
  const optNum = (list, name) => { const x = (list || []).find((o) => o[0] === name); return x ? parseFloat(String(x[1]).replace("+", "")) || 0 : 0; };
  const itemTotal = (e, spec) => ({ main: optNum(e.totalOpt, spec.main), sub: optNum(e.totalOpt, spec.sub && spec.sub[0]), att: optNum(e.totalOpt, spec.att),
    all: optNum(e.totalOpt, "올스탯"), ign: optNum(e.totalOpt, "몬스터 방어율 무시"), boss: optNum(e.totalOpt, "보스 몬스터 데미지") });

  // ---------- 세트 ----------
  function setMove(d, spec, table, from, to) {
    const a = C.setOf(from), b = C.setOf(to), out = [];
    if (a === b) return out;
    for (const [base, delta] of [[a, -1], [b, 1]]) {
      if (!base) continue;
      const f = C.findSet(spec, table || {}, base);
      if (!f.tiers) { out.push({ name: base, from: f.n, to: f.n + delta, unknown: true, steps: 0 }); continue; }
      const st = C.setStep(f.tiers, f.n, f.n + delta, spec);
      for (const k of ["mainFlat", "subFlat", "attFlat", "boss", "cd", "dmg"]) d[k] += st.d[k];
      d.ignAdd.push(...st.d.ignAdd); d.ignRemove.push(...st.d.ignRemove);
      out.push({ name: f.key, from: f.n, to: f.n + delta, steps: st.steps });
    }
    return out;
  }
  const breaks = (set) => set.some((s) => s.steps < 0);
  const setText = (set) => set.filter((s) => s.steps || s.unknown).map((s) => `${s.name.replace(/\(.+\)$/, "")} ${s.from}→${s.to}개${s.unknown ? " (효과 확인 못 함)" : s.steps < 0 ? " 효과 잃음" : " 효과 얻음"}`).join(" · ");

  // ---------- 목표 칸 짝짓기 ----------
  // 같은 이름의 장비를 먼저 짝짓고, 남은 목표에는 남은 칸을 준다(시드링 칸은 시드링 목표에만).
  function matchGoals(data, equip) {
    const eq = (equip || []).filter((e) => !/^예비/.test(e.slot || "")), used = new Set(), out = new Map();
    for (const g of data.goals) {
      const e = eq.find((x) => g.slots.includes(x.slot) && !used.has(x.slot) && new RegExp(g.match).test(x.name));
      if (e) { used.add(e.slot); out.set(g.id, { goal: g, cur: e, same: true }); }
    }
    for (const g of data.goals) {
      if (out.has(g.id)) continue;
      const e = eq.find((x) => g.slots.includes(x.slot) && !used.has(x.slot) && !!g.seed === C.isSeedRing(x)) || null;
      if (e) used.add(e.slot);
      out.set(g.id, { goal: g, cur: e, same: false });
    }
    return data.goals.map((g) => out.get(g.id));
  }

  const per = (x, cost) => (x != null && cost > 0 ? x / (cost / EOK) : null);
  const gainOf = (spec, lo, hi, def) => { // 적은 쪽·많은 쪽 변화를 각각 넣어 전체 범위
    const a = C.specChange(spec, lo, def), b = C.specChange(spec, hi || lo, def);
    return a && b ? { lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) } : null;
  };
  function finish(t, r, cost) {
    t.lo = r ? r.lo : null; t.hi = r ? r.hi : null; t.cost = cost != null ? cost : null;
    t.perLo = per(t.lo, t.cost); t.perHi = per(t.hi, t.cost);
    return t;
  }
  const word = (t, spec) => C.korStat(String(t || "").replace(/\bINT\b/g, spec.main).replace(/마력/g, spec.att));

  // ---------- (가) 갖고 있는 장비 마무리 ----------
  function finishTasks(m, spec, data, opt) {
    const g = m.goal, e = m.cur, out = [], gear = data.gear[e.name] || {};
    const base = { group: "own", id: g.id, slot: e.slot, name: e.name, icon: e.icon || null };
    if (g.star && (e.star || 0) < g.star) {
      const a = starStat(gear.lv, e.star), b = starStat(gear.lv, g.star);
      const d = blank(); let r = null;
      if (a && b && e.slot !== "무기") { d.mainFlat = d.subFlat = b.stat - a.stat; d.attFlat = b.att - a.att; r = gainOf(spec, d, null, opt.def); }
      const cost = g.enh && g.enh.from === (e.star || 0) ? g.enh.eok * EOK : null;
      out.push(finish({ ...base, kind: "star", title: "별 올리기", now: `${e.star || 0}성`, goal: `${g.star}성`, costNote: cost ? "영상 기준 평균값" : null, notes: [] }, r, cost));
    }
    const left = e.left != null ? e.left : null;
    if (/완작|파편작|10작/.test(g.extra || "") && g.slots.some((s) => /반지|펜던트|장식|귀고리|벨트/.test(s)) && (left != null ? left > 0 : !e.scroll)) {
      const n = left != null ? left : gear.slots || 1, known = left != null || !!gear.slots;
      const mk = (x) => Object.assign(blank(), { attFlat: x * n });
      out.push(finish({ ...base, kind: "scroll", title: "주문서 작", now: `${e.scroll || 0}작`, goal: known ? `${n}번 더` : "완작", big: false,
        notes: [known ? data.scroll.text : `남은 횟수를 몰라 1번만 계산 · ${data.scroll.text}`] }, gainOf(spec, mk(data.scroll.lo), mk(data.scroll.hi), opt.def), null));
    }
    for (const [kind, gp, text, lines, grade] of [["pot", g.pot, g.potText, e.potLines, e.pot], ["add", g.add, g.addText, e.addLines, e.add]]) {
      if (!gp) continue;
      const d = put(put(blank(), goalPot(gp), 1), C.potSum(lines, spec, opt.level), -1);
      const r = C.specChange(spec, d, opt.def), off = offLines(lines, spec), none = !(lines || []).some(Boolean);
      if (!none && !(r && r.lo >= MIN_GAIN)) continue;
      const notes = [];
      if (off.length) notes.push(`안 맞는 줄: ${off.map(C.korStat).join(", ")}`);
      const cr = (lines || []).reduce((t, l) => { const x = /^크리티컬 확률 \+(\d+)%$/.exec(l || ""); return t + (x ? +x[1] : 0); }, 0);
      if (cr && spec.stat.cr != null) notes.push(spec.stat.cr - cr >= 100 ? `크리티컬 확률은 이 줄이 없어도 ${spec.stat.cr - cr}%라 남아요` : "이 줄을 지우면 크리티컬 확률이 100% 아래로 내려가요");
      out.push(finish({ ...base, kind, title: kind === "pot" ? "잠재 바꾸기" : none ? "에디 넣기" : "에디 바꾸기", now: none ? "없음" : `${grade ? grade + " " : ""}${lines.filter(Boolean).map(C.korStat).join(" · ")}`, goal: word(text, spec),
        big: !!(gp.attPct || gp.boss || gp.main > 20), notes }, r, null));
    }
    return out;
  }

  // ---------- (나) 새로 살 것 ----------
  const condText = (s) => C.korStat(String(s || "").replace(/INT(?=\d)/g, "INT ").replace(/가(\d+)$/, "· 가위 $1회 이상"));
  function buyTask(row, ms, spec, equip, data, opt) {
    const price = row.best > 0 ? row.best : null;
    const t = { group: "buy", id: "buy:" + row.label, kind: "buy", title: "사기", name: row.name, label: row.label, now: null, goal: condText(row.spec), price, p50: row.p50 || null, notes: [], state: "ok" };
    const eq = (equip || []).filter((e) => !/^예비/.test(e.slot || ""));
    const cond = row.cond;
    if (!cond) return finish({ ...t, state: "unknown", notes: ["감시 조건 자료가 없어요"] }, null, price);
    if (cond.seedRing) {
      const have = (equip || []).filter((e) => e.ring > 0 && e.name.includes(row.name)).sort((a, b) => b.ring - a.ring)[0];
      t.now = have ? `${have.name} ${have.ring}레벨` : "없음"; t.goal = `${cond.seedRing}레벨`; t.slot = "반지"; t.icon = have && have.icon;
      if (have && have.ring >= cond.seedRing) return finish({ ...t, state: "have", notes: [`이미 ${have.ring}레벨이 있어요`] }, null, price);
      return finish({ ...t, state: "unknown", notes: ["반지 기술 효과라 딜 상승을 계산할 수 없어요"] }, null, price);
    }
    const goal = ms.find((m) => new RegExp(m.goal.match).test(row.name) && m.goal.id !== "sub" && m.goal.slots.some((s) => s.replace(/\d$/, "") === (opt.partIndex.get(row.name) || "").replace(/\d$/, "")))
      || (cond.exact === false ? ms.find((m) => m.goal.name.includes(row.name)) : null);
    if (cond.exact === false || !cond.pot || !Object.keys(cond.pot).length) {
      const cur = goal && goal.cur; t.slot = cur && cur.slot; t.icon = cur && cur.icon; t.now = cur && cur.name;
      const set = cur ? setMove(blank(), spec, opt.setTable, cur.name, goal.goal.name) : [];
      return finish({ ...t, state: "unknown", notes: ["옵션이 매물마다 달라 딜 상승을 계산할 수 없어요", setText(set)].filter(Boolean) }, null, price);
    }
    // 바꿀 칸: 이미 목표 장비가 있는 칸은 건드리지 않는다. 마음껏 바꿀 수 있는 칸 중 가장 이득인 곳.
    const sw = C.swapEstimate(spec, eq.filter((e) => e.name === row.name || !ms.some((m) => m.same && m.cur === e && m.goal.id !== "sub")), row, { def: opt.def, setTable: opt.setTable, partIndex: opt.partIndex, level: opt.level });
    if (sw.state !== "est") return finish({ ...t, state: "unknown", notes: [sw.why] }, null, price);
    const cur = eq.find((e) => e.slot === sw.slot);
    t.slot = cur.slot; t.now = `${cur.name} ${cur.star ? cur.star + "성" : ""}`.trim(); t.icon = cur.icon; t.curName = cur.name;
    const gear = data.gear[row.name] || {}, gl = goal && goal.goal;
    // 별 조건이 없고 0성부터 강화 비용을 알면 '사서 목표 별까지'로 묶어 본다.
    const enh = cond.star == null && gl && gl.enh && gl.enh.from === 0 ? gl.enh : null;
    const star = cond.star != null ? cond.star : enh ? enh.to : null;
    const sNew = star != null ? starStat(gear.lv, star) : null, sCur = starStat((data.gear[cur.name] || {}).lv, cur.star);
    const dSet = blank(), set = setMove(dSet, spec, opt.setTable, cur.name, row.name);
    t.set = set; t.setText = setText(set);
    if (!sNew || !sCur) {
      // 별을 모르는 매물은 잠재·세트만 비교한 값. 세트가 깨지면 추천하지 않는다.
      t.notes.push("별을 몰라 잠재·세트만 비교했어요");
      if (breaks(set)) { t.state = "break"; if (cur.star) t.notes.push(`지금 ${cur.star}성도 잃어요`); }
      return finish(t, { lo: sw.lo, hi: sw.hi }, price);
    }
    const tot = itemTotal(cur, spec), pot = C.condPot(cond, spec), curPot = C.potSum(cur.potLines, spec, opt.level), curAdd = C.potSum(cur.addLines, spec, opt.level);
    const side = (rich) => { // rich=false: 매물에 추가옵션·작이 없다고 봄 / true: 지금 장비만큼 있다고 봄
      const d = blank();
      put(put(d, pot, 1), curPot, -1);
      const rest = { main: tot.main - sCur.stat, sub: tot.sub - sCur.stat, att: tot.att - sCur.att };
      const extra = (k, b) => (rich ? Math.max(rest[k], b || 0) : b || 0);
      d.mainFlat += sNew.stat + extra("main", gear.main) - tot.main;
      d.subFlat += sNew.stat + extra("sub", gear.main) - tot.sub;
      d.attFlat += sNew.att + extra("att", gear.att) - tot.att;
      if (!rich) { d.mainPct -= tot.all; d.subPct -= tot.all; d.boss -= tot.boss; if (tot.ign) d.ignRemove.push(tot.ign); }
      const hasAdd = (cur.addLines || []).some(Boolean);
      if (!rich) put(d, curAdd, -1);
      else if (!hasAdd && cond.addGrade >= 2 && gl && gl.add) put(d, goalPot(gl.add), 1);
      else if (!hasAdd && cond.addGrade >= 2) put(d, { mainPct: 4, attFlat: 10 }, 1); // 다른 장신구 목표와 같은 에픽 에디
      for (const k of ["mainFlat", "subFlat", "attFlat", "boss", "cd", "dmg"]) d[k] += dSet[k];
      d.ignAdd.push(...dSet.ignAdd); d.ignRemove.push(...dSet.ignRemove);
      return d;
    };
    const r = gainOf(spec, side(false), side(true), opt.def);
    if (enh) { t.enhCost = enh.eok * EOK; t.goal = `${condText(row.spec)} 사서 ${enh.to}성까지`; t.costNote = `매물 ${C.meso(price) || "모름"} + 강화 ${C.meso(t.enhCost)}(영상 기준 평균값)`; }
    if (!gear.main) t.notes.push("새 장비의 기본 능력치는 확인 못 해 뺐어요");
    finish(t, r, price == null ? null : price + (t.enhCost || 0));
    if (breaks(set) && !(t.lo > 0)) t.state = "break"; else if (!(t.hi > 0)) t.state = "loss";
    return t;
  }

  // 티어 보상처럼 먼저 확인할 것
  function checkTask(m, spec, data, opt) {
    const g = m.goal, e = m.cur, gear = data.gear[g.name] || {};
    const t = { group: "buy", id: "check:" + g.id, kind: "check", state: "check", title: "보상 먼저 확인", slot: e.slot, name: g.name, icon: e.icon, now: `${e.name} ${e.star || 0}성`, goal: `${g.star}성 · ${word(g.potText, spec)}`, notes: [g.checkFirst] };
    const s = starStat(gear.lv, g.star);
    if (!s || gear.main == null) return finish(t, null, null);
    const tot = itemTotal(e, spec);
    const mk = (att) => {
      const d = blank();
      put(put(d, goalPot(g.pot), 1), C.potSum(e.potLines, spec, opt.level), -1); put(put(d, goalPot(g.add), 1), C.potSum(e.addLines, spec, opt.level), -1);
      d.mainFlat += gear.main + s.stat - tot.main; d.subFlat += gear.main + s.stat - tot.sub; d.attFlat += att + s.att - tot.att;
      if (gear.ign) d.ignAdd.push(gear.ign);
      if (tot.ign) d.ignRemove.push(tot.ign);
      return d;
    };
    t.notes.push(`상승은 ${g.star}성·10작·잠재·에디까지 다 했을 때 값이에요`);
    return finish(t, gainOf(spec, mk(gear.att), mk(gear.attHi || gear.att), opt.def), null);
  }

  // ---------- 모두 모아 줄 세우기 ----------
  // o: { spec, equip, goal(goal-data), auction rows 또는 null, setTable, partIndex, level, def }
  function plan(o) {
    const spec = o.spec, data = o.goal;
    if (!spec || !spec.ok || !data || !data.goals || !o.equip || !o.equip.length) return null;
    const opt = { def: o.def == null ? C.DEF_DEFAULT : o.def, setTable: o.setTable || {}, partIndex: new Map(o.partIndex || []), level: o.level || 0 };
    // 아무 캐릭터도 안 가진 장비(거대한 공포 등)는 목표 세팅의 칸으로 부위를 안다.
    for (const g of data.goals) if (!opt.partIndex.has(g.name)) opt.partIndex.set(g.name, g.slots[0].replace(/\d$/, ""));
    const ms = matchGoals(data, o.equip);
    const own = [], table = [], check = [];
    const rows = (o.rows || []).filter((r) => r && !r.listingOnly);
    const buys = rows.map((r) => buyTask(r, ms, spec, o.equip, data, opt));
    for (const m of ms) {
      const g = m.goal, e = m.cur;
      const row = { slot: e ? e.slot : g.slots[0], cur: e ? `${e.name}${e.star ? ` ${e.star}성` : ""}` : "빈칸", goal: `${g.name}${g.star ? ` ${g.star}성` : ""}`, detail: word([g.potText && `잠재 ${g.potText}`, g.addText && `에디 ${g.addText}`, g.extra].filter(Boolean).join(" · "), spec) };
      table.push(row);
      if (!e) { row.state = "빈칸"; continue; }
      if (g.seed) { row.state = (e.ring || 0) >= g.seed ? "됨" : `${e.ring || 0}레벨`; continue; }
      if (m.same) {
        const list = finishTasks(m, spec, data, opt); own.push(...list);
        row.state = list.length ? `할 일 ${list.length}개` : "됨"; row.todo = list.length;
        const off = offLines([...(e.potLines || []), ...(e.addLines || [])], spec);
        if (off.length && !list.some((t) => t.notes.some((n) => /안 맞는 줄/.test(n)))) row.off = `안 맞는 줄이 있지만 목표만큼은 됐어요: ${off.map(C.korStat).join(", ")}`;
        continue;
      }
      if (g.checkFirst) { check.push(checkTask(m, spec, data, opt)); row.state = "보상 확인"; continue; }
      if (breaks(setMove(blank(), spec, opt.setTable, e.name, g.name))) { row.state = "나중에"; row.setHold = C.setOf(e.name); continue; }
      const d = g.pot ? C.specChange(spec, put(put(blank(), goalPot(g.pot), 1), C.potSum(e.potLines, spec, opt.level), -1), opt.def) : null;
      row.state = d && d.lo < MIN_GAIN && (e.star || 0) >= (g.star || 0) ? "지금 걸로 충분" : "바꿀 것";
    }
    const byGain = (a, b) => (b.lo ?? -1e9) - (a.lo ?? -1e9);
    own.sort(byGain);
    const good = buys.filter((t) => t.state === "ok" && t.lo > 0).sort((a, b) => (b.perLo ?? -1e9) - (a.perLo ?? -1e9) || byGain(a, b));
    const later = buys.filter((t) => t.state === "break" || t.state === "loss" || t.state === "have" || (t.state === "ok" && !(t.lo > 0)));
    const unknown = buys.filter((t) => t.state === "unknown");
    // 같은 칸의 매물은 하나만(거공27·거공30처럼) 전체 순위에 넣는다.
    const seen = new Set(), top = [];
    for (const t of [...own, ...good].filter((x) => x.lo > 0).sort(byGain)) {
      if (t.group === "buy") { if (seen.has(t.slot)) continue; seen.add(t.slot); }
      top.push(t);
    }
    return { own, buy: good, check, later, unknown, table, top: top.slice(0, 5), value: [...own, ...good].filter((t) => t.lo > 0 && t.perLo > 0).sort((a, b) => b.perLo - a.perLo)[0] || null, hold: [...new Set(table.map((r) => r.setHold).filter(Boolean))] };
  }

  // ---------- 예산 안에서 고르기 ----------
  // 비용과 상승을 둘 다 아는 것만. 같은 칸 매물은 하나만. 적게 본 상승의 합이 가장 큰 묶음(같으면 싼 쪽).
  function pick(p, budget) {
    const B = Number(budget);
    if (!p || !(B > 0)) return null;
    const groups = new Map();
    for (const t of [...p.own, ...p.buy]) {
      if (!(t.cost > 0) || !(t.lo > 0)) continue;
      const k = t.group === "buy" ? "buy:" + t.slot : t.id + t.kind;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    let best = { lo: 0, cost: 0, items: [] };
    const gs = [...groups.values()];
    (function go(i, items, cost, lo) {
      if (i === gs.length) { if (lo > best.lo + 1e-9 || (Math.abs(lo - best.lo) < 1e-9 && cost < best.cost)) best = { lo, cost, items }; return; }
      for (const t of gs[i]) if (cost + t.cost <= B) go(i + 1, [...items, t], cost + t.cost, lo + t.lo);
      go(i + 1, items, cost, lo);
    })(0, [], 0, 0);
    const mul = (k) => (best.items.reduce((x, t) => x * (1 + t[k] / 100), 1) - 1) * 100;
    const costs = gs.flat().map((t) => t.cost);
    return { items: best.items.sort((a, b) => b.perLo - a.perLo), cost: best.cost, left: B - best.cost, lo: mul("lo"), hi: mul("hi"), cheapest: costs.length ? Math.min(...costs) : null };
  }

  // ---------- 화면 ----------
  function html(p, budgetEok, h) {
    const { esc, img } = h, pct = (x, d) => (x == null ? "모름" : (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d == null ? 1 : d) + "%");
    const range = (t, d) => (t.lo == null ? "모름" : pct(t.lo, d) === pct(t.hi, d) ? pct(t.lo, d) : `${pct(t.lo, d)} ~ ${pct(t.hi, d)}`);
    const cost = (t) => (t.cost != null ? C.meso(t.cost) : t.big ? "모름 (많이 드는 편)" : "모름");
    const nm = (t) => (t.kind === "buy" ? t.label : t.name);
    const item = (t, n) => {
      const warn = t.state === "break" ? `<span class="tag fail">세트 깨짐</span>` : t.state === "check" ? `<span class="tag old">보상 먼저 확인</span>` : "";
      const notes = [t.setText && `<span class="${t.state === "break" ? "up" : ""}">${esc(t.setText)}</span>`, ...t.notes.map(esc), t.costNote && esc(t.costNote), t.p50 && t.state === "ok" ? `30일 중간 가격 ${esc(C.meso(t.p50))}` : ""].filter(Boolean).join(" · ");
      return `<li class="nx"><div class="nx-h"><span class="ico">${img(t.group === "buy" && h.iconOf ? h.iconOf(t.name) : t.icon, "")}</span><b>${n ? `${n}. ` : ""}${esc(nm(t))}</b> <span class="nx-k">${esc(t.title)}</span>${warn}</div>
        <div class="nx-s"><span class="dim">지금</span> ${esc(t.now || "모름")}</div><div class="nx-s"><span class="dim">목표</span> ${esc(t.goal || "모름")}</div>
        <div class="nx-n"><div><span>예상 딜</span><b class="${t.lo > 0 ? "good" : t.hi < 0 ? "up" : ""}">${esc(range(t))}</b></div><div><span>비용</span><b>${esc(cost(t))}</b></div><div><span>1억당</span><b>${t.perLo == null || t.state !== "ok" && t.group === "buy" ? (t.perLo == null ? "모름" : "–") : esc(range({ lo: t.perLo, hi: t.perHi }, 3))}</b></div></div>
        ${notes ? `<p class="nx-m">${notes}</p>` : ""}</li>`;
    };
    const list = (a, num) => `<ul class="nx-l">${a.map((t, i) => item(t, num ? i + 1 : 0)).join("")}</ul>`;
    const pk = pick(p, budgetEok * EOK);
    let o = `<section class="card nx-card" id="next-todo"><h3>다음에 뭐 할까</h3>`;
    if (h.classNote) o += `<p class="note" style="margin-top:0">${esc(h.classNote)}</p>`;
    if (p.top.length) o += `<p class="lead">딜이 많이 오르는 순서</p><ol class="nx-top">${p.top.map((t) => `<li><span>${esc(nm(t))} <span class="dim">${esc(t.title)}</span></span><b>${esc(range(t))}</b><i>${esc(cost(t))}</i></li>`).join("")}</ol>`;
    else o += `<p class="alldone">목표와 비교해 지금 할 일이 없어요</p>`;
    if (p.value) o += `<p class="nx-v">값을 아는 것 중 돈값이 가장 좋은 것은 <b>${esc(nm(p.value))}</b> (${esc(C.meso(p.value.cost))}, 1억당 ${esc(pct(p.value.perLo, 3))})</p>`;
    o += `<div class="calc nx-b"><label>쓸 수 있는 메소(억)<input id="nx-budget" type="number" min="0" step="1" inputmode="decimal" value="${budgetEok > 0 ? esc(budgetEok) : ""}" placeholder="예: 100"></label></div>`;
    if (!pk) o += `<p class="note">넣으면 그 안에서 살 것을 골라 줘요. 이 기기에만 저장돼요</p>`;
    else if (!pk.items.length) o += `<p class="muted">이 메소로 살 수 있는 추천이 없어요.${pk.cheapest ? ` 가장 싼 것은 ${esc(C.meso(pk.cheapest))}이에요` : ""}</p>`;
    else o += `<div class="nx-pick"><ul>${pk.items.map((t) => `<li><span>${esc(nm(t))} <span class="dim">${esc(t.kind === "buy" ? (t.enhCost ? "사서 강화" : "사기") : t.title)}</span></span><b>${esc(range(t))}</b><i>${esc(C.meso(t.cost))}</i></li>`).join("")}</ul>
      <p>모두 <b>${esc(C.meso(pk.cost))}</b> · 남는 돈 ${esc(C.meso(pk.left))} · 딜 약 <b class="good">${esc(range(pk))}</b></p><p class="note">비용을 모르는 것은 빼고 골랐어요. 강화는 운에 따라 더 들 수 있어요</p></div>`;
    o += `<h3>갖고 있는 장비 마무리</h3><p class="note" style="margin-top:0">적게 본 상승이 큰 순서</p>` + (p.own.length ? list(p.own.slice(0, 5), true) + (p.own.length > 5 ? `<details class="fold"><summary>더 보기 ${p.own.length - 5}개</summary><div>${list(p.own.slice(5))}</div></details>` : "") : `<p class="dim">마무리할 것이 없어요</p>`);
    o += `<h3>새로 살 것${h.auctionAt ? ` <span class="when">${esc(h.auctionAt)}</span>` : ""}</h3>`;
    if (h.noAuction) o += `<p class="muted">${esc(h.noAuction)}</p>`;
    else o += p.buy.length ? `<p class="note" style="margin-top:0">1억당 많이 오르는 순서. 다른 서버 매물은 수수료를 넣은 가격</p>` + list(p.buy, true) : `<p class="dim">지금 추천할 매물이 없어요</p>`;
    if (p.check.length) o += list(p.check);
    if (p.unknown.length) o += `<details class="fold"><summary>딜 상승을 모르는 매물 ${p.unknown.length}개</summary><div>${list(p.unknown)}</div></details>`;
    if (p.later.length) o += `<details class="fold" open><summary>지금은 사지 마세요 ${p.later.length}개</summary><div>${p.later.some((t) => t.state === "break") ? `<p class="warn nx-w">하나만 바꾸면 세트 효과가 깨져요. 세트를 한꺼번에 바꿀 수 있을 때까지 미루세요</p>` : ""}<ul class="nx-no">${p.later.map((t) => `<li><b>${esc(t.label)}</b> ${t.state === "break" ? `<span class="tag fail">세트 깨짐</span>` : ""}<span class="dim"> ${esc([t.price ? C.meso(t.price) : "", t.lo != null ? `딜 ${range(t)}` : "", t.setText, ...t.notes].filter(Boolean).join(" · "))}</span></li>`).join("")}</ul></div></details>`;
    o += `<details class="fold"><summary>부위별로 목표와 비교</summary><div><ul class="nx-t">${p.table.map((r) => `<li><div><span class="dim">${esc(r.slot)}</span> <span class="tag${r.state === "됨" || r.state === "지금 걸로 충분" ? " good" : r.todo ? " old" : ""}">${esc(r.state)}</span></div><div>${esc(r.cur)} <span class="dim">→ ${esc(r.goal)}</span></div><div class="nx-m">${esc(r.detail)}${r.off ? `<br>${esc(r.off)}` : ""}</div></li>`).join("")}</ul></div></details>`;
    const s = h.source || {};
    o += `<p class="note">목표는 <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>(${esc(s.date)}, ${esc(s.range)}, ${esc(s.cls)}용)이에요. 강화 비용은 그 영상 기준값이라 지금과 다를 수 있어요. 딜은 하나씩 따로 바꿨을 때의 추정이고, 근거가 없으면 '모름'이라고 적었어요. 아래 '감시 매물로 바꾸면'은 잠재·세트만 본 값이라 숫자가 달라요</p></section>`;
    return o;
  }

  const api = { starStat, offLines, matchGoals, plan, pick, html };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BookNext = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
