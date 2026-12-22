// 메이플 참고서 화면. 잠긴 자료(book-data 가지)를 링크 # 뒤의 열쇠로 이 브라우저 안에서만 풀어 보여준다.
(function () {
  "use strict";
  const C = window.BookCalc;
  const OWNER = "kdw31313-dev", REPO = "maple-timer", BR = "book-data", FILE = "book.enc.json";
  const LS = { key: "maplebook.k", party: "maplebook.party", ui: "maplebook.ui" };
  const H = { hourly: 4.5, daily: 30, auction: 13, notice: 8 };
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dash = '<span class="dim" title="자료 없음">–</span>';
  const v = (x) => (x == null || x === "" ? dash : esc(x));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, val) { try { localStorage.setItem(k, val); } catch {} },
    clear() { try { Object.keys(localStorage).filter((k) => k.startsWith("maplebook.")).forEach((k) => localStorage.removeItem(k)); } catch {} },
  };
  const state = { data: null, prices: null, sel: null, tab: "char", party: {} };
  try { state.party = JSON.parse(store.get(LS.party) || "{}") || {}; } catch { state.party = {}; }
  try { const u = JSON.parse(store.get(LS.ui) || "{}"); if (u.tab) state.tab = u.tab; if (u.sel) state.sel = u.sel; } catch {}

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
    status("자료를 불러오는 중…");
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
    if (!sec) return `<span class="badge none">자료 없음</span>`;
    const at = sec.fetchedAt || sec.at;
    const f = C.freshness(at, hours);
    let s = at ? `<span class="when">${label || "기준"} ${esc(C.kstText(at))} · ${esc(C.agoText(f.ago))}</span>` : "";
    if (sec.ok === false) s += ` <span class="badge fail" title="${esc(sec.error || "")}">${sec.data ? "이번 조회 실패 · 직전 자료" : "조회 실패"}</span>`;
    if (f.state === "old") s += ` <span class="badge old">오래된 자료</span>`;
    if (!at && sec.ok !== false) s += `<span class="badge none">자료 없음</span>`;
    return s;
  }
  const chars = () => (state.data && state.data.chars) || [];
  const nameOf = (c) => (c.basic && c.basic.data && c.basic.data.name) || c.listName || "이름 없음";
  const levelOf = (c) => (c.basic && c.basic.data && c.basic.data.level) || c.listLevel;
  const worldOf = (c) => (c.basic && c.basic.data && c.basic.data.world) || c.listWorld;
  const selChar = () => chars().find((c) => c.id === state.sel) || chars().find((c) => c.main) || chars()[0];
  const tbl = (head, rows) => `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows || `<tr><td colspan="9" class="dim">자료 없음</td></tr>`}</tbody></table></div>`;

  function render() {
    const d = state.data;
    $("#app").hidden = false; $("#intro").hidden = true;
    const sel = $("#char-select");
    const cur = selChar();
    state.sel = cur && cur.id;
    sel.innerHTML = chars().map((c) => `<option value="${esc(c.id)}"${c.id === state.sel ? " selected" : ""}>${esc(nameOf(c))} · ${esc(worldOf(c))} ${esc(levelOf(c))}${c.main ? " ★" : ""}</option>`).join("");
    const g = C.freshness(d.generatedAt, H.hourly);
    $("#stamp").innerHTML = `자료 만든 시각 ${esc(C.kstText(d.generatedAt) || "–")} (${esc(C.agoText(g.ago))})${g.state === "old" ? ' <span class="badge old">오래된 자료</span>' : ""}`;
    if (g.state === "old") status("자료가 오래됐어요. 내 PC가 꺼져 있거나 갱신이 멈췄을 수 있어요.", "warn");
    for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.tab === state.tab);
    for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "tab-" + state.tab;
    const fn = { char: renderChar, todo: renderTodo, money: renderMoney, auction: renderAuction, log: renderLog, news: renderNews }[state.tab];
    $("#tab-" + state.tab).innerHTML = fn ? fn() : "";
    if (state.tab === "money") updateSplit();
    store.set(LS.ui, JSON.stringify({ tab: state.tab, sel: state.sel }));
  }

  // ---------- 1. 내 캐릭터 ----------
  function renderChar() {
    const c = selChar(); if (!c) return `<p class="dim">고를 캐릭터가 없어요.</p>`;
    const b = c.basic && c.basic.data;
    const exp = b && b.expRate != null ? b.expRate : null;
    let h = `<h2>${esc(nameOf(c))} ${c.main ? '<span class="badge main">기본 캐릭터</span>' : ""} ${when(c.basic, c.main ? H.hourly : H.daily)}</h2>`;
    h += `<div class="hero">${b && b.image ? `<img src="${esc(b.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : ""}<div>
      <div class="big">레벨 ${v(levelOf(c))} <span class="muted">· ${exp == null ? dash : esc(exp.toFixed(3)) + "%"}</span></div>
      <div class="exp"><i style="width:${exp == null ? 0 : Math.min(100, exp)}%"></i></div>
      <div class="meta">${v(worldOf(c))} · ${v((b && b.cls) || c.listClass)}${b && b.guild ? " · 길드 " + esc(b.guild) : ""}</div></div></div>`;
    const st = c.stat && c.stat.data;
    const map = new Map(st || []);
    const pw = map.get("전투력");
    h += `<h3>능력치 ${when(c.stat, H.daily)}</h3>`;
    if (!st) h += `<p class="dim">자료 없음</p>`;
    else {
      h += `<div class="sum"><div><span>전투력</span><b>${v(C.power(pw))}</b></div><div><span>최대 스탯공격력</span><b>${v(C.power(map.get("최대 스탯공격력")))}</b></div></div>`;
      h += `<div class="kv">${st.filter(([k]) => k !== "전투력" && k !== "최대 스탯공격력").map(([k, val]) => `<div><span>${esc(C.korStat(k).replace(" (%)", ""))}</span><b>${v(val == null ? null : Number(val).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + (/데미지|무시|확률|드롭|획득|감소/.test(k) ? "%" : ""))}</b></div>`).join("")}</div>`;
    }
    const u = c.union && c.union.data;
    h += `<h3>유니온 ${when(c.union, H.daily)}</h3>`;
    h += !u ? `<p class="dim">자료 없음</p>` : u.empty ? `<p class="dim">자료 없음 (넥슨에서 이 월드 유니온 값을 주지 않았어요)</p>`
      : `<div class="kv"><div><span>유니온 레벨</span><b>${v(u.level && u.level.toLocaleString("ko-KR"))}</b></div><div><span>등급</span><b>${v(u.grade)}</b></div><div><span>아티팩트 레벨</span><b>${v(u.artifactLevel)}</b></div></div>`;
    const eq = c.equip && c.equip.data;
    h += `<h3>장비 ${when(c.equip, H.daily)}</h3>`;
    const line = (g, ls, tag) => (g ? `<div><b class="g-${esc(g)}">${tag || ""}${esc(g)}</b></div>${ls.map((x) => `<div class="lines nw">${esc(C.korStat(x))}</div>`).join("")}` : "");
    h += tbl(`<th>부위 · 아이템</th><th>잠재능력</th><th class="hide-s">에디셔널</th>`,
      (eq || []).map((e) => `<tr><td><b>${esc(e.name)}</b><div class="lines">${esc(e.slot)}${e.star ? ` · <span class="g-유니크">★${esc(e.star)}</span>` : ""}${e.scroll ? ` · 주문서 ${esc(e.scroll)}` : ""}</div></td><td>${line(e.pot, e.potLines) || dash}<div class="show-s">${line(e.add, e.addLines, "에디 ")}</div></td><td class="hide-s">${line(e.add, e.addLines) || dash}</td></tr>`).join(""));
    return h;
  }

  // ---------- 2. 숙제·보스 ----------
  function chipList(items) {
    if (!items.length) return `<span class="dim">스케줄러에 등록한 것이 없어요</span>`;
    const label = { done: "끝", left: "진행 중", none: "확인 불가", off: "아직 안 함 또는 기타" };
    return items.map((t) => `<span class="chip ${t.state === "off" ? "none" : esc(t.state)}" title="${esc(label[t.state])}">${t.state === "done" ? "✓ " : ""}${esc(String(t.name).replace(/^\[[^\]]+\]\s*/, ""))}${t.type === "contents" && t.max ? ` ${esc(t.now)}/${esc(t.max)}` : ""}</span>`).join("");
  }
  function renderTodo() {
    let h = `<h2>캐릭터별 이번 주 현황</h2>`;
    h += tbl(`<th>캐릭터</th><th class="n">레벨</th><th class="n">일일 끝</th><th class="n">주간 끝</th><th class="n">주간 보스</th><th class="hide-s">기준</th>`,
      chars().map((c) => {
        const hw = C.homework(c.sched && c.sched.data);
        const cell = (s) => (!s ? dash : s.items.length ? `<b class="${s.done === s.items.length ? "good" : ""}">${s.done}</b><span class="dim"> / ${s.items.length}</span>${s.left ? `<div class="lines up">진행 중 ${s.left}</div>` : ""}` : '<span class="dim">미등록</span>');
        const boss = hw && hw.boss.limit != null ? `${hw.boss.clear}/${hw.boss.limit}` : null;
        return `<tr data-sel="${esc(c.id)}"><td>${esc(nameOf(c))}${c.main ? " ★" : ""}<div class="lines">${esc(worldOf(c))}</div></td><td class="n">${v(levelOf(c))}</td><td class="n">${cell(hw && hw.daily)}</td><td class="n">${cell(hw && hw.weekly)}</td><td class="n">${v(boss)}</td><td class="hide-s">${when(c.sched, H.hourly, "")}</td></tr>`;
      }).join(""));
    h += `<p class="note">'끝낸 수 / 등록 수'예요. 게임 스케줄러에 등록한 퀘스트·콘텐츠만 셉니다. 회색은 아직 끝내지 않았거나 넥슨이 진행 상태를 '기타'로 준 것이에요. 일일은 매일 0시, 주간은 목요일 0시에 새로 시작해요.</p>`;
    const c = selChar(); if (!c) return h;
    const hw = C.homework(c.sched && c.sched.data);
    h += `<h3>${esc(nameOf(c))} 자세히 ${when(c.sched, H.hourly)}</h3>`;
    if (!hw) return h + `<p class="dim">자료 없음</p>`;
    h += `<p><b>일일</b> 끝 ${hw.daily.done} / ${hw.daily.items.length}${hw.daily.left ? ` · 진행 중 ${hw.daily.left}` : ""}</p><div>${chipList(hw.daily.items)}</div>`;
    h += `<p style="margin-top:6px"><b>주간</b> 끝 ${hw.weekly.done} / ${hw.weekly.items.length}${hw.weekly.left ? ` · 진행 중 ${hw.weekly.left}` : ""}</p><div>${chipList(hw.weekly.items)}</div>`;
    const brow = (b) => `<tr class="${b.done ? "done" : "left"}"><td>${esc(b.name)}</td><td>${esc(b.diffName)}</td><td>${b.done ? "✓ 처치" : "남음"}</td><td class="hide-s">${b.reg ? "등록" : '<span class="dim">미등록</span>'}</td></tr>`;
    h += `<h3>주간 보스 ${hw.boss.limit != null ? `<span class="when">처치 ${esc(hw.boss.clear)} / 제한 ${esc(hw.boss.limit)}</span>` : ""}</h3>`;
    h += tbl(`<th>보스</th><th>난이도</th><th>상태</th><th class="hide-s">스케줄러</th>`, hw.boss.weekly.sort((a, b) => b.done - a.done || a.order - b.order).map(brow).join(""));
    if (hw.boss.monthly.length) h += `<h3>월간 보스</h3>` + tbl(`<th>보스</th><th>난이도</th><th>상태</th><th class="hide-s">스케줄러</th>`, hw.boss.monthly.map(brow).join(""));
    if (hw.boss.daily.length) h += `<h3>일간 보스 (오늘)</h3>` + tbl(`<th>보스</th><th>난이도</th><th>상태</th><th class="hide-s">스케줄러</th>`, hw.boss.daily.map(brow).join(""));
    return h;
  }

  // ---------- 3. 보스 수익 ----------
  function renderMoney() {
    const P = state.prices;
    const list = chars().map((c) => ({ id: c.id, world: worldOf(c), sched: c.sched }));
    const r = C.bossIncome(list, P, state.party);
    let h = `<h2>이번 주 보스 수익</h2>`;
    if (!P) h += `<p class="status err">결정 가격 파일을 불러오지 못해 모두 가격 미확인으로 보여요.</p>`;
    h += `<div class="sum"><div><span>주간 보스 합계(내 몫)</span><b>${v(C.meso(r.total))}</b></div><div><span>월간 보스(내 몫)</span><b>${r.monthly ? v(C.meso(r.monthly)) : dash}</b></div><div><span>가격 미확인</span><b>${r.unknown}건</b></div><div><span>주간 결정 개수</span><b>${r.groups.normal + r.groups.challengers}개</b></div></div>`;
    if (r.unknown) h += `<p class="note">가격 미확인 보스는 합계에 넣지 않았어요(추정하지 않음).</p>`;
    if (r.limit) {
      const warn = (r.over.normal || r.over.challengers) ? ' <b class="up">판매 제한을 넘었어요</b>' : "";
      h += `<p class="note">판매 제한: 메이플 아이디당 1주 ${r.limit}개 (챌린저스·스페셜 월드는 따로 계산) · 지금 일반 월드 ${r.groups.normal}개, 챌린저스 ${r.groups.challengers}개${warn}</p>`;
    }
    for (const pc of r.perChar) {
      const c = chars().find((x) => x.id === pc.id);
      if (pc.missing) { h += `<h3>${esc(nameOf(c))} <span class="badge none">자료 없음</span></h3>`; continue; }
      if (!pc.rows.length) continue;
      h += `<h3>${esc(nameOf(c))} <span class="when">${esc(worldOf(c))} · 합계 ${esc(C.meso(pc.total) || "–")}</span> ${when(c.sched, H.hourly)}</h3>`;
      h += tbl(`<th>보스</th><th>난이도</th><th class="n">결정 가격</th><th class="n">인원</th><th class="n">내 몫</th>`,
        pc.rows.map((b) => `<tr><td>${esc(b.name)}${b.cycle === "bossMonthly" ? ' <span class="dim">(월간)</span>' : ""}</td><td>${esc(b.diffName)}</td><td class="n">${b.price == null ? `<span class="badge none">${esc(b.why)}</span>` : esc(C.meso(b.price))}</td><td class="n"><input class="party" type="number" min="1" max="6" inputmode="numeric" data-party="${esc(b.key)}" value="${b.party}" aria-label="파티 인원"></td><td class="n">${b.share == null ? dash : esc(C.meso(b.share))}</td></tr>`).join(""));
    }
    if (!r.perChar.some((x) => x.rows && x.rows.length)) h += `<p class="dim">이번 주에 처치한 주간·월간 보스가 아직 없어요(또는 자료 없음).</p>`;
    h += `<p class="note">파티 인원은 이 기기에만 저장돼요. 결정 가격은 공식 공지 기준이고, 처치한 때의 가격으로 팔려요.</p>`;
    if (P) {
      const s = Object.values(P.sources || {}).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)} (${esc(x.posted)})</a>`).join(" · ");
      h += `<p class="note">가격 출처: 넥슨 공식 업데이트 안내 ${s} · 확인한 날 ${esc(P.checkedAt)}${P.saleLimit ? ` · 판매 제한 출처 <a href="${esc(P.saleLimit.src.url)}" target="_blank" rel="noopener noreferrer">${esc(P.saleLimit.src.title)} (${esc(P.saleLimit.src.posted)})</a>` : ""}</p>`;
    }
    h += `<h3>분배금 계산기</h3>
      <div class="calc"><label>판매 후 받은 돈(메소)<input type="text" inputmode="numeric" id="sp-net" placeholder="예: 600000000" value="${esc(state.spNet || "")}"></label>
      <label>인원<input type="number" id="sp-n" min="2" max="6" value="${esc(store.get("maplebook.sp.n") || 6)}"></label>
      <label>수수료<select id="sp-fee"><option value="0.05">5%</option><option value="0.03"${state.spFee === "0.03" ? " selected" : ""}>3%</option></select></label></div>
      <div id="sp-out" class="sum"></div>
      <p class="note">올릴 금액 = 받은 돈 ÷ (인원 − 수수료율). 파티원이 이 금액으로 아이템을 올리면 내가 사서 나눠 줘요.</p>`;
    return h;
  }
  function updateSplit() {
    state.spNet = String(($("#sp-net") || {}).value || "");
    const net = Number(state.spNet.replace(/[^\d]/g, ""));
    state.spFee = String(($("#sp-fee") || {}).value || "0.05");
    const n = Number(($("#sp-n") || {}).value), f = Number(state.spFee);
    const out = $("#sp-out"); if (!out) return;
    const r = C.splitUpload(net, n, f);
    out.innerHTML = !r ? `<div><span>결과</span><b class="dim">금액과 인원(2~6)을 넣어 주세요</b></div>`
      : `<div><span>올릴 금액(1명당)</span><b>${esc(r.upload.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.upload))}</span></div><div><span>파티원 1명이 받는 돈</span><b>${esc(r.each.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.each))}</span></div><div><span>내게 남는 돈</span><b>${esc(r.leaderKeeps.toLocaleString("ko-KR"))}</b><span>${esc(C.meso(r.leaderKeeps))}</span></div>`;
  }

  // ---------- 4. 옥션 시세 ----------
  function renderAuction() {
    const a = state.data.auction;
    if (!a || a.error || !a.rows) return `<h2>옥션 시세</h2><p class="dim">옥션 감시 자료를 읽지 못했어요.</p>`;
    let h = `<h2>옥션 시세 <span class="when">감시 ${a.rows.length}개 · 조회 ${esc(C.kstText(a.oldest) || "–")}~${esc(C.kstText(a.newest) || "–")}</span>${C.freshness(a.newest, H.auction).state === "old" ? ' <span class="badge old">오래된 자료</span>' : ""}</h2>`;
    const fee = Math.round((a.fee || 0) * 100);
    h += tbl(`<th>항목</th><th class="n">최저가(실제 부담)</th><th class="n">추천 매수가</th><th class="n hide-s">30일 중앙</th><th class="n hide-s">매물</th><th class="n">조회</th>`,
      a.rows.map((r) => {
        const hit = r.best != null && r.rec != null && !r.listingOnly && r.best <= r.rec;
        const old = C.freshness(r.at, H.auction).state === "old";
        const where = r.same != null && r.best === r.same ? "같은 서버" : r.other != null ? `다른 서버 +${fee}%` : "";
        return `<tr class="${hit ? "hit" : ""}"><td>${esc(r.label)}<div class="lines">${esc(r.name)} · ${esc(C.korStat(r.spec || ""))}</div></td>
          <td class="n">${r.ok === false ? '<span class="badge fail">조회 실패</span>' : r.best == null ? (r.count === 0 ? '<span class="dim">매물 없음</span>' : dash) : `<b>${esc(C.meso(r.best))}</b><div class="lines">${esc(where)}</div>`}</td>
          <td class="n">${v(C.meso(r.rec))}${r.rec != null && !r.recFixed ? '<div class="lines">30일 하위 15%</div>' : ""}${hit ? '<div class="good lines">추천가 이하</div>' : ""}</td>
          <td class="n hide-s">${v(C.meso(r.p50))}${r.soldAsOf ? `<div class="lines">${esc(r.soldAsOf.slice(5).replace("-", "/"))} 기준</div>` : ""}</td>
          <td class="n hide-s">${v(r.count)}</td><td class="n">${v(C.kstText(r.at))}${old ? '<div><span class="badge old">오래됨</span></div>' : ""}</td></tr>`;
      }).join(""));
    h += `<p class="note">다른 서버 매물은 표시 가격에 ${fee}%를 더해 비교해요. 초록 줄은 추천 매수가 이하예요. 이 화면은 내 PC 옥션 감시 결과를 그대로 옮긴 것이라 새로 검색하지 않아요.</p>`;
    const s = a.sales;
    h += `<h3>내 판매 현황 ${s && s.at ? `<span class="when">기준 ${esc(C.kstText(s.at))}</span>${C.freshness(s.at, H.auction).state === "old" ? ' <span class="badge old">오래된 자료</span>' : ""}` : ""}</h3>`;
    if (!s) return h + `<p class="dim">자료 없음</p>`;
    h += `<p><b>판매 중</b> ${s.listing.length}건</p>` + tbl(`<th>아이템</th><th class="n">가격</th><th class="n">개수</th><th class="n">끝나는 때</th>`,
      s.listing.map((x) => `<tr><td>${esc(x.name)}${x.star ? ` ★${esc(x.star)}` : ""}</td><td class="n">${v(C.meso(x.price))}</td><td class="n">${v(x.count)}</td><td class="n">${v(C.kstText(x.endAt))}</td></tr>`).join("") || `<tr><td colspan="4" class="dim">판매 중인 것이 없어요</td></tr>`);
    h += `<p style="margin-top:6px"><b>팔렸지만 대금을 안 받은 것</b> ${s.unpaid.length}건</p>` + tbl(`<th>아이템</th><th class="n">가격</th><th class="n">개수</th><th class="n">팔린 때</th>`,
      s.unpaid.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${v(C.meso(x.price))}</td><td class="n">${v(x.count)}</td><td class="n">${v(C.kstText(x.doneAt))}</td></tr>`).join("") || `<tr><td colspan="4" class="dim">없어요</td></tr>`);
    return h;
  }

  // ---------- 5. 큐브·스타포스 ----------
  function renderLog() {
    const hs = state.data.history || {};
    let h = `<h2>큐브 사용 기록 ${when(hs.cube, H.hourly)}</h2>`;
    const cube = (hs.cube && hs.cube.data) || null;
    const opt = (arr) => arr.map((o) => `<div class="lines">${esc(C.korStat(o))}</div>`).join("");
    h += cube == null ? `<p class="dim">자료 없음</p>` : tbl(`<th>아이템 · 때</th><th>결과 · 바뀐 잠재능력</th>`,
      cube.slice(0, 60).map((x) => `<tr><td><b>${esc(x.item)}</b><div class="lines">${esc(C.kstText(x.at) || "")} · ${esc(x.who || "")}</div><div class="lines">${esc(x.type)}</div></td><td><span class="nw">${esc(x.result)}${x.grade ? ` <b class="g-${esc(x.grade)}">${esc(x.grade)}</b>` : ""}</span>${opt(x.after.length ? x.after : x.afterAdd)}</td></tr>`).join("") || `<tr><td colspan="2" class="dim">최근 14일 기록 없음</td></tr>`);
    const pot = (hs.potential && hs.potential.data) || null;
    h += `<h3>잠재능력 재설정(메소) ${when(hs.potential, H.hourly)}</h3>`;
    h += pot == null ? `<p class="dim">자료 없음</p>` : pot.length ? tbl(`<th>아이템 · 때</th><th>결과 · 바뀐 잠재능력</th>`,
      pot.slice(0, 40).map((x) => `<tr><td><b>${esc(x.item)}</b><div class="lines">${esc(C.kstText(x.at) || "")} · ${esc(x.who || "")}</div></td><td><span class="nw">${esc(x.result)}${x.grade ? ` <b class="g-${esc(x.grade)}">${esc(x.grade)}</b>` : ""}</span>${opt(x.after.length ? x.after : x.afterAdd)}</td></tr>`).join("")) : `<p class="dim">최근 14일 기록 없음</p>`;
    const sf = (hs.starforce && hs.starforce.data) || null;
    h += `<h3>스타포스 강화 기록 ${when(hs.starforce, H.hourly)}</h3>`;
    h += sf == null ? `<p class="dim">자료 없음</p>` : sf.length ? tbl(`<th>때</th><th>아이템</th><th>결과</th><th class="n">별</th><th class="hide-s">사용</th>`,
      sf.slice(0, 60).map((x) => `<tr><td class="nw">${v(C.kstText(x.at))}</td><td>${esc(x.item)}<div class="lines">${esc(x.who || "")}</div></td><td class="nw ${x.result === "성공" ? "good" : x.result === "파괴" ? "up" : ""}">${esc(x.result)}</td><td class="n">${v(x.before)} → ${v(x.after)}</td><td class="hide-s lines">${esc(x.use || "")}</td></tr>`).join("")) : `<p class="dim">최근 14일 기록 없음</p>`;
    h += `<p class="note">넥슨 기록은 조금 늦게 들어올 수 있어요. 최근 14일만 보관해요.</p>`;
    return h;
  }

  // ---------- 6. 공지·이벤트 ----------
  function renderNews() {
    const n = state.data.notices; const d = n && n.data;
    let h = `<h2>진행 중인 이벤트 ${when(n, H.notice)}</h2>`;
    const now = Date.now();
    const li = (x, right) => `<li>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>` : esc(x.title)}<span>${right}</span></li>`;
    h += !d || !d.events ? `<p class="dim">자료 없음</p>` : `<ul class="news">${d.events.map((x) => {
      const end = Date.parse(x.end); const left = isFinite(end) ? Math.ceil((end - now) / 864e5) : null;
      return li(x, `${esc(C.kstText(x.start) || "").slice(0, 5)} ~ ${esc(C.kstText(x.end) || "").slice(0, 5)}${left != null ? (left < 0 ? " · 끝남" : left <= 3 ? ` · <b class="up">${left}일 남음</b>` : ` · ${left}일 남음`) : ""}`);
    }).join("")}</ul>`;
    h += `<h3>공지사항</h3>`;
    h += !d || !d.notices ? `<p class="dim">자료 없음</p>` : `<ul class="news">${d.notices.map((x) => li(x, esc(C.kstText(x.date) || ""))).join("")}</ul>`;
    return h;
  }

  // ---------- 이벤트 ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest(".tabs button");
    if (t && state.data) { state.tab = t.dataset.tab; render(); window.scrollTo({ top: 0 }); return; }
    const row = e.target.closest("tr[data-sel]");
    if (row && state.data) { state.sel = row.dataset.sel; render(); }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "char-select") { state.sel = e.target.value; render(); }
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
