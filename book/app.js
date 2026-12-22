// 메이플 참고서 화면. 잠긴 자료(book-data 가지)를 링크 # 뒤의 열쇠로 이 브라우저 안에서만 풀어 보여준다.
(function () {
  "use strict";
  const C = window.BookCalc;
  const OWNER = "kdw31313-dev", REPO = "maple-timer", BR = "book-data", FILE = "book.enc.json";
  const LS = { key: "maplebook.k", party: "maplebook.party", ui: "maplebook.ui", board: "maplebook.board" };
  const H = { hourly: 4.5, daily: 30, auction: 13, notice: 8 };
  const TABS = ["home", "char", "todo", "money", "auction", "log", "news"];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dash = '<span class="dim" title="자료 없음">–</span>';
  const v = (x) => (x == null || x === "" ? dash : esc(x));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, val) { try { localStorage.setItem(k, val); } catch {} },
    clear() { try { Object.keys(localStorage).filter((k) => k.startsWith("maplebook.")).forEach((k) => localStorage.removeItem(k)); } catch {} },
  };
  // 첫 화면은 늘 요약. 고른 캐릭터만 기억한다.
  const state = { data: null, prices: null, sel: null, tab: "home", party: {}, slot: null };
  try { state.party = JSON.parse(store.get(LS.party) || "{}") || {}; } catch { state.party = {}; }
  try { const u = JSON.parse(store.get(LS.ui) || "{}"); if (u.sel) state.sel = u.sel; } catch {}

  function status(msg, cls) { const el = $("#status"); el.textContent = msg || ""; el.className = "status" + (cls ? " " + cls : ""); }

  // ---------- 자료 받기·풀기 ----------
  async function fetchBox() {
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("data");
    const urls = local ? [local] : [
      `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BR}/${FILE}?t=${Math.floor(Date.now() / 60000)}`,
      `https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE}?ref=${BR}`,
    ];
    let last;
    for (const u of urls) {
      try {
        const r = await fetch(u, { cache: "no-store", headers: u.includes("api.github.com") ? { Accept: "application/vnd.github.raw+json" } : {} });
        if (!r.ok) throw new Error("http " + r.status);
        return await r.json();
      } catch (e) { last = e; }
    }
    throw Object.assign(new Error("자료를 받지 못함"), { net: true, cause: last });
  }
  async function decrypt(box, keyText) {
    const raw = C.b64urlToBytes(keyText);
    if (raw.length !== 32) throw Object.assign(new Error("bad key"), { badKey: true });
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const iv = C.b64urlToBytes(box.iv.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    const data = C.b64urlToBytes(box.data.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data))); }
    catch { throw Object.assign(new Error("bad key"), { badKey: true }); }
  }
  async function loadPrices() {
    try { const r = await fetch("prices.json?t=" + Math.floor(Date.now() / 3600e3), { cache: "no-store" }); if (r.ok) return await r.json(); } catch {}
    return null;
  }

  async function start() {
    const hashKey = C.keyFromHash(location.hash);
    const saved = store.get(LS.key);
    const keyText = hashKey || saved;
    if (location.hash) history.replaceState(null, "", location.pathname + location.search); // 주소창에서 열쇠 지우기
    if (!keyText) { $("#intro").hidden = false; status(""); return; }
    $("#btn-forget").hidden = false; $("#btn-reload").hidden = false;
    status("자료를 불러오는 중");
    const [box, prices] = await Promise.all([fetchBox().catch((e) => e), loadPrices()]);
    state.prices = prices;
    if (box instanceof Error) { status("자료를 불러오지 못했어요. 인터넷 연결을 확인하고 '새로 불러오기'를 눌러 주세요.", "err"); return; }
    try {
      state.data = await decrypt(box, keyText);
    } catch (e) {
      if (hashKey) status("링크의 열쇠가 맞지 않아요. 내 PC에서 만든 최신 링크로 다시 열어 주세요. (이 기기에는 저장하지 않았어요)", "err");
      else status("이 기기에 저장된 열쇠가 맞지 않아요. 열쇠가 바뀌었을 수 있어요. '이 기기에서 지우기' 후 새 링크로 열어 주세요.", "err");
      $("#intro").hidden = false;
      return;
    }
    if (hashKey) store.set(LS.key, hashKey);
    status("");
    render();
  }

  // ---------- 공통 조각 ----------
  function when(sec, hours, label) {
    if (!sec) return `<span class="tag">자료 없음</span>`;
    const at = sec.fetchedAt || sec.at;
    const f = C.freshness(at, hours);
    let s = at ? `<span class="when">${label ? esc(label) + " " : ""}${esc(C.kstText(at))} · ${esc(C.agoText(f.ago))}</span>` : "";
    if (sec.ok === false) s += ` <span class="tag fail" title="${esc(sec.error || "")}">${sec.data ? "이번 조회 실패, 직전 자료" : "조회 실패"}</span>`;
    if (f.state === "old") s += ` <span class="tag old">오래된 자료</span>`;
    if (!at && sec.ok !== false) s += `<span class="tag">자료 없음</span>`;
    return s;
  }
  // 넥슨 공식 그림만. 못 불러오면 글자(fb)가 남는다. 주소의 출처 정보는 보내지 않는다(no-referrer).
  const okImg = (u) => typeof u === "string" && /^https:\/\/open\.api\.nexon\.com\/static\/maplestory\//.test(u);
  const img = (u, alt) => (okImg(u) ? `<img src="${esc(u)}" alt="${esc(alt || "")}" referrerpolicy="no-referrer" loading="lazy" decoding="async" data-fb>` : "");
  const chars = () => (state.data && state.data.chars) || [];
  const nameOf = (c) => (c.basic && c.basic.data && c.basic.data.name) || c.listName || "이름 없음";
  const levelOf = (c) => (c.basic && c.basic.data && c.basic.data.level) || c.listLevel;
  const worldOf = (c) => (c.basic && c.basic.data && c.basic.data.world) || c.listWorld;
  const classOf = (c) => (c.basic && c.basic.data && c.basic.data.cls) || c.listClass;
  const selChar = () => chars().find((c) => c.id === state.sel) || chars().find((c) => c.main) || chars()[0];
  const tbl = (head, rows) => `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows || `<tr><td colspan="9" class="dim">자료 없음</td></tr>`}</tbody></table></div>`;
  const cleanTask = (n) => String(n || "").replace(/^\[[^\]]+\]\s*/, "");
  const GRADE_SHORT = { 레어: "레어", 에픽: "에픽", 유니크: "유닉", 레전드리: "레전" };
  const gradeOk = (g) => Object.prototype.hasOwnProperty.call(GRADE_SHORT, g);
  // 장비 이름 → 그림 (옥션 품목 그림도 여기서 찾는다. 옥션 검색은 새로 하지 않음)
  function iconIndex() {
    const m = new Map();
    for (const c of chars()) for (const e of (c.equip && c.equip.data) || []) if (e.icon && e.name && !m.has(e.name)) m.set(e.name, e.icon);
    return m;
  }

  function render() {
    const d = state.data;
    $("#app").hidden = false; $("#intro").hidden = true;
    const sel = $("#char-select");
    const cur = selChar();
    state.sel = cur && cur.id;
    sel.innerHTML = chars().map((c) => `<option value="${esc(c.id)}"${c.id === state.sel ? " selected" : ""}>${esc(nameOf(c))} · 레벨 ${esc(levelOf(c))} · ${esc(worldOf(c))}${c.main ? " (기본)" : ""}</option>`).join("");
    const g = C.freshness(d.generatedAt, H.hourly);
    $("#stamp").innerHTML = `${esc(C.kstText(d.generatedAt) || "–")} 자료 · ${esc(C.agoText(g.ago))}${g.state === "old" ? ' <span class="tag old">오래된 자료</span>' : ""}`;
    if (g.state === "old") status("자료가 오래됐어요. 내 PC가 꺼져 있거나 갱신이 멈췄을 수 있어요.", "warn");
    if (!TABS.includes(state.tab)) state.tab = "home";
    for (const b of document.querySelectorAll(".tabs button")) { const on = b.dataset.tab === state.tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
    for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "tab-" + state.tab;
    const fn = { home: renderHome, char: renderChar, todo: renderTodo, money: renderMoney, auction: renderAuction, log: renderLog, news: renderNews }[state.tab];
    $("#tab-" + state.tab).innerHTML = fn ? fn() : "";
    if (state.tab === "money") updateSplit();
    store.set(LS.ui, JSON.stringify({ tab: state.tab, sel: state.sel }));
  }

  // ---------- 조각: 캐릭터 머리 ----------
  function heroHtml(c) {
    const b = c.basic && c.basic.data;
    const exp = b && b.expRate != null ? b.expRate : null;
    const st = new Map((c.stat && c.stat.data) || []);
    const pw = C.power(st.get("전투력"));
    return `<div class="hero"><div class="portrait">${b && b.image ? img(b.image, nameOf(c)) : ""}<span class="fb"${b && b.image ? " hidden" : ""}>${esc(nameOf(c))}</span></div>
      <div><div class="name">${esc(nameOf(c))}</div>
      <div class="lv"><b>레벨 ${v(levelOf(c))}</b> · ${exp == null ? dash : esc(exp.toFixed(2)) + "%"}</div>
      <div class="exp"><i style="width:${exp == null ? 0 : Math.min(100, exp)}%"></i></div>
      <div class="meta">${v(classOf(c))} · ${v(worldOf(c))}</div>
      ${pw ? `<div class="pw">전투력 <b>${esc(pw)}</b></div>` : ""}</div></div>`;
  }

  // ---------- 조각: 남은 숙제 ----------
  function leftChips(items, kind) {
    return items.map((t) => `<span class="chip ${t.state === "left" ? "left" : t.state === "done" ? "done" : ""}">${esc(kind === "boss" ? t.name : cleanTask(t.name))}${kind === "boss" ? ` <small>${esc(t.diffName)}</small>` : t.type === "contents" && t.max ? ` <small>${esc(t.now)}/${esc(t.max)}</small>` : ""}</span>`).join("");
  }
  function leftBlock(c) {
    const hw = C.homework(c.sched && c.sched.data);
    if (!hw) return `<p class="dim">숙제 자료 없음</p>`;
    const groups = [
      ["일일", hw.daily.items, "task"],
      ["주간", hw.weekly.items, "task"],
      ["주간 보스", hw.boss.weekly.map((b) => ({ ...b, state: b.done ? "done" : "left" })), "boss"],
    ];
    if (hw.boss.monthly.length) groups.push(["월간 보스", hw.boss.monthly.map((b) => ({ ...b, state: b.done ? "done" : "left" })), "boss"]);
    let h = "", doneAll = [];
    for (const [label, items, kind] of groups) {
      if (!items.length) { h += `<div class="left-group"><h4>${label}<span>스케줄러 미등록</span></h4></div>`; continue; }
      const left = items.filter((t) => t.state !== "done"), done = items.filter((t) => t.state === "done");
      doneAll = doneAll.concat(done.map((t) => ({ ...t, label, kind })));
      if (label === "주간 보스") {
        const wb = C.weeklyBoss(hw);
        const sub = wb.left ? `남음 ${wb.left}${wb.limit != null ? ` · 처치 ${esc(wb.clear)}/${esc(wb.limit)}` : ""}` : esc(C.bossText(wb));
        h += `<div class="left-group"><h4>${label}<span>${sub}</span></h4>
          ${wb.left ? `<div class="chips">${leftChips(left, kind)}</div>` : `<div class="alldone">다 했어요</div>`}</div>`;
        continue;
      }
      h += `<div class="left-group"><h4>${label}<span>남음 ${left.length} / ${items.length}</span></h4>
        ${left.length ? `<div class="chips">${leftChips(left, kind)}</div>` : `<div class="alldone">다 했어요</div>`}</div>`;
    }
    if (doneAll.length) h += `<details class="fold"><summary>끝낸 것 ${doneAll.length}개</summary><div class="chips">${doneAll.map((t) => `<span class="chip done">${esc(t.kind === "boss" ? t.name + " " + t.diffName : cleanTask(t.name))}</span>`).join("")}</div></details>`;
    return h;
  }

  // ---------- 6명 한눈에 ----------
  const boardList = () => chars().map((c) => ({ id: c.id, level: levelOf(c), sched: c.sched && c.sched.data }));
  function boardIds() { let saved = null; try { saved = JSON.parse(store.get(LS.board) || "null"); } catch {} return C.boardPick(saved, boardList(), 6); }
  function boardCard(c) {
    const b = c.basic && c.basic.data;
    const k = C.boardCounts(c.sched && c.sched.data);
    const cell = (label, x, sub) => `<div>${label}${!x ? `<b class="na">미등록</b>` : x.left ? `<b>${x.left}</b>` : `<b class="ok">끝</b>`}${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
    const body = k.missing ? `<div class="unreg">자료 없음</div>` : !k.registered ? `<div class="unreg">등록 안 됨</div>`
      : `<div class="ct">${cell("일일", k.daily)}${cell("주간", k.weekly)}${cell("보스", k.boss, k.boss && !k.boss.left && k.boss.limit != null ? `${k.boss.clear}/${k.boss.limit}` : "")}</div>${k.monthly && k.monthly.left ? `<div class="mon">월간 보스 ${k.monthly.left}개 남음</div>` : ""}`;
    return `<button class="bc${state.boardOpen === c.id ? " open" : ""}" data-board="${esc(c.id)}" aria-expanded="${state.boardOpen === c.id}">
      <span class="pt">${b && b.image ? img(b.image, "") : ""}<span class="fb"${b && b.image ? " hidden" : ""}>${esc(nameOf(c))}</span></span>
      <span class="nm">${esc(nameOf(c))}<small>레벨 ${v(levelOf(c))}</small></span>${body}</button>`;
  }
  function boardDetail() {
    const c = chars().find((x) => x.id === state.boardOpen);
    if (!c) return "";
    const k = C.boardCounts(c.sched && c.sched.data);
    const note = "";
    return `<div class="bdet"><div class="sec-h"><h3>${esc(nameOf(c))}</h3><button class="more" data-pick="${esc(c.id)}">이 캐릭터 보기</button></div>${note}${leftBlock(c)}</div>`;
  }
  function boardPicker() {
    const ids = boardIds();
    return `<div class="pickr">${chars().map((c) => { const i = ids.indexOf(c.id); return `<label><input type="checkbox" data-bpick="${esc(c.id)}"${i >= 0 ? " checked" : ""}${i < 0 && ids.length >= 6 ? " disabled" : ""}>${esc(nameOf(c))} <span class="dim">레벨 ${esc(levelOf(c))}</span><span class="ord">${i >= 0 ? i + 1 : ""}</span></label>`; }).join("")}</div>
      <div class="pick-act"><button class="more" data-bact="reset">기본 순서로</button><button class="more" data-bact="done">다 골랐어요</button></div>
      <p class="note">최대 6명, 누른 순서대로 놓여요. 이 기기에만 저장돼요</p>`;
  }
  function boardHtml() {
    const ids = boardIds();
    const list = ids.map((id) => chars().find((c) => c.id === id)).filter(Boolean);
    const at = list.map((c) => c.sched && c.sched.fetchedAt).filter(Boolean).sort()[0];
    const old = list.some((c) => C.freshness(c.sched && c.sched.fetchedAt, H.hourly).state === "old" || (c.sched && c.sched.ok === false));
    return `<section class="card a-board" id="board"><div class="sec-h"><h3>숙제 한눈에 <span class="when">${list.length}명${at ? " · " + esc(C.kstText(at)) : ""}</span>${old ? ' <span class="tag old">일부 오래됨</span>' : ""}</h3><button class="more" data-bact="${state.boardEdit ? "done" : "edit"}">${state.boardEdit ? "닫기" : "고르기"}</button></div>
      ${state.boardEdit ? boardPicker() : `<div class="board">${list.map(boardCard).join("")}</div>${boardDetail()}`}</section>`;
  }

  // ---------- 0. 요약 ----------
  function renderHome() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const icons = iconIndex();
    // 보스 수익
    const r = C.bossIncome(chars().map((x) => ({ id: x.id, world: worldOf(x), sched: x.sched })), state.prices, state.party);
    const money = `<section class="card a-money"><div class="sec-h"><h3>이번 주 보스 수익</h3><button class="more" data-go="money">자세히</button></div>
      <div class="big acc">${v(C.meso(r.total))}</div>
      <div class="figs"><div class="fig"><span>월간 보스</span><b>${r.monthly ? v(C.meso(r.monthly)) : dash}</b></div>
      <div class="fig"><span>주간 결정</span><b>${r.groups.normal + r.groups.challengers}개</b></div>
      ${r.unknown ? `<div class="fig"><span>가격 미확인</span><b>${r.unknown}건</b></div>` : ""}</div>
      ${state.prices ? "" : `<p class="note warn">결정 가격 파일을 불러오지 못했어요</p>`}</section>`;
    // 옥션: 추천가 이하
    const a = state.data.auction;
    let auc;
    if (!a || a.error || !a.rows) auc = `<p class="dim">옥션 감시 자료를 읽지 못했어요</p>`;
    else {
      const hits = a.rows.filter((x) => x.best != null && x.rec != null && !x.listingOnly && x.best <= x.rec);
      auc = hits.length ? `<div class="rows">${hits.map((x) => aucRow(x, icons, a)).join("")}</div>`
        : `<p class="muted">지금은 추천가 이하 매물이 없어요 <span class="dim">· ${a.rows.length}개 감시 중</span></p>`;
      if (C.freshness(a.newest, H.auction).state === "old") auc += `<p class="note"><span class="tag old">오래된 자료</span></p>`;
    }
    const aucCard = `<section class="card a-auction"><div class="sec-h"><h3>추천가 이하 매물</h3><button class="more" data-go="auction">옥션 전체</button></div>${auc}</section>`;
    // 판매 대금
    const s = a && a.sales;
    let unpaid;
    if (!s) unpaid = `<p class="dim">자료 없음</p>`;
    else if (!s.unpaid.length) unpaid = `<p class="muted">받을 대금이 없어요 <span class="dim">· 판매 중 ${s.listing.length}건</span></p>`;
    else {
      const sum = s.unpaid.reduce((t, x) => t + (x.price || 0), 0);
      unpaid = `<div class="big">${v(C.meso(sum))}</div><div class="note">${s.unpaid.length}건 · 판매 가격 합계 · 판매 중 ${s.listing.length}건</div>
        <details class="fold"><summary>목록 보기</summary><div class="rows">${s.unpaid.map((x) => `<div class="row"><span class="ico none"></span><div class="main"><div class="t">${esc(x.name)}</div><div class="s">${v(x.count)}개 · ${v(C.kstText(x.doneAt))}</div></div><div class="r"><b>${v(C.meso(x.price))}</b></div></div>`).join("")}</div></details>`;
    }
    const unpaidCard = `<section class="card a-unpaid"><div class="sec-h"><h3>안 받은 판매 대금</h3>${s && s.at ? `<span class="when">${esc(C.kstText(s.at))}</span>` : ""}</div>${unpaid}</section>`;
    const k = C.boardCounts(c.sched && c.sched.data);
    const mine = k.missing ? "숙제 자료 없음" : !k.registered ? "스케줄러 등록 안 됨"
      : [k.daily && `일일 ${k.daily.left ? k.daily.left + "개 남음" : "끝"}`, k.weekly && `주간 ${k.weekly.left ? k.weekly.left + "개 남음" : "끝"}`, k.boss && `주간 보스 ${C.bossText(k.boss)}`, k.monthly && k.monthly.left && `월간 보스 ${k.monthly.left}개 남음`].filter(Boolean).join(" · ");
    const head = `<section class="card a-hero">${heroHtml(c)}<p class="note">${esc(mine)} <button class="more" data-go="todo">숙제 자세히</button></p></section>`;
    return `<div class="home">${head}${boardHtml()}${money}${aucCard}${unpaidCard}</div>`;
  }

  // ---------- 1. 내 캐릭터 ----------
  const SLOT_POS = { 반지1: [1, 1], 모자: [3, 1], 엠블렘: [5, 1], 반지2: [1, 2], 펜던트: [2, 2], 얼굴장식: [3, 2], 뱃지: [5, 2],
    반지3: [1, 3], 펜던트2: [2, 3], 눈장식: [3, 3], 귀고리: [4, 3], 훈장: [5, 3], 반지4: [1, 4], 무기: [2, 4], 상의: [3, 4], 어깨장식: [4, 4], 보조무기: [5, 4],
    "포켓 아이템": [1, 5], 벨트: [2, 5], 하의: [3, 5], 장갑: [4, 5], 망토: [5, 5], 신발: [3, 6], "기계 심장": [5, 6] };
  function equipGrid(eq) {
    const cells = Array.from({ length: 30 }, () => null);
    const rest = [];
    eq.forEach((e, i) => { const p = SLOT_POS[e.slot]; if (p && !cells[(p[1] - 1) * 5 + p[0] - 1]) cells[(p[1] - 1) * 5 + p[0] - 1] = i; else rest.push(i); });
    for (const i of rest) { const k = cells.indexOf(null); if (k >= 0) cells[k] = i; else cells.push(i); }
    return `<div class="eqgrid" role="list">${cells.map((i) => {
      if (i == null) return `<div class="slot empty" aria-hidden="true"></div>`;
      const e = eq[i];
      const g = gradeOk(e.pot) ? e.pot : null;
      return `<button class="slot${g ? " g-bd-" + g : ""}${state.slot === i ? " sel" : ""}" data-slot="${i}" role="listitem" title="${esc(e.slot)} · ${esc(e.name)}" aria-label="${esc(e.slot)} ${esc(e.name)}${e.star ? " " + esc(e.star) + "성" : ""}${g ? " 잠재 " + esc(g) : ""}">
        ${img(e.icon, "")}<span class="fb"${e.icon ? " hidden" : ""}>${esc(e.slot)}</span>
        ${e.star ? `<span class="st">${esc(e.star)}</span>` : ""}${g ? `<span class="gr g-bg-${g}">${GRADE_SHORT[g]}</span>` : ""}</button>`;
    }).join("")}</div>`;
  }
  function equipDetail(e) {
    if (!e) return `<div class="eqd"><p class="muted">장비 칸을 누르면 스타포스·잠재능력·에디셔널·추가옵션이 나와요</p></div>`;
    const glines = (g, ls) => (g ? `<div><span class="gtag g-${esc(g)}">${esc(g)}</span></div>${ls.map((x) => `<div>${esc(C.korStat(x))}</div>`).join("")}` : `<span class="dim">없음</span>`);
    const pairs = (arr) => (arr && arr.length ? arr.map(([k, val]) => `<div>${esc(C.korStat(k))} ${esc(val)}</div>`).join("") : `<span class="dim">${arr ? "없음" : "자료 없음"}</span>`);
    const sub = [e.slot, e.star ? `<span class="stars">${esc(e.star)}성</span>${e.sfScroll ? " (주문서)" : ""}` : null, e.scroll ? `주문서 ${esc(e.scroll)}회` : null, e.exc ? `익셉셔널 ${esc(e.exc)}회` : null].filter(Boolean);
    let h = `<div class="eqd"><div class="hd"><div class="ico">${img(e.icon, "")}</div><div><div class="nm">${esc(e.name)}</div><div class="sb">${sub.map((x, i) => (i === 0 ? esc(x) : x)).join(" · ")}</div></div></div>`;
    h += `<div class="opt"><span>잠재능력</span><div>${glines(e.pot, e.potLines)}</div></div>`;
    h += `<div class="opt"><span>에디셔널</span><div>${glines(e.add, e.addLines)}</div></div>`;
    if ("addOpt" in e) h += `<div class="opt"><span>추가옵션</span><div>${pairs(e.addOpt)}</div></div>`;
    if (e.soul) h += `<div class="opt"><span>소울</span><div><div>${esc(e.soul)}</div>${e.soulOpt ? `<div>${esc(C.korStat(e.soulOpt))}</div>` : ""}</div></div>`;
    if (e.cut != null) h += `<div class="opt"><span>가위</span><div>${esc(e.cut)}회 남음</div></div>`;
    if (e.totalOpt && e.totalOpt.length) h += `<details class="fold"><summary>옵션 합계</summary><div>${pairs(e.totalOpt)}</div></details>`;
    return h + `</div>`;
  }
  function renderChar() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    let h = `<section class="card">${heroHtml(c)}<p class="note">${when(c.basic, c.main ? H.hourly : H.daily)}</p></section>`;
    const eq = c.equip && c.equip.data;
    h += `<h3>장비 ${when(c.equip, H.daily)}</h3>`;
    if (!eq) h += `<p class="dim">자료 없음</p>`;
    else {
      if (state.slot != null && !eq[state.slot]) state.slot = null;
      h += `<div class="equip-wrap">${equipGrid(eq)}<div id="eq-detail">${equipDetail(eq[state.slot])}</div></div>`;
    }
    const st = c.stat && c.stat.data;
    const map = new Map(st || []);
    h += `<h3>능력치 ${when(c.stat, H.daily)}</h3>`;
    if (!st) h += `<p class="dim">자료 없음</p>`;
    else {
      h += `<div class="figs" style="margin:0 0 12px"><div class="fig"><span>전투력</span><b>${v(C.power(map.get("전투력")))}</b></div><div class="fig"><span>최대 스탯공격력</span><b>${v(C.power(map.get("최대 스탯공격력")))}</b></div></div>`;
      h += `<div class="kv">${st.filter(([k]) => k !== "전투력" && k !== "최대 스탯공격력").map(([k, val]) => `<div><span>${esc(C.korStat(k).replace(" (%)", ""))}</span><b>${v(val == null ? null : Number(val).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + (/데미지|무시|확률|드롭|획득|감소/.test(k) ? "%" : ""))}</b></div>`).join("")}</div>`;
    }
    const u = c.union && c.union.data;
    h += `<h3>유니온 ${when(c.union, H.daily)}</h3>`;
    h += !u ? `<p class="dim">자료 없음</p>` : u.empty ? `<p class="dim">자료 없음 (넥슨이 이 월드 유니온 값을 주지 않았어요)</p>`
      : `<div class="kv"><div><span>유니온 레벨</span><b>${v(u.level && u.level.toLocaleString("ko-KR"))}</b></div><div><span>등급</span><b>${v(u.grade)}</b></div><div><span>아티팩트 레벨</span><b>${v(u.artifactLevel)}</b></div></div>`;
    return h;
  }

  // ---------- 2. 숙제·보스 ----------
  function renderTodo() {
    const c = selChar();
    let h = "";
    if (c) h += `<section class="card"><div class="sec-h"><h3>${esc(nameOf(c))}</h3>${when(c.sched, H.hourly)}</div>${leftBlock(c)}</section>`;
    h += `<h3>캐릭터별</h3>`;
    h += tbl(`<th>캐릭터</th><th class="n">일일</th><th class="n">주간</th><th class="n">보스</th><th class="hide-s">기준</th>`,
      chars().map((x) => {
        const hw = C.homework(x.sched && x.sched.data);
        const cell = (s) => (!s ? dash : s.items.length ? (s.done === s.items.length ? `<span class="good">끝</span>` : `${s.items.length - s.done}<span class="dim"> 남음</span>`) : '<span class="dim">미등록</span>');
        const wb = C.weeklyBoss(hw), mb = C.monthlyBoss(hw);
        const boss = !hw ? dash : !wb ? '<span class="dim">미등록</span>' : wb.left ? `${wb.left}<span class="dim"> 남음</span>` : `<span class="good">${esc(C.bossText(wb))}</span>`;
        const mon = mb && mb.left ? `<div class="lines">월간 ${mb.left} 남음</div>` : "";
        return `<tr data-sel="${esc(x.id)}" class="${x.id === (c && c.id) ? "sel" : ""}"><td>${esc(nameOf(x))}<div class="lines">레벨 ${esc(levelOf(x))} · ${esc(worldOf(x))}</div></td><td class="n">${cell(hw && hw.daily)}</td><td class="n">${cell(hw && hw.weekly)}</td><td class="n">${boss}${mon}</td><td class="hide-s">${when(x.sched, H.hourly)}</td></tr>`;
      }).join(""));
    h += `<p class="note">게임 스케줄러에 등록한 것만 세요. 일일은 매일 0시, 주간은 목요일 0시에 새로 시작해요. 줄을 누르면 그 캐릭터를 봐요</p>`;
    return h;
  }

  // ---------- 3. 보스 수익 ----------
  function renderMoney() {
    const P = state.prices;
    const list = chars().map((c) => ({ id: c.id, world: worldOf(c), sched: c.sched }));
    const r = C.bossIncome(list, P, state.party);
    let h = `<section class="card"><h3>이번 주 보스 수익</h3><div class="big acc">${v(C.meso(r.total))}</div>
      <div class="figs"><div class="fig"><span>월간 보스</span><b>${r.monthly ? v(C.meso(r.monthly)) : dash}</b></div><div class="fig"><span>주간 결정</span><b>${r.groups.normal + r.groups.challengers}개</b></div><div class="fig"><span>가격 미확인</span><b>${r.unknown}건</b></div></div>`;
    if (!P) h += `<p class="note warn">결정 가격 파일을 불러오지 못해 모두 가격 미확인으로 보여요</p>`;
    if (r.unknown) h += `<p class="note">가격 미확인 보스는 합계에서 뺐어요(추정하지 않음)</p>`;
    if (r.limit) {
      const warn = (r.over.normal || r.over.challengers) ? ' <b class="up">판매 제한을 넘었어요</b>' : "";
      h += `<p class="note">판매 제한 1주 ${r.limit}개(챌린저스·스페셜 월드 따로) · 일반 ${r.groups.normal}개, 챌린저스 ${r.groups.challengers}개${warn}</p>`;
    }
    h += `</section><h3>캐릭터별 <span class="when">눌러서 펼치기 · 파티 인원은 이 기기에만 저장</span></h3><div class="rows">`;
    let any = false;
    for (const pc of r.perChar) {
      const c = chars().find((x) => x.id === pc.id);
      if (pc.missing) { h += `<div class="row"><span class="ico none"></span><div class="main"><div class="t">${esc(nameOf(c))}</div><div class="s">자료 없음</div></div><div class="r"></div></div>`; continue; }
      if (!pc.rows.length) continue;
      any = true;
      const open = state.openMoney && state.openMoney[pc.id];
      h += `<details class="fold money-char" data-mc="${esc(pc.id)}"${open ? " open" : ""}><summary><b>${esc(nameOf(c))}</b> <span class="dim">· ${pc.rows.length}마리 · </span><b>${esc(C.meso(pc.total) || "–")}</b></summary><div>` +
        tbl(`<th>보스</th><th class="n">결정</th><th class="n">인원</th><th class="n">내 몫</th>`,
          pc.rows.map((b) => `<tr><td>${esc(b.name)} <span class="dim">${esc(b.diffName)}${b.cycle === "bossMonthly" ? " · 월간" : ""}</span></td><td class="n">${b.price == null ? `<span class="tag">${esc(b.why)}</span>` : esc(C.meso(b.price))}</td><td class="n"><input class="party" type="number" min="1" max="6" inputmode="numeric" data-party="${esc(b.key)}" value="${b.party}" aria-label="파티 인원"></td><td class="n">${b.share == null ? dash : esc(C.meso(b.share))}</td></tr>`).join("")) + `</div></details>`;
    }
    h += `</div>`;
    if (!any) h += `<p class="dim">이번 주에 처치한 주간·월간 보스가 아직 없어요(또는 자료 없음)</p>`;
    h += `<section class="card" style="margin-top:16px"><h3>분배금 계산기</h3>
      <div class="calc"><label>판매 후 받은 돈(메소)<input type="text" inputmode="numeric" id="sp-net" placeholder="600000000" value="${esc(state.spNet || "")}"></label>
      <label>인원<input type="number" id="sp-n" min="2" max="6" value="${esc(store.get("maplebook.sp.n") || 6)}"></label>
      <label>수수료<select id="sp-fee"><option value="0.05">5%</option><option value="0.03"${state.spFee === "0.03" ? " selected" : ""}>3%</option></select></label></div>
      <div id="sp-out" class="figs"></div>
      <p class="note">올릴 금액 = 받은 돈 ÷ (인원 − 수수료율)</p></section>`;
    if (P) {
      const s = Object.values(P.sources || {}).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)} (${esc(x.posted)})</a>`).join(" · ");
      h += `<p class="note">결정 가격 출처: 넥슨 공식 업데이트 안내 ${s} · 확인한 날 ${esc(P.checkedAt)}${P.saleLimit ? ` · 판매 제한 출처 <a href="${esc(P.saleLimit.src.url)}" target="_blank" rel="noopener noreferrer">${esc(P.saleLimit.src.title)} (${esc(P.saleLimit.src.posted)})</a>` : ""}</p>`;
    }
    return h;
  }
  function updateSplit() {
    state.spNet = String(($("#sp-net") || {}).value || "");
    const net = Number(state.spNet.replace(/[^\d]/g, ""));
    state.spFee = String(($("#sp-fee") || {}).value || "0.05");
    const n = Number(($("#sp-n") || {}).value), f = Number(state.spFee);
    const out = $("#sp-out"); if (!out) return;
    const r = C.splitUpload(net, n, f);
    out.innerHTML = !r ? `<div class="fig"><span>결과</span><b class="dim">금액과 인원(2~6)을 넣어 주세요</b></div>`
      : `<div class="fig"><span>올릴 금액(1명당)</span><b>${esc(r.upload.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.upload))}</span></div><div class="fig"><span>파티원 1명이 받는 돈</span><b>${esc(r.each.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.each))}</span></div><div class="fig"><span>내게 남는 돈</span><b>${esc(r.leaderKeeps.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.leaderKeeps))}</span></div>`;
  }

  // ---------- 4. 옥션 시세 ----------
  function aucRow(r, icons, a) {
    const fee = Math.round((a.fee || 0) * 100);
    const hit = r.best != null && r.rec != null && !r.listingOnly && r.best <= r.rec;
    const old = C.freshness(r.at, H.auction).state === "old";
    const where = r.same != null && r.best === r.same ? "같은 서버" : r.other != null ? `다른 서버 +${fee}%` : "";
    const icon = icons.get(r.name);
    const price = r.ok === false ? '<span class="tag fail">조회 실패</span>' : r.best == null ? (r.count === 0 ? '<span class="dim">매물 없음</span>' : dash) : `<b>${esc(C.meso(r.best))}</b>`;
    return `<div class="row${hit ? " hit" : ""}"><span class="ico">${img(icon, "")}</span>
      <div class="main"><div class="t">${esc(r.label)}</div><div class="s w">${esc(r.name)} · ${esc(C.korStat(r.spec || ""))}</div><div class="s">${esc(where)}${where && r.at ? " · " : ""}${v(C.kstText(r.at))}${old ? ' <span class="tag old">오래됨</span>' : ""}</div></div>
      <div class="r">${price}<div>추천 ${v(C.meso(r.rec))}</div>${hit ? '<div class="good">추천가 이하</div>' : ""}</div></div>`;
  }
  function renderAuction() {
    const a = state.data.auction;
    if (!a || a.error || !a.rows) return `<p class="dim">옥션 감시 자료를 읽지 못했어요</p>`;
    const icons = iconIndex();
    const fee = Math.round((a.fee || 0) * 100);
    const hits = a.rows.filter((r) => r.best != null && r.rec != null && !r.listingOnly && r.best <= r.rec);
    const rest = a.rows.filter((r) => !hits.includes(r));
    let h = `<h2>옥션 시세 <span class="when">${a.rows.length}개 감시 · ${esc(C.kstText(a.oldest) || "–")}~${esc(C.kstText(a.newest) || "–")}</span>${C.freshness(a.newest, H.auction).state === "old" ? ' <span class="tag old">오래된 자료</span>' : ""}</h2>`;
    if (hits.length) h += `<section class="card"><h3>추천가 이하 ${hits.length}개</h3><div class="rows">${hits.map((r) => aucRow(r, icons, a)).join("")}</div></section>`;
    h += `<section class="card" style="margin-top:12px"><div class="rows">${rest.map((r) => aucRow(r, icons, a)).join("")}</div></section>`;
    h += `<p class="note">가격은 실제 부담 기준(다른 서버 매물은 ${fee}% 더함). 내 PC 옥션 감시 결과를 옮긴 것이라 여기서 새로 검색하지 않아요</p>`;
    h += `<details class="fold"><summary>30일 중앙값·매물 수 표</summary><div>` + tbl(`<th>항목</th><th class="n">30일 중앙</th><th class="n">매물</th>`,
      a.rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="n">${v(C.meso(r.p50))}${r.soldAsOf ? `<div class="lines">${esc(r.soldAsOf.slice(5).replace("-", "/"))} 기준</div>` : ""}</td><td class="n">${v(r.count)}</td></tr>`).join("")) + `</div></details>`;
    const s = a.sales;
    h += `<h3>내 판매 현황 ${s && s.at ? `<span class="when">${esc(C.kstText(s.at))}</span>${C.freshness(s.at, H.auction).state === "old" ? ' <span class="tag old">오래된 자료</span>' : ""}` : ""}</h3>`;
    if (!s) return h + `<p class="dim">자료 없음</p>`;
    const sum = s.unpaid.reduce((t, x) => t + (x.price || 0), 0);
    h += `<section class="card"><div class="figs" style="margin:0"><div class="fig"><span>안 받은 대금</span><b>${s.unpaid.length ? esc(C.meso(sum)) : "없음"}</b></div><div class="fig"><span>판매 중</span><b>${s.listing.length}건</b></div></div>`;
    if (s.unpaid.length) h += `<div class="rows" style="margin-top:8px">${s.unpaid.map((x) => `<div class="row"><span class="ico none"></span><div class="main"><div class="t">${esc(x.name)}</div><div class="s">${v(x.count)}개 · 팔린 때 ${v(C.kstText(x.doneAt))}</div></div><div class="r"><b>${v(C.meso(x.price))}</b></div></div>`).join("")}</div>`;
    if (s.listing.length) h += `<h3>판매 중</h3><div class="rows">${s.listing.map((x) => `<div class="row"><span class="ico">${img(icons.get(x.name), "")}</span><div class="main"><div class="t">${esc(x.name)}${x.star ? ` <span class="stars">${esc(x.star)}성</span>` : ""}</div><div class="s">${v(x.count)}개 · 끝나는 때 ${v(C.kstText(x.endAt))}</div></div><div class="r"><b>${v(C.meso(x.price))}</b></div></div>`).join("")}</div>`;
    return h + `</section>`;
  }

  // ---------- 5. 큐브·스타포스 ----------
  function renderLog() {
    const hs = state.data.history || {};
    const opt = (arr) => arr.map((o) => `<div class="lines">${esc(C.korStat(o))}</div>`).join("");
    const cube = (hs.cube && hs.cube.data) || null;
    let h = `<h3 style="margin-top:0">큐브 사용 ${when(hs.cube, H.hourly)}</h3>`;
    h += cube == null ? `<p class="dim">자료 없음</p>` : cube.length ? tbl(`<th>아이템</th><th>결과</th>`,
      cube.slice(0, 60).map((x) => `<tr><td>${esc(x.item)}<div class="lines">${esc(C.kstText(x.at) || "")} · ${esc(x.type)}</div></td><td><span class="nw">${esc(x.result)}${x.grade ? ` <span class="g-${esc(x.grade)}">${esc(x.grade)}</span>` : ""}</span>${opt(x.after.length ? x.after : x.afterAdd)}</td></tr>`).join("")) : `<p class="dim">최근 14일 기록 없음</p>`;
    const pot = (hs.potential && hs.potential.data) || null;
    h += `<h3>잠재능력 재설정(메소) ${when(hs.potential, H.hourly)}</h3>`;
    h += pot == null ? `<p class="dim">자료 없음</p>` : pot.length ? tbl(`<th>아이템</th><th>결과</th>`,
      pot.slice(0, 40).map((x) => `<tr><td>${esc(x.item)}<div class="lines">${esc(C.kstText(x.at) || "")}</div></td><td><span class="nw">${esc(x.result)}${x.grade ? ` <span class="g-${esc(x.grade)}">${esc(x.grade)}</span>` : ""}</span>${opt(x.after.length ? x.after : x.afterAdd)}</td></tr>`).join("")) : `<p class="dim">최근 14일 기록 없음</p>`;
    const sf = (hs.starforce && hs.starforce.data) || null;
    h += `<h3>스타포스 강화 ${when(hs.starforce, H.hourly)}</h3>`;
    h += sf == null ? `<p class="dim">자료 없음</p>` : sf.length ? tbl(`<th>아이템</th><th>결과</th><th class="n">별</th>`,
      sf.slice(0, 60).map((x) => `<tr><td>${esc(x.item)}<div class="lines">${v(C.kstText(x.at))}</div></td><td class="nw ${x.result === "성공" ? "good" : x.result === "파괴" ? "up" : ""}">${esc(x.result)}</td><td class="n">${v(x.before)} → ${v(x.after)}</td></tr>`).join("")) : `<p class="dim">최근 14일 기록 없음</p>`;
    h += `<p class="note">넥슨 기록은 조금 늦게 들어올 수 있어요. 최근 14일만 보관해요</p>`;
    return h;
  }

  // ---------- 6. 공지·이벤트 ----------
  function renderNews() {
    const n = state.data.notices; const d = n && n.data;
    let h = `<h3 style="margin-top:0">진행 중인 이벤트 ${when(n, H.notice)}</h3>`;
    const now = Date.now();
    const li = (x, right) => `<li>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>` : esc(x.title)}<span>${right}</span></li>`;
    h += !d || !d.events ? `<p class="dim">자료 없음</p>` : `<ul class="news">${d.events.map((x) => {
      const end = Date.parse(x.end); const left = isFinite(end) ? Math.ceil((end - now) / 864e5) : null;
      return li(x, `${left != null ? (left < 0 ? "끝남" : left <= 3 ? `<span class="up">${left}일 남음</span>` : `${left}일 남음`) : ""}<br>${esc(C.kstText(x.end) || "").slice(0, 5)}까지`);
    }).join("")}</ul>`;
    h += `<h3>공지사항</h3>`;
    h += !d || !d.notices ? `<p class="dim">자료 없음</p>` : `<ul class="news">${d.notices.map((x) => li(x, esc((C.kstText(x.date) || "").slice(0, 5)))).join("")}</ul>`;
    return h;
  }

  // ---------- 이벤트 ----------
  // 그림을 못 불러오면 그림만 숨기고 이름 글자를 보인다.
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (t && t.tagName === "IMG" && t.hasAttribute("data-fb")) { t.hidden = true; const fb = t.parentElement && t.parentElement.querySelector(".fb"); if (fb) fb.hidden = false; }
  }, true);
  document.addEventListener("click", (e) => {
    const t = e.target.closest(".tabs button");
    if (t && state.data) { state.tab = t.dataset.tab; render(); window.scrollTo({ top: 0 }); return; }
    const bc = e.target.closest("button[data-board]");
    if (bc && state.data) { state.boardOpen = state.boardOpen === bc.dataset.board ? null : bc.dataset.board; render(); return; }
    const ba = e.target.closest("[data-bact]");
    if (ba && state.data) {
      if (ba.dataset.bact === "edit") state.boardEdit = true;
      else if (ba.dataset.bact === "done") state.boardEdit = false;
      else if (ba.dataset.bact === "reset") { store.set(LS.board, JSON.stringify(C.boardDefault(boardList(), 6))); }
      render(); return;
    }
    const go = e.target.closest("[data-go]");
    if (go && state.data) { state.tab = go.dataset.go; render(); window.scrollTo({ top: 0 }); return; }
    const pick = e.target.closest("[data-pick]");
    if (pick && state.data) { state.sel = pick.dataset.pick; state.slot = null; render(); window.scrollTo({ top: 0 }); return; }
    const slot = e.target.closest("button[data-slot]");
    if (slot && state.data) {
      const c = selChar(); const eq = c && c.equip && c.equip.data; const i = Number(slot.dataset.slot);
      state.slot = state.slot === i ? null : i;
      for (const b of document.querySelectorAll("button[data-slot]")) b.classList.toggle("sel", Number(b.dataset.slot) === state.slot);
      const box = $("#eq-detail"); if (box && eq) box.innerHTML = equipDetail(eq[state.slot]);
      if (box && state.slot != null && window.innerWidth < 760) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    const row = e.target.closest("tr[data-sel]");
    if (row && state.data) { state.sel = row.dataset.sel; state.slot = null; render(); }
  });
  document.addEventListener("toggle", (e) => {
    const d = e.target; if (!d.dataset || !d.dataset.mc) return;
    state.openMoney = state.openMoney || {}; state.openMoney[d.dataset.mc] = d.open;
  }, true);
  document.addEventListener("change", (e) => {
    if (e.target.dataset && e.target.dataset.bpick) {
      let ids = boardIds(); const id = e.target.dataset.bpick;
      ids = e.target.checked ? ids.filter((x) => x !== id).concat(id).slice(0, 6) : ids.filter((x) => x !== id);
      store.set(LS.board, JSON.stringify(ids.length ? ids : [])); render(); return;
    }
    if (e.target.id === "char-select") { state.sel = e.target.value; state.slot = null; render(); }
    if (e.target.dataset && e.target.dataset.party) {
      const n = Math.max(1, Math.min(6, parseInt(e.target.value, 10) || 1));
      state.party[e.target.dataset.party] = n; store.set(LS.party, JSON.stringify(state.party)); render();
    }
    if (e.target.id === "sp-n") store.set("maplebook.sp.n", e.target.value);
    if (/^sp-/.test(e.target.id || "")) updateSplit();
  });
  document.addEventListener("input", (e) => { if (/^sp-/.test(e.target.id || "")) updateSplit(); });
  $("#btn-reload").addEventListener("click", () => { status(""); start(); });
  $("#btn-forget").addEventListener("click", () => {
    if (!confirm("이 기기에 저장된 열쇠와 설정(파티 인원 등)을 지울까요? 다시 보려면 개인 링크가 필요해요.")) return;
    store.clear(); state.data = null; $("#app").hidden = true; $("#btn-forget").hidden = true; $("#btn-reload").hidden = true; $("#intro").hidden = false;
    status("이 기기에서 지웠어요.");
  });
  window.addEventListener("hashchange", () => { if (C.keyFromHash(location.hash)) start(); });
  start();
})();
