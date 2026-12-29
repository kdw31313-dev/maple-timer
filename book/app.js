// 메이플 참고서 화면. 잠긴 자료(book-data 가지)를 링크 # 뒤의 열쇠로 이 브라우저 안에서만 풀어 보여준다.
(function () {
  "use strict";
  const C = window.BookCalc, E = window.BookEnh, SUN = window.BookSunday, NX = window.BookNext;
  const OWNER = "kdw31313-dev", REPO = "maple-timer", BR = "book-data", FILE = "book.enc.json";
  const LS = { key: "maplebook.k", party: "maplebook.party", ui: "maplebook.ui", board: "maplebook.board", spec: "maplebook.spec", exp: "maplebook.exp", budget: "maplebook.budget" };
  const H = { hourly: 4.5, daily: 30, auction: 13, notice: 8 };
  const TABS = ["home", "char", "todo", "money", "auction", "grow", "news"];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dash = '<span class="dim" title="자료 없음">–</span>';
  const v = (x) => (x == null || x === "" ? dash : esc(x));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, val) { try { localStorage.setItem(k, val); return localStorage.getItem(k) === String(val); } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch {} },
    clear() { try { Object.keys(localStorage).filter((k) => k.startsWith("maplebook.")).forEach((k) => localStorage.removeItem(k)); } catch {} },
  };
  // 첫 화면은 늘 요약. 고른 캐릭터만 기억한다.
  const state = { data: null, prices: null, sel: null, tab: "home", party: {}, slot: null, sub: "spec" };
  try { state.party = JSON.parse(store.get(LS.party) || "{}") || {}; } catch { state.party = {}; }
  try { const u = JSON.parse(store.get(LS.ui) || "{}"); if (u.sel) state.sel = u.sel; } catch {}

  const LS2 = { unreg: "maplebook.unregOpen", log: "maplebook.logTab", hint: "maplebook.noInstallHint" };
  const appKind = E.inApp(navigator.userAgent, window);
  const standalone = () => matchMedia("(display-mode: standalone)").matches;
  let linkKey = null; // 이번에 링크나 붙여넣기로 받은 열쇠(저장이 끝나기 전)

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
    linkKey = C.keyFromHash(location.hash) || linkKey;
    // #c=<캐릭터>&t=<탭>: 그 캐릭터·탭으로 바로 연다(위젯 앱). 없으면 지금처럼.
    const nav = C.navFromHash(location.hash);
    if (nav) { if (nav.c) { state.sel = nav.c; state.slot = null; } if (nav.t) state.tab = nav.t; }
    const saved = store.get(LS.key);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search); // 주소창에서 열쇠 지우기
    showOpenHelp();
    if (!linkKey && !saved) { $("#intro").hidden = false; status(""); return; }
    $("#btn-forget").hidden = false; $("#btn-reload").hidden = false;
    status("자료를 불러오는 중");
    // 자료를 못 받아 확인을 못 해도 열쇠는 먼저 저장해 둔다(저장된 것이 없을 때만). 안 그러면 링크를 또 열어야 한다.
    const early = linkKey && !saved ? store.set(LS.key, linkKey) : false;
    const [box, prices] = await Promise.all([fetchBox().catch((e) => e), loadPrices()]);
    state.prices = prices;
    if (box instanceof Error) { status("자료를 불러오지 못했어요. 인터넷 연결을 확인하고 '새로 불러오기'를 눌러 주세요.", "err"); return; }
    let okKey = null, linkBad = false;
    for (const k of [linkKey, saved]) {
      if (!k || okKey) continue;
      try { state.data = await decrypt(box, k); okKey = k; } catch { if (k === linkKey) linkBad = true; }
    }
    if (!okKey) {
      if (early) store.del(LS.key);
      if (linkKey) status("링크의 열쇠가 맞지 않아요. 내 PC에서 만든 최신 링크로 다시 열어 주세요. (이 기기에는 저장하지 않았어요)", "err");
      else status("이 기기에 저장된 열쇠가 맞지 않아요. 열쇠가 바뀌었을 수 있어요. 아래 칸에 새 링크를 붙여 넣어 주세요.", "err");
      linkKey = null;
      $("#intro").hidden = false;
      return;
    }
    const kept = store.set(LS.key, okKey);
    linkKey = kept ? null : okKey;
    if (!kept) status("이 브라우저가 저장을 막고 있어서 다음에 또 링크가 필요해요. 비밀 창이 아닌 일반 창에서 열어 주세요.", "warn");
    else if (linkBad) status("새 링크의 열쇠가 맞지 않아 이 기기에 저장된 열쇠로 열었어요.", "warn");
    else status("");
    if (kept) try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch {} // 저장 공간이 모자라도 지우지 말아 달라고 요청
    render();
    showOpenHelp();
  }

  // ---------- 매번 링크를 열지 않게: 크롬으로 열기 · 홈 화면에 추가 ----------
  let installEvent = null;
  function showOpenHelp() {
    const box = $("#open-help"); if (!box) return;
    const android = /Android/i.test(navigator.userAgent);
    let h = "";
    if (appKind === "webview") h = ""; // 위젯 앱 등: 크롬으로 열기·링크 복사·홈 화면 안내 모두 숨김
    else if (appKind) h = `<span>${appKind === "telegram" ? "텔레그램" : "앱"} 안에서 열렸어요. 여기 저장한 열쇠는 크롬에 없어요</span>${android ? '<button class="btn" data-open="chrome">크롬으로 열기</button>' : ""}${store.get(LS.key) || linkKey ? '<button class="more" data-open="copy">전용 링크 복사</button>' : ""}`;
    else if (state.data && !standalone() && !store.get(LS2.hint) && (installEvent || android)) h = installEvent
      ? '<span>홈 화면에 두면 바로 열려요</span><button class="btn" data-open="install">추가</button><button class="more" data-open="hide">안 볼래요</button>'
      : '<span>브라우저 메뉴의 ‘홈 화면에 추가’를 누르면 앱처럼 바로 열려요</span><button class="more" data-open="hide">안 볼래요</button>';
    box.innerHTML = h; box.hidden = !h;
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; showOpenHelp(); });
  window.addEventListener("appinstalled", () => { installEvent = null; store.set(LS2.hint, "1"); showOpenHelp(); });
  function pasteKey() {
    const inp = $("#key-text"), k = E.keyFromText(inp.value);
    if (!k) { status(inp.value.trim() ? "링크에서 열쇠를 찾지 못했어요. 전용 링크를 끝까지 복사했는지 봐 주세요." : "전용 링크를 붙여 넣어 주세요.", "err"); return; }
    inp.value = ""; linkKey = k; $("#intro").hidden = true; start();
  }
  $("#key-form").addEventListener("submit", (e) => { e.preventDefault(); pasteKey(); });
  $("#key-text").addEventListener("paste", () => setTimeout(() => { if (E.keyFromText($("#key-text").value)) pasteKey(); }, 0));
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-open]"); if (!b) return;
    const key = store.get(LS.key) || linkKey, what = b.dataset.open;
    if (what === "chrome") location.href = E.chromeIntent(location.host, location.pathname, key);
    else if (what === "copy") {
      let ok = false; try { await navigator.clipboard.writeText(location.origin + location.pathname + "#k=" + key); ok = true; } catch {}
      status(ok ? "복사했어요. 크롬 주소창에 붙여 넣으면 돼요. 나만 보는 링크라 다른 사람에게 보내지 마세요." : "이 화면에서는 복사가 막혀 있어요. 텔레그램에서 받은 링크를 길게 눌러 복사해 주세요.", ok ? "" : "warn");
    } else if (what === "install" && installEvent) { const ev = installEvent; installEvent = null; ev.prompt(); await ev.userChoice.catch(() => {}); showOpenHelp(); }
    else if (what === "hide") { store.set(LS2.hint, "1"); showOpenHelp(); }
  });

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
    const fn = { home: renderHome, char: renderChar, todo: renderTodo, money: renderMoney, auction: renderAuction, grow: renderGrow, news: renderNews }[state.tab];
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
  // 등록한 캐릭터만 위에(최대 6명), 등록 안 한 캐릭터는 아래에 접는다. 나중에 등록하면 저절로 위로 올라온다.
  function boardPlan() {
    let saved = null; try { saved = JSON.parse(store.get(LS.board) || "null"); } catch {}
    const p = E.boardPlan(saved, boardList(), 6);
    if (p.save && JSON.stringify(p.save) !== JSON.stringify(saved)) store.set(LS.board, JSON.stringify(p.save));
    return p;
  }
  const boardIds = () => boardPlan().show;
  function unregFold() {
    const off = boardPlan().off.map((id) => chars().find((c) => c.id === id)).filter(Boolean);
    if (!off.length) return "";
    return `<details class="fold unreg-fold" data-unreg${store.get(LS2.unreg) === "1" ? " open" : ""}><summary>등록 안 한 캐릭터 ${off.length}명</summary><div class="chips">${off.map((c) => `<button class="chip done" data-pick="${esc(c.id)}">${esc(nameOf(c))} <small>${esc(levelOf(c))}</small></button>`).join("")}</div></details>`;
  }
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
    const plan = boardPlan(), ids = plan.show;
    return `<div class="pickr">${chars().filter((c) => !plan.off.includes(c.id)).map((c) => { const i = ids.indexOf(c.id); return `<label><input type="checkbox" data-bpick="${esc(c.id)}"${i >= 0 ? " checked" : ""}${i < 0 && ids.length >= 6 ? " disabled" : ""}>${esc(nameOf(c))} <span class="dim">레벨 ${esc(levelOf(c))}</span><span class="ord">${i >= 0 ? i + 1 : ""}</span></label>`; }).join("")}</div>
      <div class="pick-act"><button class="more" data-bact="reset">기본 순서로</button><button class="more" data-bact="done">다 골랐어요</button></div>
      <p class="note">최대 6명, 누른 순서대로 놓여요. 이 기기에만 저장돼요${plan.off.length ? `. 스케줄러에 등록 안 한 ${plan.off.length}명은 게임에서 등록하면 저절로 나와요` : ""}</p>`;
  }
  function boardHtml() {
    const ids = boardIds();
    const list = ids.map((id) => chars().find((c) => c.id === id)).filter(Boolean);
    const at = list.map((c) => c.sched && c.sched.fetchedAt).filter(Boolean).sort()[0];
    const old = list.some((c) => C.freshness(c.sched && c.sched.fetchedAt, H.hourly).state === "old" || (c.sched && c.sched.ok === false));
    return `<section class="card a-board" id="board"><div class="sec-h"><h3>숙제 한눈에 <span class="when">${list.length}명${at ? " · " + esc(C.kstText(at)) : ""}</span>${old ? ' <span class="tag old">일부 오래됨</span>' : ""}</h3><button class="more" data-bact="${state.boardEdit ? "done" : "edit"}">${state.boardEdit ? "닫기" : "고르기"}</button></div>
      ${state.boardEdit ? boardPicker() : `${list.length ? `<div class="board">${list.map(boardCard).join("")}</div>` : `<p class="muted">스케줄러에 숙제를 등록한 캐릭터가 없어요</p>`}${boardDetail()}${unregFold()}`}</section>`;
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
    return `${SUN.line(state.data.sunday, Date.now(), esc)}<div class="home">${head}${boardHtml()}${money}${aucCard}${unpaidCard}</div>`;
  }

  // ---------- 1. 내 캐릭터 ----------
  const SLOT_POS = { 반지1: [1, 1], 모자: [3, 1], 엠블렘: [5, 1], 반지2: [1, 2], 펜던트: [2, 2], 얼굴장식: [3, 2], 뱃지: [5, 2],
    반지3: [1, 3], 펜던트2: [2, 3], 눈장식: [3, 3], 귀고리: [4, 3], 훈장: [5, 3], 반지4: [1, 4], 무기: [2, 4], 상의: [3, 4], 어깨장식: [4, 4], 보조무기: [5, 4],
    "포켓 아이템": [1, 5], 벨트: [2, 5], 하의: [3, 5], 장갑: [4, 5], 망토: [5, 5], 신발: [3, 6], "기계 심장": [5, 6] };
  const mainOf = (c) => E.mainStat(classOf(c), c.spec && c.spec.data);
  function equipTotal(eq, ms) {
    if (!ms) return `<p class="note">이 직업의 주스탯을 확인하지 못해 % 합계는 계산하지 않았어요</p>`;
    const t = E.totalMain(eq, ms);
    return `<div class="eqsum"><span>${esc(ms.label)} %</span><span>윗잠 합 <b>${esc(t.up)}%</b></span><span>아랫잠 합 <b class="dn">${esc(t.down)}%</b></span></div>`;
  }
  function equipGrid(eq, ms) {
    const cells = Array.from({ length: 30 }, () => null);
    const rest = [];
    eq.forEach((e, i) => { const p = SLOT_POS[e.slot]; if (p && !cells[(p[1] - 1) * 5 + p[0] - 1]) cells[(p[1] - 1) * 5 + p[0] - 1] = i; else rest.push(i); });
    for (const i of rest) { const k = cells.indexOf(null); if (k >= 0) cells[k] = i; else cells.push(i); }
    return `<div class="eqgrid" role="list">${cells.map((i) => {
      if (i == null) return `<div class="slot empty" aria-hidden="true"></div>`;
      const e = eq[i];
      const g = gradeOk(e.pot) ? e.pot : null;
      const m = E.itemMain(e, ms);
      return `<button class="slot${g ? " g-bd-" + g : ""}${state.slot === i ? " sel" : ""}" data-slot="${i}" role="listitem" title="${esc(e.slot)} · ${esc(e.name)}" aria-label="${esc(e.slot)} ${esc(e.name)}${e.star ? " " + esc(e.star) + "성" : ""}${g ? " 잠재 " + esc(g) : ""}${m.up ? ` 윗잠 ${esc(ms.label)} ${m.up}%` : ""}${m.down ? ` 아랫잠 ${esc(ms.label)} ${m.down}%` : ""}">
        ${img(e.icon, "")}<span class="fb"${e.icon ? " hidden" : ""}>${esc(e.slot)}</span>
        ${e.star ? `<span class="st">${esc(e.star)}</span>` : ""}${g ? `<span class="gr g-bg-${g}">${GRADE_SHORT[g]}</span>` : ""}${m.up || m.down ? `<span class="mp">${m.up ? `<span>윗<b>${m.up}</b></span>` : "<span></span>"}${m.down ? `<span class="dn">아랫<b>${m.down}</b></span>` : ""}</span>` : ""}</button>`;
    }).join("")}</div>`;
  }
  function equipDetail(e, c) {
    const ms = c && mainOf(c);
    if (!e) return `<div class="eqd"><p class="muted">장비 칸을 누르면 스타포스·윗잠재·아랫잠재·추가옵션이 나와요</p>${ms ? `<p class="note">칸 아래 숫자는 잠재로 오르는 ${esc(ms.label)} %예요(${ms.kind === "hp" ? "체력 % 줄만" : ms.kind === "xenon" ? "세 스탯이 함께 오르는 만큼, 올스탯 포함" : "올스탯 포함"})</p>` : ""}</div>`;
    // 한 잠재의 정리: 주스탯 %, 레벨당 줄(따로), 공/마·보공·크뎀 등
    const sumRow = (label, lines, val) => {
      const t = [];
      if (val) t.push(`<b>${esc(ms.label)} +${esc(val)}%</b>`);
      for (const p of E.perLevel(lines, ms, levelOf(c))) t.push(`${esc(p.stat)} ${p.per}레벨마다 +${p.add}${p.now != null ? ` <span class="dim">(지금 +${p.now}, %에는 안 넣음)</span>` : ""}`);
      for (const x of E.extras(lines, ms)) t.push(esc(x));
      return t.length ? `<div class="opt sum"><span>${label} 합</span><div>${t.map((x) => `<div>${x}</div>`).join("")}</div></div>` : "";
    };
    const mp = E.itemMain(e, ms);
    const glines = (g, ls) => (g ? `<div><span class="gtag g-${esc(g)}">${esc(g)}</span></div>${ls.map((x) => `<div>${esc(C.korStat(x))}</div>`).join("")}` : `<span class="dim">없음</span>`);
    const pairs = (arr) => (arr && arr.length ? arr.map(([k, val]) => `<div>${esc(C.korStat(k))} ${esc(val)}</div>`).join("") : `<span class="dim">${arr ? "없음" : "자료 없음"}</span>`);
    const sub = [e.slot, e.star ? `<span class="stars">${esc(e.star)}성</span>${e.sfScroll ? " (주문서)" : ""}` : null, e.scroll ? `주문서 ${esc(e.scroll)}회` : null, e.exc ? `익셉셔널 ${esc(e.exc)}회` : null].filter(Boolean);
    let h = `<div class="eqd"><div class="hd"><div class="ico">${img(e.icon, "")}</div><div><div class="nm">${esc(e.name)}</div><div class="sb">${sub.map((x, i) => (i === 0 ? esc(x) : x)).join(" · ")}</div></div></div>`;
    h += `<div class="opt"><span>윗잠재</span><div>${glines(e.pot, e.potLines)}</div></div>` + sumRow("윗잠", e.potLines, mp.up);
    h += `<div class="opt"><span>아랫잠재</span><div>${glines(e.add, e.addLines)}</div></div>` + sumRow("아랫잠", e.addLines, mp.down);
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
      h += `${equipTotal(eq, mainOf(c))}<div class="equip-wrap">${equipGrid(eq, mainOf(c))}<div id="eq-detail">${equipDetail(eq[state.slot], c)}</div></div>`;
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
    const off = new Set(boardPlan().off);
    let h = "";
    if (c) h += `<section class="card"><div class="sec-h"><h3>${esc(nameOf(c))}</h3>${when(c.sched, H.hourly)}</div>${leftBlock(c)}</section>`;
    h += `<h3>캐릭터별</h3>`;
    h += tbl(`<th>캐릭터</th><th class="n">일일</th><th class="n">주간</th><th class="n">보스</th><th class="hide-s">기준</th>`,
      chars().filter((x) => !off.has(x.id)).map((x) => {
        const hw = C.homework(x.sched && x.sched.data);
        const cell = (s) => (!s ? dash : s.items.length ? (s.done === s.items.length ? `<span class="good">끝</span>` : `${s.items.length - s.done}<span class="dim"> 남음</span>`) : '<span class="dim">미등록</span>');
        const wb = C.weeklyBoss(hw), mb = C.monthlyBoss(hw);
        const boss = !hw ? dash : !wb ? '<span class="dim">미등록</span>' : wb.left ? `${wb.left}<span class="dim"> 남음</span>` : `<span class="good">${esc(C.bossText(wb))}</span>`;
        const mon = mb && mb.left ? `<div class="lines">월간 ${mb.left} 남음</div>` : "";
        return `<tr data-sel="${esc(x.id)}" class="${x.id === (c && c.id) ? "sel" : ""}"><td>${esc(nameOf(x))}<div class="lines">레벨 ${esc(levelOf(x))} · ${esc(worldOf(x))}</div></td><td class="n">${cell(hw && hw.daily)}</td><td class="n">${cell(hw && hw.weekly)}</td><td class="n">${boss}${mon}</td><td class="hide-s">${when(x.sched, H.hourly)}</td></tr>`;
      }).join(""));
    h += unregFold();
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

  // ---------- 5. 큐브·스타포스 (성장 탭의 '강화 기록') ----------
  function renderLog() {
    const hs = state.data.history || {};
    const tab = store.get(LS2.log) === "cube" ? "cube" : "sf";
    const all = [hs.cube, hs.potential, hs.starforce];
    const opt = (arr) => (arr || []).map((o) => `<div class="lines">${esc(C.korStat(o))}</div>`).join("");
    const fig = (k, x, cls) => `<div class="fig"><span>${k}</span><b${cls ? ` class="${cls}"` : ""}>${esc(x)}</b></div>`;
    const spanText = (sec) => { const p = E.logSpan(sec, all); return p ? `${p.from.slice(5).replace("-", "/")}부터 ${C.kstText(p.to)}까지` : ""; };
    const place = (x) => `${esc(C.kstText(x.at) || "")}${x.who ? " · " + esc(x.who) : ""}`;
    // 기록 묶음 하나: 제목 + 확인한 기간 + 요약 + 표
    const part = (title, sec, sum, table, max) => {
      const d = sec && sec.data, none = !d || !d.length;
      const f = C.freshness(sec && sec.fetchedAt, H.hourly);
      const tag = (sec && sec.ok === false ? ` <span class="tag fail">${d ? "이번 조회 실패, 직전 자료" : "조회 실패"}</span>` : "") + (f.state === "old" ? ' <span class="tag old">오래된 자료</span>' : "");
      const body = !d ? `<p class="dim">자료 없음</p>` : none ? `<p class="muted">기록 없음 <span class="dim">· ${esc(spanText(sec))} 확인</span></p>` : `<div class="figs">${sum(d)}</div>`;
      return `<section class="card log-part"><h3>${title} ${none ? "" : `<span class="when">${esc(spanText(sec))}</span>`}${tag}</h3>${body}</section>` + (none ? "" : table(d.slice(0, max)) + (d.length > max ? `<p class="note">최근 ${max}건만 보여 줘요(요약은 ${d.length}건 전체)</p>` : ""));
    };
    const result = (x, gradeWord) => `<span class="nw">${/^성공/.test(x.result || "") ? '<span class="good">등급 상승</span>' : gradeWord}${x.grade ? ` <span class="g-${esc(x.grade)}">${esc(x.grade)}</span>` : ""}</span>${opt(x.after && x.after.length ? x.after : x.afterAdd)}`;
    const cubeSum = (d) => { const s = E.cubeSummary(d); return fig("사용", s.n + "번") + fig("등급 상승", s.up + "번", s.up ? "good" : "") + (s.types.length > 1 || s.types[0][0] !== "재설정" ? `<div class="types">${s.types.map(([k, n]) => `<div>${esc(k)} <b>${n}번</b></div>`).join("")}</div>` : ""); };
    const nav = `<div class="logtabs" role="tablist">${[["sf", "스타포스 강화"], ["cube", "큐브 강화"]].map(([k, l]) => `<button role="tab" data-log="${k}" class="${tab === k ? "on" : ""}" aria-selected="${tab === k}">${l}</button>`).join("")}</div>`;
    let h = nav;
    if (tab === "sf") {
      h += part("스타포스", hs.starforce, (d) => { const s = E.sfSummary(d); return fig("강화", s.n + "번") + fig("성공", s.ok + "번", s.ok ? "good" : "") + fig("실패", s.fail + "번") + fig("파괴", s.boom + "번", s.boom ? "up" : "") + (s.other ? fig("그 밖", s.other + "번") : "") + (s.ticket ? `<div class="types"><div>이 가운데 강화권 <b>${s.ticket}번</b></div></div>` : ""); },
        (d) => tbl(`<th>아이템</th><th>결과</th><th class="n">별</th>`, d.map((x) => `<tr><td>${esc(x.item)}<div class="lines">${place(x)}</div>${/강화권/.test(x.use || "") ? `<div class="lines">${esc(x.use)}</div>` : ""}</td><td class="nw ${/^성공/.test(x.result || "") ? "good" : /파괴/.test(x.result || "") ? "up" : ""}">${v(x.result)}</td><td class="n">${v(x.before)} → ${v(x.after)}</td></tr>`).join("")), 60);
    } else {
      h += part("큐브", hs.cube, cubeSum, (d) => tbl(`<th>아이템</th><th>결과</th>`, d.map((x) => `<tr><td>${esc(x.item)}<div class="lines">${place(x)}</div><div class="lines">${esc(x.type)}</div></td><td>${result(x, "등급 유지")}</td></tr>`).join("")), 60);
      h += part("잠재능력 재설정(메소)", hs.potential, cubeSum, (d) => tbl(`<th>아이템</th><th>결과</th>`, d.map((x) => `<tr><td>${esc(x.item)}<div class="lines">${place(x)}</div>${x.type && x.type !== "재설정" ? `<div class="lines">${esc(x.type)}</div>` : ""}</td><td>${result(x, "등급 유지")}</td></tr>`).join("")), 60);
    }
    h += `<p class="note">넥슨 기록은 조금 늦게 들어올 수 있어요. 최근 14일만 보관해요</p>`;
    return h;
  }


  // ---------- 6. 성장: 스펙업 · 연무장 · 성장 기록 · 강화 기록 ----------
  const SUBS = [["spec", "스펙업"], ["battle", "연무장"], ["growth", "성장 기록"], ["exp", "경험치"], ["enh", "강화 기록"]];
  const pct = (x, d) => (x == null || !isFinite(x) ? "–" : (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d == null ? 2 : d) + "%");
  function specPrefs() { let p = {}; try { p = JSON.parse(store.get(LS.spec) || "{}") || {}; } catch {} return { def: Number(p.def) > 0 ? Number(p.def) : C.DEF_DEFAULT, sizes: p.sizes || {} }; }
  function saveSpecPrefs(p) { store.set(LS.spec, JSON.stringify(p)); }
  function partIndex() {
    const m = new Map();
    for (const c of chars()) for (const e of (c.equip && c.equip.data) || []) if (e.name && e.part && !m.has(e.name)) m.set(e.name, e.part);
    return m;
  }
  function renderGrow() {
    if (!SUBS.some(([k]) => k === state.sub)) state.sub = "spec";
    const nav = `<div class="seg" role="tablist">${SUBS.map(([k, l]) => `<button role="tab" data-sub="${k}" class="${state.sub === k ? "on" : ""}" aria-selected="${state.sub === k}">${l}</button>`).join("")}</div>`;
    const body = { spec: renderSpec, battle: renderBattle, growth: renderGrowth, exp: renderExp, enh: renderLog }[state.sub]();
    return nav + body;
  }

  // 스펙업 효율. 아래에 메이플 스카우터 분석 칸(scouter.js)이 들어갈 자리를 늘 둔다(우리 계산과 나란히 비교).
  function renderSpec() { return specBody() + `<div id="tab-growth" class="sc-mount"></div>`; }
  function specBody() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const sp = c.spec, s = sp && sp.data;
    let h = `<div class="sec-h"><h2>${esc(nameOf(c))} <span class="when">${esc(classOf(c) || "")}</span></h2>${sp ? when(sp, H.daily) : ""}</div>`;
    if (!sp) return h + `<p class="dim">스펙업 자료가 아직 없어요. 내 PC가 하루 한 번 받아 와요</p>`;
    if (!s) return h + `<p class="dim">자료 없음</p>`;
    if (!s.ok) return h + `<section class="card"><p><b>아직 계산 못 함</b></p><p class="note">${esc(s.why || "")}</p></section>`;
    const pf = specPrefs();
    const def = pf.def;
    const defOpts = C.BOSS_DEF.map((d) => `<option value="${d.v}"${d.v === def ? " selected" : ""}>${esc(d.label)}</option>`).join("") + (C.BOSS_DEF.some((d) => d.v === def) ? "" : `<option value="${def}" selected>${def}% · 직접 입력</option>`);
    h += `<div class="calc spec-ctl"><label>보스 방어율<select id="sp-def">${defOpts}<option value="custom">직접 입력</option></select></label>
      <label class="hide-if" ${C.BOSS_DEF.some((d) => d.v === def) ? "hidden" : ""} id="sp-def-c-wrap">직접 입력(%)<input id="sp-def-c" type="number" min="0" max="1000" inputmode="numeric" value="${def}"></label></div>
      <p class="note">기본 300%는 검은 마법사 방어율이에요. 넥슨 조회가 보스 방어율을 주지 않아 널리 알려진 값을 써요</p>`;
    const r = C.specLines(s, def, pf.sizes);
    if (r.blocked) return h + `<p class="warn">이 방어율은 지금 방어율 무시로 뚫지 못해요(딜 0). 방어율을 낮춰 보세요</p>`;
    h += nextHtml(c, s, def);
    const top = r.rows[0];
    h += `<section class="card"><h3>한 줄 올리면 보스 딜이 얼마나 오를까</h3>
      ${top ? `<p class="lead">지금은 <b>${esc(top.label)} ${esc(top.size)}${esc(top.unit)}</b>가 가장 효율이 좋아요</p>` : ""}
      <div class="tw"><table class="spec"><thead><tr><th>한 줄</th><th class="n">크기</th><th class="n">보스 딜</th><th class="bar-c" aria-hidden="true"></th></tr></thead><tbody>
      ${r.rows.map((x) => { const w = top && top.lo > 0 ? Math.max(2, Math.min(100, (x.lo / top.lo) * 100)) : 0;
        return `<tr><td class="lb">${esc(x.label)}<div class="lines why">${esc(x.why)}</div></td><td class="n"><input class="lsize" type="number" min="1" step="1" inputmode="decimal" data-lsize="${x.key}" value="${esc(x.size)}" aria-label="${esc(x.label)} 크기">${esc(x.unit)}</td>
        <td class="n"><b>${esc(pct(x.lo))}</b>${x.exact ? "" : `<div class="lines">많게 보면 ${esc(pct(x.hi))}</div>`}</td><td class="bar-c"><i style="width:${w.toFixed(1)}%"></i></td></tr>`; }).join("")}
      </tbody></table></div>
      <p class="note">크기를 바꾸면 이 기기에 저장돼요. 주스탯·공/마 줄은 공식 자료로 다 알 수 없는 몫(헥사 스탯·직업 기술 등)이 있어 적게 본 값 기준으로 줄 세우고, 많게 본 값을 아래에 적었어요</p></section>`;
    h += specSwapHtml(c, s, def);
    const st = s.stat, mp = s.mainParts;
    const kor = (k) => C.korStat(k);
    h += `<details class="fold"><summary>계산에 쓴 값</summary><div class="kv">
      <div><span>주스탯 ${esc(kor(s.main))}</span><b>${v(st.main != null ? st.main.toLocaleString("ko-KR") : null)}</b></div>
      <div><span>부스탯 ${esc(s.sub.map(kor).join("+"))}</span><b>${v(st.sub != null ? st.sub.toLocaleString("ko-KR") : null)}</b></div>
      <div><span>${esc(s.att)}</span><b>${v(st.att)}</b></div><div><span>데미지</span><b>${v(st.dmg)}%</b></div><div><span>보스 데미지</span><b>${v(st.boss)}%</b></div>
      <div><span>방어율 무시</span><b>${v(st.ign)}%</b></div><div><span>크리티컬 데미지</span><b>${v(st.cd)}%</b></div><div><span>크리티컬 확률</span><b>${v(st.cr)}%</b></div><div><span>최종 데미지</span><b>${v(st.fd)}%</b></div>
      <div><span>%가 붙는 몫</span><b>${v(mp.B.toLocaleString("ko-KR"))}</b></div><div><span>장비 % 합</span><b>${v(mp.pct)}%</b></div><div><span>%가 안 붙는 몫</span><b>${v(mp.U.toLocaleString("ko-KR"))}</b></div><div><span>모르는 몫</span><b>${v(mp.R != null ? mp.R.toLocaleString("ko-KR") : null)}</b></div>
      </div><p class="note">보스 딜 = (주스탯×4 + 부스탯) × ${esc(s.att)} × (1 + 데미지 + 보스 데미지) × 크리티컬(1 + 35% + 크뎀) × (1 − 방어율 × (1 − 방무)) × (1 + 최종 데미지). 주·부스탯은 넥슨 스탯공격력으로 검산했어요(${esc(s.how)}).
      ${s.notes && s.notes.length ? esc(s.notes.join(" · ")) : ""} 넣지 않은 것: 헥사 스탯 값, 직업 기술의 %, 무기 숙련도, 스킬 퍼센트(비율이라 빠짐)</p></details>`;
    return h;
  }
  // 다음에 뭐 할까(next.js). 목표 세팅은 goal-data.json, 매물은 이미 받은 옥션 감시 결과만 쓴다.
  function goalData() {
    if (state.goal || state.goalLoading) return state.goal;
    state.goalLoading = true;
    fetch("goal-data.json?v=20261229-1", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      state.goal = d || { failed: true }; state.goalLoading = false;
      if (state.tab === "grow" && state.sub === "spec") render();
    });
    return null;
  }
  function nextHtml(c, s, def) {
    const g = goalData(), box = (t) => `<section class="card nx-card" id="next-todo"><h3>다음에 뭐 할까</h3><p class="dim">${esc(t)}</p></section>`;
    if (!g) return box("목표 세팅을 불러오는 중");
    if (g.failed) return box("목표 세팅을 불러오지 못했어요. 지금 갱신을 눌러 주세요");
    const icons = iconIndex(), a = state.data.auction, chal = C.isChallengers(worldOf(c)), okA = a && !a.error && a.rows;
    const p = NX.plan({ spec: s, equip: c.equip && c.equip.data, goal: g, rows: chal && okA ? a.rows : null, setTable: state.data.setTable || {}, partIndex: partIndex(), level: levelOf(c), def });
    if (!p) return box("장비 자료가 없어 비교하지 못했어요");
    return NX.html(p, Number(store.get(LS.budget)) || 0, { esc, img, iconOf: (n) => icons.get(n), source: g.source,
      classNote: classOf(c) === g.source.cls ? "" : `목표가 ${g.source.cls}용이라 이 직업에는 어림값이에요`,
      auctionAt: chal && okA && a.newest ? (C.kstText(a.newest) || "") + " 감시" : "",
      noAuction: !chal ? "옥션 감시는 챌린저스 월드 기준이라 이 캐릭터는 매물을 추천하지 않아요" : !okA ? "옥션 감시 자료를 읽지 못했어요" : "" });
  }
  function specSwapHtml(c, s, def) {
    const a = state.data.auction;
    let h = `<section class="card" style="margin-top:12px"><h3>감시 매물로 바꾸면</h3>`;
    if (!a || a.error || !a.rows) return h + `<p class="dim">옥션 감시 자료를 읽지 못했어요</p></section>`;
    if (!C.isChallengers(worldOf(c))) return h + `<p class="muted">옥션 감시는 챌린저스 월드 기준이라 챌린저스 월드 캐릭터에서만 계산해요</p></section>`;
    const icons = iconIndex();
    const opts = { def, setTable: state.data.setTable || {}, partIndex: partIndex(), level: levelOf(c) };
    const rows = a.rows.filter((r) => !r.listingOnly).map((r) => ({ r, e: C.swapEstimate(s, c.equip && c.equip.data, r, opts) }));
    if (!rows.some((x) => x.r.cond)) return h + `<p class="dim">감시 조건 자료가 아직 없어요. 다음 갱신 뒤에 보여요</p></section>`;
    const ok = rows.filter((x) => x.e.state === "est").sort((p, q) => (q.e.per1e8Lo ?? -1e9) - (p.e.per1e8Lo ?? -1e9));
    const no = rows.filter((x) => x.e.state !== "est");
    h += `<p class="note" style="margin-top:0">모두 추정이에요. 매물은 감시 조건의 최소값만 알아서, 별·추가옵션·에디셔널은 지금 장비와 같다고 보고 잠재·세트만 비교해요. 1억당 큰 순서</p><div class="rows">`;
    for (const { r, e } of ok) {
      const setTxt = e.set.filter((x) => x.steps || x.unknown).map((x) => `${x.name} ${x.from}→${x.to}${x.unknown ? " (효과 확인 못 함)" : x.steps < 0 ? " 효과 잃음" : " 효과 얻음"}`).join(" · ");
      h += `<div class="row"><span class="ico">${img(icons.get(r.name), "")}</span><div class="main"><div class="t">${esc(r.label)} <span class="dim">→ ${esc(e.slot)}</span></div>
        <div class="s w">지금 ${esc(e.cur)}${setTxt ? ` · <span class="${e.setBreak ? "up" : ""}">${esc(setTxt)}</span>` : ""}</div><div class="s w">${esc(e.notes.filter((n) => !/에디셔널|지금 것과 같다|잠재·세트만/.test(n)).join(" · "))}</div></div>
        <div class="r"><b class="${e.lo > 0 ? "" : "dim"}">${esc(pct(e.lo))}</b>${Math.abs(e.hi - e.lo) > 0.005 ? `<div>많게 ${esc(pct(e.hi))}</div>` : ""}<div>${e.price ? esc(C.meso(e.price)) : "가격 없음"}</div>${e.per1e8Lo != null ? `<div>1억당 ${esc(pct(e.per1e8Lo, 3))}</div>` : ""}</div></div>`;
    }
    h += `</div>`;
    if (!ok.length) h += `<p class="dim">계산할 수 있는 매물이 없어요</p>`;
    if (no.length) h += `<details class="fold"><summary>계산 안 한 매물 ${no.length}개</summary><div><ul class="plain">${no.map(({ r, e }) => `<li>${esc(r.label)} <span class="dim">· ${esc(e.why)}</span></li>`).join("")}</ul></div></details>`;
    return h + `</section>`;
  }

  // 연무장
  function renderBattle() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const b = c.battle, d = b && b.data;
    let h = `<div class="sec-h"><h2>${esc(nameOf(c))} 연무장</h2>${b ? when(b, H.daily) : ""}</div>`;
    const how = `<p class="note">연무장 기록은 게임에서 연무장 측정을 마친 뒤 그 기록(리플레이)을 등록해야 넥슨 조회에 나와요(넥슨 안내: 리플레이를 등록한 캐릭터만 조회 가능). 등록하면 내 PC가 하루 한 번 받아 와요</p>`;
    if (!b) return h + `<p class="dim">연무장은 주요 4명(기본 캐릭터와 레벨 높은 3명)만 봐요. 이 캐릭터는 대상이 아니거나 아직 받지 않았어요</p>`;
    if (!d) return h + `<p class="dim">자료 없음</p>`;
    if (d.none || !d.list.length) return h + `<section class="card"><p><b>연무장 기록 없음</b></p><p class="note">${esc(d.why || "")}</p>${how}</section>`;
    const list = d.list;
    const cur = list.find((x) => x.key === state.bSel) || list[0];
    state.bSel = cur.key;
    h += list.length > 1 ? `<div class="calc"><label>기록<select id="b-sel">${list.map((x) => `<option value="${esc(x.key)}"${x.key === cur.key ? " selected" : ""}>${esc((C.kstText(x.date) || "").slice(0, 5))} · 초당 ${esc(C.power(x.dps) || "–")}</option>`).join("")}</select></label></div>` : "";
    h += `<section class="card"><div class="figs" style="margin-top:0"><div class="fig"><span>총 데미지</span><b>${v(C.power(cur.total))}</b></div><div class="fig"><span>초당 데미지</span><b>${v(C.power(cur.dps))}</b></div><div class="fig"><span>시간</span><b>${cur.time != null ? esc((cur.time / 1000).toFixed(1)) + "초" : dash}</b></div><div class="fig"><span>등록한 날</span><b>${v((C.kstText(cur.date) || "").slice(0, 5))}</b></div></div>`;
    h += `<h3>스킬별 비중</h3>` + tbl(`<th>스킬</th><th class="n">비중</th><th class="n">사용</th><th class="n hide-s">1회당</th>`,
      cur.skills.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${x.pct != null ? esc(x.pct.toFixed(1)) + "%" : dash}</td><td class="n">${v(x.use)}</td><td class="n hide-s">${v(C.power(x.per))}</td></tr>`).join(""));
    if (cur.special && cur.special.length) h += `<p class="note">6차 스킬 처음 쓴 때: ${esc(cur.special.slice(0, 6).map((x) => `${x[1]} ${(x[0] / 1000).toFixed(1)}초`).join(" · "))}</p>`;
    h += `</section>`;
    if (list.length >= 2) {
      // 고른 기록과 바로 앞(더 오래된) 기록을 비교. 가장 오래된 것을 고르면 그다음 기록과.
      const i = list.indexOf(cur);
      let a = list[i + 1], bb = cur;
      if (!a) { a = cur; bb = list[i - 1]; }
      const cmp = C.battleCompare(a, bb, c.spec && c.spec.data, specPrefs().def);
      h += `<section class="card" style="margin-top:12px"><h3>전 기록과 비교 <span class="when">${esc((C.kstText(a.date) || "").slice(0, 5))} → ${esc((C.kstText(bb.date) || "").slice(0, 5))}</span></h3>`;
      if (!cmp) h += `<p class="dim">비교할 수 없어요</p>`;
      else {
        h += `<div class="figs" style="margin-top:0"><div class="fig"><span>실제 초당 데미지</span><b>${esc(pct(cmp.actual, 1))}</b></div><div class="fig"><span>능력치로 본 예상</span><b>${cmp.predicted == null ? dash : esc(pct(cmp.predicted, 1))}</b></div><div class="fig"><span>차이</span><b>${cmp.error == null ? dash : esc(pct(cmp.error, 1))}</b></div></div>`;
        if (cmp.diffs.length) h += `<div class="kv" style="margin-top:8px">${cmp.diffs.map(([k, x, y]) => `<div><span>${esc(k)}</span><b>${esc(x.toLocaleString("ko-KR"))} → ${esc(y.toLocaleString("ko-KR"))}</b></div>`).join("")}</div>`;
        h += `<p class="note">예상은 두 기록 때 능력치로 위 보스 딜 공식에 넣은 값이에요(방어율은 스펙업에서 고른 값). 스킬 사용 순서·운이 달라 차이가 나요. 기록이 적어 보정은 하지 않아요</p>`;
      }
      h += `</section>`;
    }
    return h;
  }

  // 성장 기록 (그래프는 한 줄씩: 레벨 진행, 전투력. 빠진 날은 선을 끊는다)
  function lineChart(series, idx, { fmt, title, id }) {
    const runs = C.splitRuns(series, idx);
    const pts = runs.flat();
    if (pts.length < 2) return `<p class="dim">${esc(title)} 점이 모자라요</p>`;
    // 그리는 폭을 실제 칸 폭에 맞춰 글자가 작아지지 않게(휴대폰 한 칸, 넓은 화면 두 칸)
    const bw = (document.querySelector("#book") || {}).clientWidth || 640;
    const W = Math.round(Math.max(280, Math.min(640, bw >= 760 ? (bw - 32 - 12) / 2 - 26 : bw - 24 - 26))), Hh = 180, L = 60, R = 12, T = 12, B = 26;
    const d0 = Date.parse(pts[0][0]), d1 = Date.parse(pts[pts.length - 1][0]);
    const ys = pts.map((p) => p[1]); let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (y1 === y0) { y0 -= 1; y1 += 1; } const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
    const X = (d) => L + (d1 === d0 ? (W - L - R) / 2 : ((Date.parse(d) - d0) / (d1 - d0)) * (W - L - R));
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (Hh - T - B);
    const ticks = [0, 0.5, 1].map((t) => y0 + pad + t * (y1 - y0 - 2 * pad));
    const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" class="gl"/><text x="${L - 6}" y="${(Y(t) + 4).toFixed(1)}" class="ax" text-anchor="end">${esc(fmt(t, true))}</text>`).join("");
    const xl = [pts[0][0], pts[pts.length - 1][0]].map((d, i) => `<text x="${X(d).toFixed(1)}" y="${Hh - 6}" class="ax" text-anchor="${i ? "end" : "start"}">${esc(d.slice(5).replace("-", "/"))}</text>`).join("");
    const lines = runs.map((r) => r.length === 1 ? `<circle cx="${X(r[0][0]).toFixed(1)}" cy="${Y(r[0][1]).toFixed(1)}" r="4" class="pt"/>` : `<polyline class="ln" points="${r.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ")}"/>`).join("");
    const last = pts[pts.length - 1];
    const hits = pts.map((p) => `<rect class="hit" x="${(X(p[0]) - 8).toFixed(1)}" y="${T}" width="16" height="${Hh - T - B}" data-tip="${esc(p[0].slice(5).replace("-", "/") + " · " + fmt(p[1]))}" data-x="${X(p[0]).toFixed(1)}"/>`).join("");
    return `<figure class="chart" id="${id}"><figcaption>${esc(title)} <b>${esc(fmt(last[1]))}</b></figcaption>
      <div class="cw"><svg data-w="${W}" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(title)} 그래프">${grid}${xl}${lines}<circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="4" class="pt end"/><line class="cross" y1="${T}" y2="${Hh - B}" x1="0" x2="0" hidden/>${hits}</svg><div class="tip" hidden></div></div></figure>`;
  }
  function renderGrowth() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const g = c.growth;
    let h = `<div class="sec-h"><h2>${esc(nameOf(c))} 성장 기록</h2>${g ? `<span class="when">최근 30일 중 ${esc(g.filled)}일 채움</span>` : ""}</div>`;
    if (!g) {
      const list = chars().filter((x) => x.growth);
      return h + `<p class="dim">성장 기록은 주요 4명만 쌓아요${list.length ? `: ${esc(list.map(nameOf).join(", "))}` : ""}</p>`;
    }
    const s = g.series || [];
    if (!s.length) return h + `<p class="dim">아직 기록이 없어요. 내 PC가 넥슨 날짜 조회로 최근 30일을 조금씩 채우는 중이에요</p>`;
    const today = s[s.length - 1][0];
    const nl = C.nextLevel(s, today);
    const lastP = s[s.length - 1];
    h += `<section class="card"><div class="figs" style="margin-top:0"><div class="fig"><span>지금</span><b>레벨 ${esc(lastP[1])} · ${lastP[2] != null ? esc(Number(lastP[2]).toFixed(2)) + "%" : "–"}</b></div>
      ${nl.days != null ? `<div class="fig"><span>하루 평균(최근 7일)</span><b>+${esc(nl.perDay.toFixed(2))}%</b></div><div class="fig"><span>다음 레벨 예상</span><b>${esc(nl.date.slice(5).replace("-", "/"))}쯤 · ${esc(nl.days)}일</b></div>` : `<div class="fig"><span>다음 레벨 예상</span><b class="dim">안 함</b><span>${esc(nl.why)}</span></div>`}</div>
      ${nl.crossed ? `<p class="note">최근 7일 안에 레벨이 올라 레벨마다 필요한 경험치 차이는 무시한 대략값이에요</p>` : ""}</section>`;
    const lv = s.map((p) => [p[0], p[1], p[2] == null ? null : p[1] + p[2] / 100, p[3]]);
    h += `<div class="charts">${lineChart(lv, 2, { title: "레벨 진행", id: "ch-lv", fmt: (y, ax) => (ax ? Math.floor(y) + " · " + Math.round((y % 1) * 100) + "%" : `레벨 ${Math.floor(y)} · ${((y % 1) * 100).toFixed(2)}%`) })}
      ${lineChart(lv, 3, { title: "전투력", id: "ch-pw", fmt: (y, ax) => (ax ? (y >= 1e8 ? (y / 1e8).toFixed(2) + "억" : Math.round(y / 1e4).toLocaleString("ko-KR") + "만") : C.power(Math.round(y)) || "–") })}</div>`;
    h += `<details class="fold"><summary>표로 보기</summary><div>` + tbl(`<th>날짜</th><th class="n">레벨</th><th class="n">경험치</th><th class="n">전투력</th>`,
      s.slice().reverse().map((p) => `<tr><td>${esc(p[0].slice(5).replace("-", "/"))}${p === lastP ? ' <span class="dim">지금</span>' : ""}</td><td class="n">${v(p[1])}</td><td class="n">${p[2] != null ? esc(Number(p[2]).toFixed(3)) + "%" : dash}</td><td class="n">${v(C.power(p[3]))}</td></tr>`).join("")) + `</div></details>`;
    h += `<p class="note">넥슨 날짜 조회 값으로 하루 한 점(그날 자정 기준), 마지막 점은 지금 값이에요. 빠진 날은 선을 끊고 이어 붙이지 않아요${g.created ? ` · 만든 날 ${esc(g.created.slice(5).replace("-", "/"))}` : ""}</p>`;
    return h;
  }

  // 경험치 계산. 콘텐츠 수치는 exp-data.json(메이플로드 수치, 허락받아 사용). 고른 값은 이 기기에만 저장한다.
  function expData() {
    if (state.expData || state.expLoading) return state.expData;
    state.expLoading = true;
    fetch("exp-data.json?v=20261223-1", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      state.expData = d || { failed: true }; state.expLoading = false;
      if (state.tab === "grow" && state.sub === "exp") render();
    });
    return null;
  }
  function expPrefsAll() { try { return JSON.parse(store.get(LS.exp) || "{}") || {}; } catch { return {}; } }
  function expPrefs(c, D) {
    const all = expPrefsAll(); const p = (all.c && all.c[c.id]) || {};
    const lv = Number(levelOf(c));
    const plan = p.plan || C.expFromSched(D, c.sched && c.sched.data);
    if (!p.plan && !plan.fromSched) { plan.aq = C.AQ.slice(); plan.gq = C.GQ.slice(); }
    if (plan.auto == null) plan.auto = true;
    return { target: Number(p.target) > lv ? Number(p.target) : Math.min(C.EXP_MAX, lv + 1), plan, burn: p.burn || { on: false, end: "" }, custom: p.custom || {}, saved: !!p.plan };
  }
  function saveExpPrefs(c, p) {
    const all = expPrefsAll(); all.c = all.c || {};
    all.c[c.id] = { target: p.target, plan: p.plan, burn: p.burn, custom: p.custom };
    store.set(LS.exp, JSON.stringify(all));
  }
  const nm = (D, k) => (D.names && D.names[k]) || k;
  const p4 = (x) => (x == null || !isFinite(x) ? "–" : x >= 10 ? x.toFixed(2) + "%" : x >= 1 ? x.toFixed(3) + "%" : x.toFixed(4) + "%");
  const dshort = (d) => d.slice(2).replace(/-/g, "/");
  function renderExp() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const D = expData();
    let h = `<div class="sec-h"><h2>${esc(nameOf(c))} 경험치 계산</h2><span class="when">수치 출처 · 메이플로드</span></div>`;
    if (!D) return h + `<p class="dim">수치를 불러오는 중…</p>`;
    if (D.failed) return h + `<p class="warn">경험치 수치 파일을 못 불러왔어요. 잠시 뒤 다시 열어 보세요</p>`;
    const b = c.basic && c.basic.data; const L = Number(b && b.level), rate = Number(b && b.expRate) || 0;
    if (!(L >= C.EXP_MIN && L < C.EXP_MAX)) return h + `<p class="dim">${L >= C.EXP_MAX ? "300레벨부터는 콘텐츠 수치가 없어 계산하지 않아요" : "260레벨 아래는 수치를 아직 담지 않았어요"}</p>`;
    const pf = expPrefs(c, D), plan = Object.assign({}, pf.plan, { newAt: C.expUnlocks(D), fromLv: L, huntLv: L });
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const T = pf.target;
    const start = { level: L, rate };
    const x = C.expLevel(D, L);
    // 1) 숙제만 2) 숙제+사냥 3) 최근 실제 속도
    const homePlan = Object.assign({}, plan, { huntH: 0 });
    const home = C.expDays(D, start, T, homePlan, { today, burn: pf.burn });
    const withHunt = plan.huntH > 0 && plan.huntPct > 0 ? C.expDays(D, start, T, plan, { today, burn: pf.burn }) : null;
    const s = c.growth && c.growth.series;
    const nl = s && s.length ? C.nextLevel(s, s[s.length - 1][0]) : { why: "성장 기록이 없어요(주요 4명만 쌓아요)" };
    const real = nl.perDay > 0 ? C.expDays(D, start, T, null, { today, burn: pf.burn, fixed: { level: L, perDay: nl.perDay } }) : null;
    const dayNow = C.expDay(D, L, homePlan, new Date(today + "T00:00:00Z").getUTCDay());
    const fig = (label, r, sub) => `<div class="fig"><span>${label}</span>${r && r.days ? `<b>${esc(dshort(r.date))} · ${esc(r.days.toLocaleString("ko-KR"))}일</b>` : `<b class="dim">계산 안 함</b>`}<span>${esc(r && r.days ? sub : (r && r.why) || sub)}</span></div>`;
    const tOpts = []; for (let t = L + 1; t <= C.EXP_MAX; t++) tOpts.push(`<option value="${t}"${t === T ? " selected" : ""}>${t}</option>`);
    h += `<section class="card"><div class="calc xp-ctl"><label>지금<b>레벨 ${esc(L)} · ${esc(rate.toFixed(3))}%</b></label><label>목표 레벨<select id="xp-target">${tOpts.join("")}</select></label></div>
      <div class="figs">${fig("최근 실제 속도로", real, nl.perDay > 0 ? `하루 +${nl.perDay.toFixed(2)}% (최근 7일)` : nl.why)}
      ${fig("숙제만 했을 때", home, dayNow ? `하루 +${dayNow.total.toFixed(3)}% (지금 레벨)` : "")}
      ${withHunt ? fig("숙제 + 사냥", withHunt, `사냥 하루 ${plan.huntH}시간`) : ""}</div>
      <p class="note">실제 속도는 지난 7일 평균 경험치(같은 양)를 그대로 이어 간다고 보고, 레벨이 오르면 필요한 경험치에 맞춰 줄여요. 숙제 계산은 아래에서 고른 것만 더해요</p></section>`;
    // 숙제 고르기
    const unlock = C.expUnlocks(D);
    const qrow = (k, group) => {
      const val = x[group] && x[group][k]; const on = (plan[group] || []).includes(k);
      if (!(val > 0)) return unlock[k] ? `<label class="xp-q off"><input type="checkbox" data-xpq="${group}:${k}"${on ? " checked" : ""}> ${esc(nm(D, k))} <small>${esc(unlock[k])}레벨부터</small></label>` : "";
      return `<label class="xp-q"><input type="checkbox" data-xpq="${group}:${k}"${on ? " checked" : ""}> ${esc(nm(D, k))} <small>${esc(p4(val))}</small></label>`;
    };
    const epicSel = (k) => {
      const val = x.epic && x.epic[k]; const m = (plan.epic || {})[k] || "";
      const opts = [["", "안 함"], ["1배", "1배"], ["4배", "4배"], ["8배", "8배"]].map(([vv, l]) => `<option value="${vv}"${vv === m ? " selected" : ""}>${l}</option>`).join("");
      return `<label class="xp-e">${esc(nm(D, k))} <small>${val > 0 ? esc(p4(val)) : "아직 못 들어가요"}</small><select data-xpe="${k}"${val > 0 ? "" : " disabled"}>${opts}</select></label>`;
    };
    const mpBest = Math.max(0, ...Object.values(x.mp || {}).filter((n) => n > 0));
    const mpKey = Object.keys(x.mp || {}).find((k) => x.mp[k] === mpBest);
    h += `<h3>하루 숙제 ${pf.saved ? `<span class="when">이 기기에 저장한 선택</span>` : plan.fromSched ? `<span class="when">스케줄러 등록 숙제로 골랐어요</span>` : `<span class="when">스케줄러 등록이 없어 일일 퀘스트를 모두 골랐어요</span>`}</h3>
      <section class="card"><p class="sub">아케인리버 일일 퀘스트</p><div class="xp-qs">${C.AQ.map((k) => qrow(k, "aq")).join("")}</div>
      <p class="sub">그란디스 일일 퀘스트</p><div class="xp-qs">${C.GQ.map((k) => qrow(k, "gq")).join("")}</div>
      <label class="xp-chk"><input type="checkbox" data-xpo="auto"${plan.auto ? " checked" : ""}> 레벨이 올라 새 지역이 열리면 그 일일 퀘스트도 더하기</label>
      <div class="calc"><label>몬스터파크(하루 몇 판)<input type="number" min="0" max="14" inputmode="numeric" data-xpn="mpRuns" value="${esc(plan.mpRuns || 0)}"></label>
      <label>몬스터파크 배율<select data-xps="mpMode">${[["normal", "평일 값"], ["sunday", "일요일은 썬데이 ×1.5"], ["special", "매일 스페셜 ×4 (이벤트)"]].map(([vv, l]) => `<option value="${vv}"${(plan.mpMode || "normal") === vv ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <p class="note">몬스터파크는 지금 레벨에서 가장 많이 주는 ${esc(nm(D, mpKey))} 기준 1판 ${esc(p4(mpBest))}</p></section>
      <h3>주간 숙제 <span class="when">하루 평균(÷7)으로 나눠 더해요</span></h3>
      <section class="card"><div class="xp-qs">${C.EPIC.map(epicSel).join("")}</div>
      <label class="xp-chk"><input type="checkbox" data-xpo="mpx"${plan.mpx ? " checked" : ""}> 익스트림 몬스터파크 <small>${esc(p4(x.mpx))}</small></label>
      <label class="xp-chk"><input type="checkbox" data-xpo="aqw"${plan.aqw ? " checked" : ""}> 아케인리버 주간 퀘스트 <small>${esc(p4(C.AQ.reduce((a, k) => a + ((x.aqw && x.aqw[k]) || 0), 0)))}</small></label>
      <p class="note">에픽 던전 4배·8배는 메이플로드 계산처럼 기본의 5배·9배로 셌어요(공식 확인은 못 했어요)</p></section>`;
    // 사냥·이벤트
    const growHint = nl.perDay > 0 && dayNow ? Math.max(0, nl.perDay - dayNow.total) : null;
    h += `<h3>사냥</h3><section class="card"><div class="calc"><label>사냥 1시간에 오르는 %<input type="number" min="0" step="0.01" inputmode="decimal" data-xpn="huntPct" value="${esc(plan.huntPct || "")}" placeholder="입력"></label>
      <label>하루 사냥 시간<input type="number" min="0" max="24" step="0.5" inputmode="decimal" data-xpn="huntH" value="${esc(plan.huntH || "")}"></label>
      <label>추가 경험치 %<input type="number" min="0" step="1" inputmode="decimal" data-xpn="addPct" value="${esc(plan.addPct || "")}" placeholder="0"></label></div>
      ${growHint != null ? `<p class="note">성장 기록으로 보면 숙제 말고 하루 +${esc(growHint.toFixed(2))}%쯤 더 올랐어요. 사냥 시간으로 나눠 넣으면 돼요 <button class="mini" data-xpfill="${esc(growHint.toFixed(4))}">기록으로 채우기(하루 1시간으로)</button></p>` : ""}
      <p class="note">사냥 %는 지금 레벨 기준이라 레벨이 오르면 필요한 경험치만큼 줄여 셌어요. 추가 경험치 %는 사냥에만 곱했어요. 다른 경험치 효과와 더하는지 곱하는지는 확인하지 못했어요</p></section>`;
    const evs = C.liveEvents(D.events, today);
    h += `<details class="fold"${pf.burn.on ? " open" : ""}><summary>버닝·이벤트</summary><div>
      <label class="xp-chk"><input type="checkbox" data-xpb="on"${pf.burn.on ? " checked" : ""}> 버닝 비욘드: 260~284레벨에서 레벨이 오를 때 1레벨 더</label>
      <div class="calc"><label>버닝 끝나는 날<input type="date" data-xpb="end" value="${esc(pf.burn.end || "")}"></label></div>
      <p class="note">끝나는 날이 지나면 저절로 빼고 셌어요. 하이퍼 버닝(200~260)은 이 계산 범위(260 이상) 밖이에요</p>
      ${evs.length ? `<ul class="plain">${evs.map((e) => `<li>${esc(e.name)} · ${esc(e.start || "")}~${esc(e.end || "")}</li>`).join("")}</ul>` : `<p class="note">지금 수치 파일에 들어 있는 경험치 이벤트는 없어요</p>`}</div></details>`;
    // 한 번에 오르는 양
    const runsTo = (fn) => { const n1 = C.expRuns(D, start, L + 1, fn), nt = T > L + 1 ? C.expRuns(D, start, T, fn) : n1; return [n1, nt]; };
    const row = (label, val, fn, unit) => { if (!(val > 0)) return ""; const [n1, nt] = runsTo(fn); return `<tr><td>${esc(label)}</td><td class="n">${esc(p4(val))}</td><td class="n">${n1 == null ? dash : esc(n1.toLocaleString("ko-KR")) + unit}</td><td class="n">${nt == null ? dash : esc(nt.toLocaleString("ko-KR")) + unit}</td></tr>`; };
    const head = `<th>콘텐츠</th><th class="n">1번</th><th class="n">다음 레벨까지</th><th class="n">${T}까지</th>`;
    const em = (D.mult && D.mult.epic) || {};
    const often = [
      dayNow && dayNow.parts.quest > 0 ? row("고른 일일 퀘스트 전부(하루)", dayNow.parts.quest, (y, lv) => { const q = C.expDay(D, lv, Object.assign({}, homePlan, { mpRuns: 0, epic: {}, mpx: false, aqw: false })); return q ? q.parts.quest : 0; }, "일") : "",
      row(`몬스터파크 1판(${nm(D, mpKey)})`, mpBest, (y) => Math.max(0, ...Object.values(y.mp || {}).filter((n) => n > 0)), "판"),
      ...C.EPIC.map((k) => row(`에픽 던전 ${nm(D, k)} (1배)`, x.epic && x.epic[k], (y) => y.epic && y.epic[k], "주")),
      row("익스트림 몬스터파크", x.mpx, (y) => y.mpx, "주"),
    ].join("");
    const el = x.elixir || {}, ELX = [["e249", "성장의 비약 1 (200~249)"], ["e259", "성장의 비약 2 (200~259)"], ["e269", "성장의 비약 3 (200~269)"], ["e279", "태풍 성장의 비약 (200~279)"], ["e284", "극한 성장의 비약 (200~284)"]];
    const coupon = [["coupon", "경험치 쿠폰"], ["upper", "상급 경험치 쿠폰"], ["personal", "개인 경험치 쿠폰"]];
    const rest = [
      ...ELX.map(([k, l]) => row(l, el[k], (y) => y.elixir && y.elixir[k], "개")),
      ...coupon.map(([k, l]) => row(`${l} 1000장`, x[k] && x[k][1000], (y) => y[k] && y[k][1000], "번")),
      row("VIP 사우나 1시간", x.sauna, (y) => y.sauna, "시간"), row("MVP 리조트 1시간", x.resort, (y) => y.resort, "시간"),
      row("블루베리", x.berry && x.berry.blue, (y) => y.berry && y.berry.blue, "개"), row("기계 베리", x.berry && x.berry.mech, (y) => y.berry && y.berry.mech, "개"), row("크림슨 베리", x.berry && x.berry.crimson, (y) => y.berry && y.berry.crimson, "개"),
      ...Object.entries(x.punch || {}).map(([k, val]) => row(`펀치킹 ${k}점`, val, (y) => y.punch && y.punch[k], "주")),
    ].join("");
    h += `<h3>한 번에 오르는 양 <span class="when">레벨 ${esc(L)} 기준</span></h3>` + tbl(head, often) +
      `<details class="fold"><summary>비약·쿠폰·사우나·베리 더 보기</summary><div>${tbl(head, rest)}</div></details>`;
    // 값 직접 입력(수치 파일에 없는 것)
    const gold = pf.custom.golden;
    h += `<details class="fold"><summary>값 직접 입력</summary><div><p class="note">메이플로드에도 값이 없는 항목이에요. 넣은 값은 이 기기에만 저장돼요</p>
      <div class="calc"><label>골든 베리 1개 (% · 지금 레벨)<input type="number" min="0" step="0.0001" inputmode="decimal" data-xpc="golden" value="${esc(gold || "")}" placeholder="값 직접 입력"></label></div>
      ${gold > 0 ? (() => { const n = C.expRuns(D, start, L + 1, (y, lv) => { const r = C.reqRatio(D, L, lv); return r == null ? 0 : gold * r; }); return `<p>다음 레벨까지 골든 베리 <b>${n == null ? "–" : esc(n.toLocaleString("ko-KR"))}개</b></p>`; })() : ""}</div></details>`;
    h += `<p class="note">콘텐츠 경험치 수치: 메이플로드 경험치 계산기 (운영자 허락을 받아 사용, ${esc(D.fetched || "")} 받음). 넥슨 공식 값이 생기면 그 값을 먼저 써요. 300레벨 이상과 260레벨 아래는 아직 계산하지 않아요</p>`;
    return h;
  }

  function expChange(t) {
    const c = selChar(); const D = state.expData; if (!c || !D || D.failed) return;
    const p = expPrefs(c, D), ds = t.dataset || {};
    if (t.id === "xp-target") p.target = Number(t.value);
    else if (ds.xpq) { const [g, k] = ds.xpq.split(":"); const list = new Set(p.plan[g] || []); if (t.checked) list.add(k); else list.delete(k); p.plan[g] = [...list]; }
    else if (ds.xpe) { p.plan.epic = Object.assign({}, p.plan.epic); if (t.value) p.plan.epic[ds.xpe] = t.value; else delete p.plan.epic[ds.xpe]; }
    else if (ds.xpo) p.plan[ds.xpo] = t.checked;
    else if (ds.xpn) { const n = Number(t.value); p.plan[ds.xpn] = n > 0 ? n : 0; }
    else if (ds.xps) p.plan[ds.xps] = t.value;
    else if (ds.xpb) { p.burn = Object.assign({}, p.burn); p.burn[ds.xpb] = ds.xpb === "on" ? t.checked : t.value; }
    else if (ds.xpc) { const n = Number(t.value); p.custom = Object.assign({}, p.custom); if (n > 0) p.custom[ds.xpc] = n; else delete p.custom[ds.xpc]; }
    saveExpPrefs(c, p); render();
  }

  // ---------- 7. 공지·이벤트 ----------
  function renderNews() {
    const n = state.data.notices; const d = n && n.data;
    const sun = state.data.sunday;
    let h = SUN.card(sun, Date.now(), { esc, when: when(sun, H.notice), stale: !sun || sun.ok === false || C.freshness(sun.fetchedAt, H.notice).state === "old" });
    h += `<h3 style="margin-top:0">진행 중인 이벤트 ${when(n, H.notice)}</h3>`;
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
      else if (ba.dataset.bact === "reset") { store.del(LS.board); }
      render(); return;
    }
    const xf = e.target.closest("[data-xpfill]");
    if (xf && state.data) { const c = selChar(); if (c && state.expData) { const p = expPrefs(c, state.expData); p.plan.huntPct = Number(xf.dataset.xpfill); p.plan.huntH = 1; saveExpPrefs(c, p); render(); } return; }
    const sb = e.target.closest("[data-sub]");
    if (sb && state.data) { state.sub = sb.dataset.sub; render(); return; }
    const lg = e.target.closest("[data-log]");
    if (lg && state.data) { store.set(LS2.log, lg.dataset.log); render(); return; }
    const go = e.target.closest("[data-go]");
    if (go && state.data) { state.tab = go.dataset.go; render(); window.scrollTo({ top: 0 }); return; }
    const pick = e.target.closest("[data-pick]");
    if (pick && state.data) { state.sel = pick.dataset.pick; state.slot = null; render(); window.scrollTo({ top: 0 }); return; }
    const slot = e.target.closest("button[data-slot]");
    if (slot && state.data) {
      const c = selChar(); const eq = c && c.equip && c.equip.data; const i = Number(slot.dataset.slot);
      state.slot = state.slot === i ? null : i;
      for (const b of document.querySelectorAll("button[data-slot]")) b.classList.toggle("sel", Number(b.dataset.slot) === state.slot);
      const box = $("#eq-detail"); if (box && eq) box.innerHTML = equipDetail(eq[state.slot], c);
      if (box && state.slot != null && window.innerWidth < 760) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    const row = e.target.closest("tr[data-sel]");
    if (row && state.data) { state.sel = row.dataset.sel; state.slot = null; render(); }
  });
  document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d.dataset && "unreg" in d.dataset) { store.set(LS2.unreg, d.open ? "1" : "0"); return; }
    if (!d.dataset || !d.dataset.mc) return;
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
    if (e.target.id === "nx-budget") {
      const n = Number(e.target.value);
      if (n > 0) store.set(LS.budget, String(n)); else store.del(LS.budget);
      render(); return;
    }
    if (e.target.id === "sp-def" || e.target.id === "sp-def-c") {
      const p = specPrefs();
      if (e.target.value === "custom") { $("#sp-def-c-wrap").hidden = false; $("#sp-def-c").focus(); return; }
      const n = Number(e.target.value); if (n >= 0 && n <= 1000) { p.def = n || 0.0001; saveSpecPrefs(p); render(); }
      return;
    }
    if (e.target.dataset && e.target.dataset.lsize) {
      const p = specPrefs(); const n = Number(e.target.value);
      if (n > 0) p.sizes[e.target.dataset.lsize] = n; else delete p.sizes[e.target.dataset.lsize];
      saveSpecPrefs(p); render(); return;
    }
    if (e.target.id === "b-sel") { state.bSel = e.target.value; render(); return; }
    if (e.target.id === "xp-target" || (e.target.dataset && (e.target.dataset.xpq || e.target.dataset.xpe || e.target.dataset.xpo || e.target.dataset.xpn || e.target.dataset.xps || e.target.dataset.xpb || e.target.dataset.xpc))) { expChange(e.target); return; }
    if (e.target.id === "sp-n") store.set("maplebook.sp.n", e.target.value);
    if (/^sp-/.test(e.target.id || "")) updateSplit();
  });
  document.addEventListener("input", (e) => { if (/^sp-/.test(e.target.id || "")) updateSplit(); });
  // 그래프: 손가락·마우스가 있는 날의 값을 보여 준다
  function chartTip(e) {
    const r = e.target.closest && e.target.closest("rect.hit"); if (!r) return;
    const fig = r.closest("figure.chart"); const tip = fig.querySelector(".tip"); const cross = fig.querySelector("line.cross");
    tip.textContent = r.dataset.tip; tip.hidden = false;
    const svg = fig.querySelector("svg"); const k = svg.getBoundingClientRect().width / Number(svg.dataset.w || 640);
    const x = Number(r.dataset.x);
    tip.style.left = Math.max(0, Math.min(svg.getBoundingClientRect().width - tip.offsetWidth, x * k - tip.offsetWidth / 2)) + "px";
    cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.hidden = false;
  }
  document.addEventListener("pointerover", chartTip);
  document.addEventListener("pointerdown", chartTip);
  document.addEventListener("pointerout", (e) => { const f = e.target.closest && e.target.closest("figure.chart"); if (f && !f.contains(e.relatedTarget)) { f.querySelector(".tip").hidden = true; f.querySelector("line.cross").hidden = true; } });
  $("#btn-reload").addEventListener("click", () => { status(""); start(); });
  $("#btn-forget").addEventListener("click", () => {
    if (!confirm("이 기기에 저장된 열쇠와 설정(파티 인원 등)을 지울까요? 다시 보려면 개인 링크가 필요해요.")) return;
    store.clear(); linkKey = null; state.data = null; $("#app").hidden = true; $("#btn-forget").hidden = true; $("#btn-reload").hidden = true; $("#intro").hidden = false;
    status("이 기기에서 지웠어요."); showOpenHelp();
  });
  window.addEventListener("hashchange", () => {
    if (C.keyFromHash(location.hash)) { start(); return; }
    // 이미 열린 화면에서 캐릭터·탭만 바뀌면 자료를 다시 받지 않고 바로 옮긴다
    const nav = C.navFromHash(location.hash); if (!nav) return;
    history.replaceState(null, "", location.pathname + location.search);
    if (nav.c) { state.sel = nav.c; state.slot = null; } if (nav.t) state.tab = nav.t;
    if (state.data) { render(); window.scrollTo({ top: 0 }); } else start();
  });
  start();
})();
