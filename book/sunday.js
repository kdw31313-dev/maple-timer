// 썬데이 메이플 칸: 무엇을 보여 줄지 정하는 계산과 화면 조각. 날짜는 모두 한국 시간.
(function (root) {
  "use strict";
  const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const kst = (now) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
  const thisSunday = (today) => addDays(today, (7 - new Date(today + "T00:00:00Z").getUTCDay()) % 7);
  const dayText = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일(${"일월화수목금토"[new Date(d + "T00:00:00Z").getUTCDay()]})`;

  // 이번 주(오늘~이번 일요일)에 쓰는 글만 고른다. 지난 글은 절대 고르지 않는다.
  function pick(sec, now) {
    const today = kst(now), sunday = thisSunday(today);
    const items = sec && sec.data && sec.data.items;
    if (!items) return { state: "unknown", today, sunday };
    const inWeek = (x) => x.days.filter((d) => d >= today && d <= sunday);
    const list = items.filter((x) => inWeek(x).length).sort((a, b) => b.days.includes(sunday) - a.days.includes(sunday) || b.id - a.id);
    if (list.length) return { state: "on", today, sunday, item: list[0], now: inWeek(list[0]), later: list[0].days.filter((d) => d > sunday) };
    const nod = items.find((x) => !x.days.length && x.posted && x.posted > addDays(sunday, -7));
    if (nod) return { state: "on", today, sunday, item: nod, now: [], later: [] };
    const next = items.find((x) => x.days.some((d) => d > sunday));
    return { state: "none", today, sunday, next: next || null };
  }

  const okImg = (u) => typeof u === "string" && /^https:\/\/(lwi|file)\.nexon\.com\//.test(u);
  function card(sec, now, ui) {
    const { esc, when, stale } = ui, p = pick(sec, now);
    const wrap = (title, body) => `<section class="card sun"><div class="sec-h"><h3>${title}</h3>${when}</div>${body}</section>`;
    if (p.state === "unknown") return wrap("썬데이 메이플", `<p class="muted">아직 확인하지 못했어요. 다음 갱신 때 다시 볼게요</p>`);
    const link = (x) => (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">공식 글 보기</a>` : "");
    if (p.state === "none") return wrap("썬데이 메이플", `<p class="sun-day">${esc(dayText(p.sunday))}</p>
      <p class="muted">${stale ? "마지막으로 확인했을 때는 안 올라와 있었어요" : "아직 안 올라왔어요"}</p><p class="note">보통 금요일에 올라와요</p>
      ${p.next ? `<p class="note">${esc(p.next.days.filter((d) => d > p.sunday).map(dayText).join(", "))} 글은 먼저 올라와 있어요 · ${link(p.next)}</p>` : ""}`);
    const x = p.item, many = x.days.length > 1;
    const lines = x.lines.filter((l) => !l.on.length || l.on.some((d) => p.now.includes(d)));
    const pics = x.images.filter(okImg);
    const body = `<p class="sun-day">${p.now.length ? esc(p.now.map(dayText).join(", ")) : "적용 날짜를 글에서 찾지 못했어요"}${p.now.includes(p.today) ? ' <span class="tag good">오늘</span>' : ""}</p>
      ${p.later.length ? `<p class="note">같은 글에 ${esc(p.later.map(dayText).join(", "))}도 있어요${pics.length ? ". 날짜별 혜택은 그림에서 확인해 주세요" : ""}</p>` : ""}
      <div class="sun-b">${pics.map((u) => `<button type="button" class="sun-pic" data-sunpic="${esc(u)}" aria-label="공식 그림 크게 보기"><img src="${esc(u)}" alt="${esc(x.title)} 공식 그림" referrerpolicy="no-referrer" decoding="async" data-fb><span class="fb" hidden>그림을 못 불러왔어요</span><span class="zoom">크게 보기</span></button>`).join("")}
      <div>${lines.length ? `<ul class="plain">${lines.map((l) => `<li>${many && l.on.length ? `<span class="dim">${esc(l.on.map(dayText).join(", "))}</span> ` : ""}${esc(l.t)}</li>`).join("")}</ul>${pics.length ? `<p class="note">넥슨이 글로도 적어 둔 것만 옮겼어요. 혜택이 더 있을 수 있으니 그림에서 전체를 확인해 주세요</p>` : ""}`
        : `<p class="muted">${!x.read ? "글 내용은 아직 읽지 못했어요. 다음 갱신 때 다시 볼게요" : pics.length ? "혜택이 그림으로만 올라왔어요. 그림을 눌러 확인해 주세요" : "혜택은 공식 글에서 확인해 주세요"}</p>`}
      <p class="sun-link">${link(x)}</p></div></div>`;
    return wrap(esc(x.title), body);
  }
  // 요약 탭 한 줄: 이번 주 글이 있을 때만
  function line(sec, now, esc) {
    const p = pick(sec, now); if (p.state !== "on") return "";
    return `<button type="button" class="sun-line" data-go="news"><b>${esc(p.item.title)}</b><span>${p.now.length ? esc(p.now.map(dayText).join(", ")) : ""}</span><span class="go">혜택 보기</span></button>`;
  }

  if (typeof document !== "undefined") document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sunpic]"); if (!b || !okImg(b.dataset.sunpic)) return;
    const d = document.createElement("dialog"); d.className = "sun-big"; d.setAttribute("aria-label", "썬데이 메이플 공식 그림");
    const x = document.createElement("button"); x.type = "button"; x.className = "btn"; x.textContent = "닫기";
    const i = document.createElement("img"); i.referrerPolicy = "no-referrer"; i.alt = "썬데이 메이플 공식 그림"; i.src = b.dataset.sunpic;
    d.append(x, i); document.body.append(d);
    d.addEventListener("click", () => d.close()); d.addEventListener("close", () => d.remove());
    d.showModal();
  });

  const api = { pick, card, line, thisSunday, dayText };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BookSunday = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
