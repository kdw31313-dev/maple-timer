// "지금 갱신": 휴대폰에서 누르면 내 PC에 갱신을 부탁하고(요청은 파이프 중계 ppng.io → 듣고 있는 PC, 진행 알림은 ntfy.sh → 화면.
// 주소 이름·서명은 참고서 열쇠에서 뽑음),
// PC가 넥슨 자료와 메이플 스카우터를 새로 받아 올리면 화면을 다시 불러온다. 보내는 것은 요청·시각·짧은 캐릭터 구분값·서명뿐.
(function () {
  "use strict";
  const C = window.BookCalc;
  const NTFY = "https://ntfy.sh", PIPE = "https://ppng.io";
  const $ = (s) => document.querySelector(s);
  const enc = new TextEncoder();
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  const keyText = () => { try { return localStorage.getItem("maplebook.k"); } catch { return null; } };
  const S = { es: null, n: null, timer: null, lastSent: 0, silent: false, got: false };

  async function derive(k) {
    const raw = C.b64urlToBytes(k);
    const base = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const h = (m) => crypto.subtle.sign("HMAC", base, enc.encode(m));
    const signRaw = await h("maplebook-remote-sign-v1");
    const sign = await crypto.subtle.importKey("raw", signRaw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return { req: "mb" + hex(await h("maplebook-remote-req-v1")).slice(0, 30), ack: "mb" + hex(await h("maplebook-remote-ack-v1")).slice(0, 30), sign };
  }
  const sig = async (K, parts) => hex(await crypto.subtle.sign("HMAC", K.sign, enc.encode(parts.join("|")))).slice(0, 32);
  const hm = (iso) => { const d = new Date(Math.ceil(Date.parse(iso) / 60e3) * 60e3 + 9 * 3600e3); /* 분 올림 */ return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };

  function box() {
    let el = $("#pc-sync");
    if (!el) { el = document.createElement("p"); el.id = "pc-sync"; el.className = "status"; el.setAttribute("role", "status"); const st = $("#status"); st.parentNode.insertBefore(el, st.nextSibling); }
    return el;
  }
  const lines = {};
  function show(part, text, cls) {
    lines[part] = { text, cls };
    const el = box();
    el.innerHTML = ["pc", "book", "scouter"].filter((p) => lines[p]).map((p) => `<span class="${lines[p].cls || ""}">${lines[p].text}</span>`).join("<br>");
    el.className = "status";
  }
  function reloadScreen() { const b = $("#btn-reload"); if (!b) return; S.silent = true; b.click(); S.silent = false; }
  function stop() { if (S.es) { S.es.close(); S.es = null; } clearTimeout(S.timer); }

  async function send() {
    const k = keyText(); if (!k) return;
    if (Date.now() - S.lastSent < 60e3) { show("pc", "방금 요청했어요. 1분 뒤에 다시 누를 수 있어요", "warn"); return; }
    S.lastSent = Date.now();
    for (const p of Object.keys(lines)) delete lines[p];
    stop();
    let K; try { K = await derive(k); } catch { return; }
    const t = Date.now(), n = hex(crypto.getRandomValues(new Uint8Array(8)));
    const sel = $("#char-select"), c = sel && /^c[0-9a-f]{10}$/.test(sel.value) ? sel.value : "";
    const msg = { k: "req", t, n, c, s: await sig(K, ["req", t, n, c]) };
    S.n = n; S.got = false;
    // 먼저 알림을 듣고, 그다음 요청을 보낸다
    S.es = new EventSource(`${NTFY}/${K.ack}/sse?since=${Math.floor(t / 1000) - 5}`);
    S.es.onmessage = async (e) => {
      let ev, a; try { ev = JSON.parse(e.data); a = JSON.parse(ev.message); } catch { return; }
      if (!a || a.n !== S.n || a.k !== "ack") return;
      if (a.s !== (await sig(K, ["ack", a.n, a.st, a.part, a.next, a.t]))) return; // 남이 보낸 알림은 무시
      S.got = true;
      const L = { book: "넥슨 자료", scouter: "메이플 스카우터" }[a.part];
      if (a.st === "received") show("pc", "PC가 요청을 받았어요");
      else if (a.st === "busy" && !a.part) show("pc", "PC가 이미 갱신하는 중이에요. 끝나면 화면이 바뀌어요", "warn");
      else if (a.st === "running") show(a.part, `${L} 받는 중${a.part === "scouter" ? " (몇 분 걸려요)" : ""}`);
      else if (a.st === "done") { show(a.part, `${L} 새로 받음 · 화면을 다시 불러왔어요`, "good"); reloadScreen(); }
      else if (a.st === "same") show(a.part, `${L}는 바뀐 것이 없어요`);
      else if (a.st === "limited") show(a.part, `${L}는 ${!a.next ? "조금 뒤에" : (Date.parse(a.next) - Date.now() > 3 * 3600e3 ? "오늘 받을 양을 다 써서 내일 " + hm(a.next) + " 뒤에" : hm(a.next) + " 뒤에")} 다시 받을 수 있어요 (너무 잦은 갱신 막기)`, "warn");
      else if (a.st === "busy") show(a.part, `${L}는 정기 갱신이 돌고 있어요. 곧 반영돼요`, "warn");
      else if (a.st === "skipped") show(a.part, `${L}는 이번에 건너뛰었어요 (PC 브라우저가 꺼져 있거나 사이트 확인 화면)`, "warn");
      else if (a.st === "failed") show(a.part, `${L} 갱신 못 함 · 직전 자료를 보여 줘요`, "err");
      else if (a.st === "end") setTimeout(stop, 3000);
    };
    // 파이프 중계는 PC가 받아 갈 때까지 기다린다. 25초 안에 안 받아 가면 PC가 꺼져 있거나 듣고 있지 않은 것.
    show("pc", "PC에 갱신을 요청하는 중");
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 25e3);
    try {
      // 요청 주소는 10분 칸마다 바뀐다(중계에 남은 끊긴 연결이 한 주소를 막아도 다른 칸으로 닿게). 지금 칸과 다음 칸에 함께 보낸다.
      const w = Math.floor(Date.now() / 600000);
      const body = JSON.stringify(msg);
      const one = (x) => fetch(`${PIPE}/${K.req}-${x}`, { method: "POST", body, headers: { "Content-Type": "text/plain" }, signal: ac.signal })
        .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r; });
      await Promise.any([one(w), one(w + 1)]).catch((e) => { throw (e.errors && e.errors[0]) || e; });
      if (!S.got) show("pc", "PC에 요청이 닿았어요");
    } catch (e) {
      stop();
      show("pc", ac.signal.aborted ? "PC가 꺼져 있거나 응답이 없어요. PC를 켠 뒤 다시 눌러 주세요" : "요청을 보내지 못했어요. 잠시 뒤 다시 눌러 주세요", "err");
      return;
    } finally { clearTimeout(to); }
    S.timer = setTimeout(stop, 20 * 60e3);
  }

  // 맨 위 "지금 갱신" 단추 하나로: 화면을 바로 다시 불러오고(기존 동작), 동시에 PC에 새 자료를 부탁한다.
  document.addEventListener("click", (e) => {
    if (S.silent || !e.target.closest("#btn-reload")) return;
    send();
  }, true);
})();
