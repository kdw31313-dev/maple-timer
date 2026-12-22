// 메이플 스카우터 분석 칸. 내 PC가 평소 브라우저로 메이플 스카우터 화면을 읽어 잠가 올린 자료(scouter-data 가지)를
// 참고서와 같은 열쇠로 이 브라우저 안에서만 풀어, '성장' 화면(없으면 '캐릭터' 화면)에 붙인다. 참고서 본체(app.js)와 따로 돈다.
(function () {
  "use strict";
  const C = window.BookCalc;
  if (!C) return;
  const OWNER = "kdw31313-dev", REPO = "maple-timer", BR = "scouter-data", FILE = "scouter.enc.json";
  const SITE = "https://maplescouter.com/ko/";
  const OLD_HOURS = 30; // 하루 두 번 갱신이라 30시간 넘으면 오래됨
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dash = '<span class="dim" title="자료 없음">–</span>';
  const n0 = (x) => (x == null || !Number.isFinite(Number(x)) ? dash : Number(x).toLocaleString("ko-KR"));
  const st = { data: null, err: null, loading: null, open: {} };

  function keyText() { try { return localStorage.getItem("maplebook.k"); } catch { return null; } }
  async function fetchBox() {
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("sdata");
    const urls = local ? [local] : [
      `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BR}/${FILE}?t=${Math.floor(Date.now() / 60000)}`,
      `https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE}?ref=${BR}`,
    ];
    let last;
    for (const u of urls) {
      try {
        const r = await fetch(u, { cache: "no-store", headers: u.includes("api.github.com") ? { Accept: "application/vnd.github.raw+json" } : {} });
        if (r.status === 404) { last = Object.assign(new Error("none"), { none: true }); continue; }
        if (!r.ok) throw new Error("http " + r.status);
        return await r.json();
      } catch (e) { last = e; }
    }
    throw last || new Error("받지 못함");
  }
  async function decrypt(box, k) {
    const raw = C.b64urlToBytes(k);
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const fix = (s) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const out = await crypto.subtle.decrypt({ name: "AES-GCM", iv: C.b64urlToBytes(fix(box.iv)) }, key, C.b64urlToBytes(fix(box.data)));
    return JSON.parse(new TextDecoder().decode(out));
  }
  function load(force) {
    if (st.loading && !force) return st.loading;
    st.err = null;
    st.loading = (async () => {
      const k = keyText();
      if (!k) { st.err = "열쇠 없음"; return; }
      try { st.data = await decrypt(await fetchBox(), k); }
      catch (e) { st.err = e && e.none ? "아직 가져온 자료가 없어요" : e && e.name === "OperationError" ? "열쇠가 맞지 않아요" : "자료를 불러오지 못했어요"; }
    })().then(() => inject(true));
    return st.loading;
  }

  // ---------- 고른 캐릭터 ----------
  function selected() {
    const d = st.data; if (!d || !d.chars) return null;
    const sel = $("#char-select");
    const id = sel && sel.value;
    const txt = sel && sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.split(" · ")[0] : "";
    return d.chars.find((c) => c.id && c.id === id) || d.chars.find((c) => c.name === txt) || null;
  }
  const url = (kind, name) => `${SITE}${kind}?name=${encodeURIComponent(name)}&preset=00000`;
  function when(sec) {
    if (!sec) return `<span class="tag">자료 없음</span>`;
    let s = "";
    if (sec.fetchedAt) { const f = C.freshness(sec.fetchedAt, OLD_HOURS); s += `<span class="when">${esc(C.kstText(sec.fetchedAt))} · ${esc(C.agoText(f.ago))}</span>`; if (f.state === "old") s += ` <span class="tag old">오래된 자료</span>`; }
    if (sec.ok === false) s += ` <span class="tag fail" title="${esc(sec.error || "")}">${sec.data ? "갱신 못 함 · 직전 값" : "갱신 못 함"}</span>`;
    return s;
  }
  const delta = (a, b) => { if (a == null || b == null || a === b) return ""; const d = a - b; return ` <small class="${d > 0 ? "good" : "up"}">${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString("ko-KR")}</small>`; };
  const man = (v) => { if (v == null) return dash; const e = Math.floor(v / 1e8), m = Math.floor((v % 1e8) / 1e4); return esc((e ? e + "억 " : "") + (m ? m.toLocaleString("ko-KR") + "만" : e ? "" : String(v))); };
  const pctBar = (p) => `<span class="sc-bar"><i style="width:${Math.max(0, Math.min(100, Number(p) || 0))}%"></i></span>`;

  // ---------- 칸 그리기 ----------
  function resultHtml(c) {
    const r = c.result, d = r && r.data;
    if (!d) return `<div class="sc-part"><h4>환산 <span>${when(r)}</span></h4><p class="dim">${esc((r && r.error) || "아직 가져온 값이 없어요")}</p></div>`;
    const tr = c.trend || [], prev = tr.length > 1 ? tr[tr.length - 2] : null;
    const figs = `<div class="figs">
      <div class="fig"><span>환산 (보스 방어율 380)</span><b class="sc-num">${n0(d.b380.normal)}</b>${prev ? delta(d.b380.normal, prev.n380) : ""}</div>
      <div class="fig"><span>헥사 환산 (380)</span><b>${n0(d.b380.hexa)}</b>${prev ? delta(d.b380.hexa, prev.h380) : ""}</div>
      <div class="fig"><span>방어율 300 기준</span><b>${n0(d.b300.normal)}</b> <small class="dim">헥사 ${n0(d.b300.hexa)}</small></div>
      <div class="fig"><span>전투력</span><b>${man(d.power)}</b></div>
      <div class="fig"><span>초당 피해</span><b>${man(d.dps)}</b></div></div>`;
    const order = ["솔플 여유컷", "솔플 가능", "솔플 최소컷", "파티격 가능", "파티 최소컷", "불가능", "입장 불가능"];
    const cls = (s) => (/^솔플/.test(s) ? "sc-solo" : /^파티/.test(s) ? "sc-party" : "sc-no");
    const bosses = [...(d.bosses || [])].reverse();
    const rows = bosses.map((b) => `<div class="sc-boss ${cls(b.status)}"><span class="nm">${esc(b.name)}</span><span class="stt">${esc(b.status)}</span><span class="pc">${b.pct == null ? dash : esc(b.pct) + "%"}</span>${b.flags && b.flags.length ? `<small>${esc(b.flags.join(" · "))}</small>` : ""}</div>`).join("");
    const solo = bosses.filter((b) => /^솔플/.test(b.status)).length;
    const eff = (d.eff || []).length ? `<details class="fold"><summary>스펙 효율 (사이트 계산)</summary><div class="sc-kv">${d.eff.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div></details>` : "";
    return `<div class="sc-part"><h4>환산 <span>${when(r)}</span></h4>${figs}
      <details class="fold"${st.open.boss ? " open" : ""} data-sc-fold="boss"><summary>보스컷 · 혼자 잡을 수 있음 ${solo}/${bosses.length}</summary><div class="sc-bosses">${rows}</div>
      <p class="note">%는 그 보스 컷 대비 내 환산. 보스 시간 ${esc((d.setting && d.setting.bossTime) || "–")} 기준</p></details>${eff}</div>`;
  }
  function stepsList(list, n) {
    return `<ol class="sc-steps">${list.slice(0, n).map((s) => `<li><span>${esc(s.name)}</span><b>${s.lv == null || s.lv === 0 ? "" : esc(s.lv) + (/^스타포스|성/.test(s.name) ? "성" : "")}</b></li>`).join("")}</ol>`;
  }
  function specHtml(c) {
    const s = c.spec, d = s && s.data;
    if (!d) return `<div class="sc-part"><h4>스펙업 순서 <span>${when(s)}</span></h4><p class="dim">${esc((s && s.error) || "아직 가져온 값이 없어요")}</p></div>`;
    return `<div class="sc-part"><h4>스펙업 순서 <span>${when(s)}</span></h4>
      <p class="note sc-lead">지금 추천 구간 ${esc(d.nowCount)}개 중 앞 10개 (숫자는 올릴 목표 단계)</p>${stepsList(d.steps, 10)}
      ${d.steps.length > 10 ? `<details class="fold"><summary>더 보기 (${d.steps.length - 10}개)</summary>${stepsList(d.steps.slice(10), 30)}</details>` : ""}</div>`;
  }
  function optHtml(c) {
    const o = c.optimizer, d = o && o.data;
    if (!d) return `<div class="sc-part"><h4>보스세팅 최적화 <span>${when(o)}</span></h4><p class="dim">${esc((o && o.error) || "아직 가져온 값이 없어요")}</p></div>`;
    const ch = [];
    for (const g of d.groups || []) for (const [k, a, b] of g.rows) if (a !== b) ch.push(`<div><span>${esc(g.title)} ${esc(k)}</span><b>${esc(a)} → ${esc(b)}</b></div>`);
    const lc = JSON.stringify(d.link && d.link.cur), lb = JSON.stringify(d.link && d.link.best);
    if (d.link && lc !== lb) ch.push(`<div class="sc-wrap"><span>링크</span><b>${esc((d.link.best || []).map(([n, l]) => n + (l != null ? " " + l : "")).join(", ") || "–")}</b></div>`);
    return `<div class="sc-part"><h4>보스세팅 최적화 <span>${when(o)}</span></h4>
      <div class="figs"><div class="fig"><span>추천대로 바꾸면 최종 데미지</span><b class="sc-num">${d.gain > 0 ? "+" : ""}${esc(d.gain)}%</b></div></div>
      ${ch.length ? `<div class="sc-kv">${ch.join("")}</div>` : `<p class="muted">지금 설정이 추천과 같아요</p>`}
      <p class="note">하이퍼·유니온·보약·링크만 비교. 현재 → 추천</p></div>`;
  }
  function hexaHtml(c) {
    const h = c.hexa, d = h && h.data;
    if (!d) return `<div class="sc-part"><h4>헥사코어 순서 <span>${when(h)}</span></h4><p class="dim">${esc((h && h.error) || "아직 가져온 값이 없어요")}</p></div>`;
    const p = d.progress || {};
    const pr = (lab, x) => (x ? `<div class="sc-prog"><span>${lab}</span>${pctBar(x.pct)}<b>${n0(x.cur)} / ${n0(x.total)}</b><small>${esc(x.pct)}%</small></div>` : "");
    const cores = (d.cores || []).map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.type)}</td><td class="n">${esc(x.lv)}</td><td class="n">${x.needErda == null ? dash : n0(x.needErda)}</td><td class="n">${x.needPiece == null ? dash : n0(x.needPiece)}</td></tr>`).join("");
    return `<div class="sc-part"><h4>헥사코어 순서 <span>${when(h)}</span></h4>
      ${pr("솔 에르다", p.erda)}${pr("솔 에르다 조각", p.piece)}
      <p class="note sc-lead">다음에 올릴 순서 (숫자는 목표 레벨)</p>${stepsList(d.steps, 8)}
      <details class="fold"><summary>코어별 지금 레벨과 30레벨까지 필요한 양</summary><div class="tw"><table><thead><tr><th>코어</th><th>종류</th><th>레벨</th><th>에르다</th><th>조각</th></tr></thead><tbody>${cores}</tbody></table></div></details></div>`;
  }
  function settingText(c) {
    const s = [];
    const r = c.result && c.result.data, sp = c.spec && c.spec.data, hx = c.hexa && c.hexa.data, op = c.optimizer && c.optimizer.data;
    s.push("추가 스펙·도핑 없음");
    if (r && r.setting && r.setting.bossTime) s.push(`보스 시간 ${r.setting.bossTime}`);
    const set = (sp && sp.set && sp.set.length ? sp.set : hx && hx.set) || [];
    if (set.length) s.push(`효율 기준 ${set.join("·")}`);
    const conf = (sp && sp.conf && sp.conf.length ? sp.conf : hx && hx.conf) || [];
    const LAB = { "적용중 가격": "조각값", "가중치": "교환불가 가중치", "가격": "환불 가격" };
    for (const x of conf) { const m = String(x).match(/^현재 (적용중 가격|가중치|가격)\s*:\s*([0-9.,]+)\s*(만|배)$/); if (m) s.push(`${LAB[m[1]]} ${m[2]}${m[3]}`); }
    const def = op && (op.base || []).find((x) => x[0] === "보스 방어율");
    if (def) s.push(`최적화는 보스 방어율 ${def[1]}`);
    return s.join(" · ");
  }
  function copyText(c) {
    const L = [`[메이플 스카우터] ${c.name}${c.cls ? " (" + c.cls + ")" : ""}`];
    const r = c.result && c.result.data;
    if (r) {
      L.push(`환산(380) ${r.b380.normal.toLocaleString("ko-KR")} · 헥사 ${r.b380.hexa.toLocaleString("ko-KR")} · 방어율 300 ${r.b300.normal.toLocaleString("ko-KR")}`);
      const solo = (r.bosses || []).filter((b) => /^솔플/.test(b.status)).map((b) => b.name);
      if (solo.length) L.push(`혼자 가능: ${solo.reverse().join(", ")}`);
      const party = (r.bosses || []).filter((b) => /^파티/.test(b.status)).map((b) => b.name);
      if (party.length) L.push(`파티: ${party.reverse().join(", ")}`);
    }
    const sp = c.spec && c.spec.data;
    if (sp) L.push("스펙업 순서: " + sp.steps.slice(0, 10).map((s, i) => `${i + 1}.${s.name}${s.lv ? " " + s.lv : ""}`).join(" "));
    const op = c.optimizer && c.optimizer.data;
    if (op) { const ch = []; for (const g of op.groups) for (const [k, a, b] of g.rows) if (a !== b) ch.push(`${g.title} ${k} ${a}→${b}`); L.push(`최적화 +${op.gain}%${ch.length ? ": " + ch.join(", ") : " (지금과 같음)"}`); }
    const hx = c.hexa && c.hexa.data;
    if (hx) L.push(`헥사: 에르다 ${hx.progress.erda.cur}/${hx.progress.erda.total} · 다음 ${hx.steps.slice(0, 5).map((s) => s.name + " " + s.lv).join(", ")}`);
    const at = c.result && c.result.fetchedAt;
    L.push(`기준 ${at ? C.kstText(at) : "–"} · 출처 메이플 스카우터 · 계산 기준: ${settingText(c)}`);
    return L.join("\n");
  }

  function boxHtml() {
    if (!keyText()) return "";
    if (!st.data) {
      return `<section class="card sc" id="scouter-box"><div class="sec-h"><h3>메이플 스카우터 분석</h3></div>
        <p class="${st.err ? "muted" : "dim"}">${esc(st.err || "불러오는 중")}</p>${st.err ? `<button class="more" data-sc="reload">다시 불러오기</button>` : ""}</section>`;
    }
    const c = selected();
    const d = st.data;
    const blocked = d.blocked ? `<p class="note warn">메이플 스카우터에서 확인 화면이 떠서 ${esc(C.kstText(d.blocked.at))}부터 자동으로 열지 않고 있어요. 직전 값을 보여 줘요</p>` : "";
    if (!c) return `<section class="card sc" id="scouter-box"><div class="sec-h"><h3>메이플 스카우터 분석</h3></div><p class="muted">이 캐릭터는 가져오는 대상이 아니에요 (본캐 4명만)</p>${blocked}</section>`;
    const links = [["result", "효율·보스컷"], ["spec-order", "스펙업 순서"], ["optimizer", "보스세팅 최적화"], ["hexa", "헥사코어 순서"]]
      .map(([k, t]) => `<a href="${esc(url(k, c.name))}" target="_blank" rel="noopener noreferrer">${t}</a>`).join("");
    return `<section class="card sc" id="scouter-box">
      <div class="sec-h"><h3>메이플 스카우터 분석 <span class="when">${esc(c.name)}</span></h3><button class="more" data-sc="copy">복사</button></div>
      ${blocked}
      <div class="sc-grid">${resultHtml(c)}${optHtml(c)}${specHtml(c)}${hexaHtml(c)}</div>
      <div class="sc-foot"><p class="note">출처: 메이플 스카우터 화면의 계산 결과를 내 PC가 하루 두 번(그리고 능력치·장비가 바뀌면) 가져와요. 게임·사이트 값과 다를 수 있어요</p>
      <p class="note">계산 기준: ${esc(settingText(c))}</p>
      <div class="sc-links"><span>원본 화면 열기</span>${links}</div>
      <p class="note sc-copied" hidden>복사했어요</p></div></section>`;
  }

  // ---------- 붙이기: 성장 화면이 있으면 거기, 없으면 캐릭터 화면 ----------
  function target() {
    // 성장 탭이 있으면 그 안 '스펙업'의 자리(#tab-growth)에만 넣는다. 다른 하위 화면에서는 넣지 않음(2026-12-23).
    const g = $("#tab-growth");
    if (g) return g;
    if ($("#tab-grow")) return null;
    return $("#tab-char");
  }
  let busy = false;
  function inject(force) {
    if (busy) return;
    const t = target();
    if (!t || t.hidden) return;
    const box = $("#scouter-box", t);
    const want = `${(st.data && st.data.generatedAt) || st.err || ""}|${($("#char-select") || {}).value || ""}`;
    if (box && !force && box.dataset.k === want) return;
    if (!st.data && !st.err) load();
    busy = true;
    try {
      const html = boxHtml();
      if (!html) return;
      const tmp = document.createElement("div"); tmp.innerHTML = html;
      const el = tmp.firstElementChild; el.dataset.k = want;
      if (box) box.replaceWith(el); else if (t.id === "tab-char") t.appendChild(el); else t.insertBefore(el, t.firstChild);
    } finally { busy = false; }
  }

  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-sc]");
    if (b) {
      if (b.dataset.sc === "reload") { st.data = null; load(true); inject(true); }
      if (b.dataset.sc === "copy") {
        const c = selected(); if (!c) return;
        const t = copyText(c);
        let ok = false;
        try { await navigator.clipboard.writeText(t); ok = true; } catch {
          const ta = document.createElement("textarea"); ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0"; document.body.appendChild(ta); ta.select();
          try { ok = document.execCommand("copy"); } catch {} ta.remove();
        }
        const m = $("#scouter-box .sc-copied"); if (m) { m.textContent = ok ? "복사했어요" : "복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요"; m.hidden = false; setTimeout(() => { m.hidden = true; }, 2500); }
      }
    }
  });
  document.addEventListener("toggle", (e) => { const f = e.target; if (f && f.dataset && f.dataset.scFold) st.open[f.dataset.scFold] = f.open; }, true);
  document.addEventListener("click", (e) => { if (e.target.closest("#btn-reload")) { st.data = null; st.err = null; st.loading = null; } });

  const app = $("#app");
  if (app) new MutationObserver(() => inject(false)).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("change", (e) => { if (e.target && e.target.id === "char-select") setTimeout(() => inject(true), 0); });
})();
