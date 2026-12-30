// 오른쪽 위 상태 아이콘 줄에서 '룬 재사용 대기' 아이콘을 찾아 남은 시간을 읽는다.
// 표기는 두 가지다. 10분 이상은 왼쪽 아래 흰 숫자로 분만(14), 10분 미만은 가운데 노란 숫자(9:59, 1분 미만은 59).
// 아이콘은 화면 너비에 비례해 커지므로 너비 1920 기준으로 맞춰 자른 뒤 비교한다.
import { ICON, DIGITS, MINUTES } from './rune-cooldown-templates.js?v=20261231-1';

export const REGION = { x: 1300, y: 0, width: 615, height: 290 };
const SIZE = 45;
const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// 견본은 평균 0·길이 1로 맞춰 두고, 화면 조각과의 상관값(-1~1)을 구한다.
function unit(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const centered = Float32Array.from(values, v => v - mean);
  const length = Math.hypot(...centered) || 1;
  return centered.map(v => v / length);
}
function correlate(template, at) {
  let sum = 0, squares = 0, cross = 0;
  const n = template.length;
  for (let i = 0; i < n; i++) { const v = at(i); sum += v; squares += v * v; cross += v * template[i]; }
  return cross / Math.sqrt(Math.max(squares - sum * sum / n, n * 4));
}

// 숫자와 겹치지 않고 마지막까지 밝게 남는 위쪽만 비교한다. 테두리는 모든 버프가 비슷해 안쪽 무늬를 한 번 더 본다.
const icon = bytes(ICON);
function area(y0, y1, x0, x1, step) {
  const points = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) points.push([x, y]);
  return { points, template: unit(points.map(([x, y]) => icon[y * SIZE + x])) };
}
const COARSE = area(1, 13, 1, 44, 2), OUTLINE = area(1, 13, 1, 44, 1), PATTERN = area(3, 13, 6, 39, 1);
// 4분쯤부터는 어두워지는 경계가 위쪽 무늬를 지나간다. 가로줄마다 평균을 빼서 밝기 차이를 없애고 비교한다.
const SHADED = { y0: 2, y1: 13, x0: 3, x1: 42 }, MIN_SHADED = 0.79, SHADED_SECONDS = 270;
const shadedRows = (() => {
  const rows = [];
  let squares = 0;
  for (let y = SHADED.y0; y < SHADED.y1; y++) {
    const row = Array.from({ length: SHADED.x1 - SHADED.x0 }, (_, i) => icon[y * SIZE + SHADED.x0 + i]);
    const mean = row.reduce((a, b) => a + b, 0) / row.length;
    rows.push(row.map(v => v - mean));
    squares += rows.at(-1).reduce((a, v) => a + v * v, 0);
  }
  return rows.map(row => row.map(v => v / Math.sqrt(squares)));
})();
function shadedScore(blurred, width, x, y) {
  let cross = 0, squares = 0;
  const n = SHADED.x1 - SHADED.x0;
  shadedRows.forEach((row, r) => {
    const base = (y + SHADED.y0 + r) * width + x + SHADED.x0;
    let sum = 0, square = 0;
    for (let i = 0; i < n; i++) { const v = blurred[base + i]; sum += v; square += v * v; cross += v * row[i]; }
    squares += square - sum * sum / n;
  });
  return cross / Math.sqrt(Math.max(squares, n * shadedRows.length * 4));
}
const MIN_OUTLINE = 0.85, MIN_PATTERN = 0.77, MAX_COLOR = 45, MIN_DIGIT = 0.6, MIN_MINUTE = 0.6, MIN_LEAD = 0.03;
const digits = DIGITS.map(text => unit([...bytes(text)]));
const minutes = Object.entries(MINUTES).map(([value, text]) => ({ value: Number(value), template: unit([...bytes(text)]) }));
const DIGIT = { width: 11, height: 17, top: 14 };
const MINUTE = { width: 18, height: 17, left: 0, top: 28 };

function blurredLuma({ data, width, height }) {
  const luma = new Float32Array(width * height), out = new Float32Array(width * height);
  for (let i = 0; i < luma.length; i++) luma[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    out[i] = (luma[i - width - 1] + luma[i - width] + luma[i - width + 1] + luma[i - 1] + luma[i] + luma[i + 1]
      + luma[i + width - 1] + luma[i + width] + luma[i + width + 1]) / 9;
  }
  return { luma, blurred: out };
}

// 룬 효과가 남아 있을 때 뜨는 파란 아이콘은 무늬가 같으므로 색으로 가려낸다. 색이 섞인 다른 버프도 여기서 빠진다.
function isGray({ data, width }, x, y) {
  let total = 0;
  for (const [px, py] of OUTLINE.points) {
    const i = ((y + py) * width + x + px) * 4;
    total += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
  }
  return total / OUTLINE.points.length < MAX_COLOR;
}

export function findIcon(image, blurred, near) {
  const { width, height } = image;
  const scorer = ({ points, template }) => {
    const offsets = Int32Array.from(points, ([x, y]) => y * width + x);
    return (x, y) => correlate(template, i => blurred[y * width + x + offsets[i]]);
  };
  const coarse = scorer(COARSE), outline = scorer(OUTLINE), pattern = scorer(PATTERN);
  const candidates = [];
  const usable = (x, y) => x > 0 && y > 0 && x < width - SIZE && y < height - SIZE;
  let best = null, shaded = null;
  const check = ({ x: cx, y: cy }) => {
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      if (!usable(x, y)) continue;
      const value = outline(x, y);
      if (value >= MIN_OUTLINE && (!best || value > best.value) && pattern(x, y) >= MIN_PATTERN && isGray(image, x, y)) {
        best = { x, y, value };
      }
      if (best) continue;
      const rows = shadedScore(blurred, width, x, y);
      if (rows >= MIN_SHADED && (!shaded || rows > shaded.value) && isGray(image, x, y)) shaded = { x, y, value: rows, shaded: true };
    }
  };
  // 대부분은 직전 자리에 그대로 있다. 없을 때만 전체를 훑는다.
  if (near) check(near);
  if (best || shaded) return best || shaded;
  for (let y = 1; y < height - SIZE - 1; y += 2) for (let x = 1; x < width - SIZE - 1; x += 2) {
    const value = coarse(x, y);
    if (value > 0.4) candidates.push({ x, y, value });
  }
  candidates.sort((a, b) => b.value - a.value);
  candidates.slice(0, 40).forEach(check);
  return best || shaded;
}

function pick(scores, minimum) {
  const sorted = [...scores].sort((a, b) => b.score - a.score);
  return sorted[0].score >= minimum && sorted[0].score - sorted[1].score >= MIN_LEAD ? sorted[0].value : null;
}

// 가운데 노란 숫자. 글자마다 검은 테두리로 떨어져 있어 세로줄 합으로 나눈다.
function readYellow({ data, width }, left, top) {
  const W = SIZE + 4, H = 23, map = new Float32Array(W * H), columns = new Float32Array(W);
  let total = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = left - 2 + x;
    if (sx < 0 || sx >= width) continue;
    const i = ((top + 11 + y) * width + sx) * 4;
    const v = Math.max(0, Math.min(1, ((data[i] + data[i + 1]) / 2 - data[i + 2] - 30) / 130));
    map[y * W + x] = v; columns[x] += v; total += v;
  }
  if (total < 25) return undefined; // 노란 숫자가 없다.
  const runs = [];
  for (let x = 0, start = -1; x <= W; x++) {
    const on = x < W && columns[x] > 1.1;
    if (on && start < 0) start = x;
    if (!on && start >= 0) { runs.push({ start, end: x, ink: columns.slice(start, x).reduce((a, b) => a + b, 0) }); start = -1; }
  }
  const glyphs = [];
  let first = W, last = 0;
  for (const run of runs) {
    const span = run.end - run.start;
    if (span > 13) return null;
    if (run.ink < 5) continue;
    const middle = (run.start + run.end - 1) / 2;
    let rowsOn = 0;
    for (let y = 0; y < H; y++) { let sum = 0; for (let x = run.start; x < run.end; x++) sum += map[y * W + x]; if (sum > 0.8) rowsOn++; }
    if (span <= 5 && rowsOn <= 10) { continue; } // 쌍점
    const scores = digits.map((template, value) => {
      let score = -1;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x0 = Math.round(middle) - 5 + dx, y0 = DIGIT.top - 11 + dy;
        score = Math.max(score, correlate(template, i => {
          const x = x0 + i % DIGIT.width, y = y0 + Math.floor(i / DIGIT.width);
          return x < 0 || y < 0 || x >= W || y >= H || x < run.start - 1 || x > run.end ? 0 : map[y * W + x] * 255;
        }));
      }
      return { value, score };
    });
    const digit = pick(scores, MIN_DIGIT);
    if (digit === null) return null;
    glyphs.push(digit);
    first = Math.min(first, run.start);
    last = Math.max(last, run.end);
  }
  // 흐린 화면에서는 쌍점이 사라지므로 자릿수로 구분한다. 세 자리는 언제나 '분:초'다.
  if (glyphs.length === 3) return glyphs[0] && glyphs[1] < 6 ? glyphs[0] * 60 + glyphs[1] * 10 + glyphs[2] : null;
  // 초만 남은 숫자는 아이콘 한가운데에 있다. 치우쳤으면 '분'을 놓친 것이므로 버린다.
  if (!glyphs.length || glyphs.length > 2 || Math.abs((first + last) / 2 - W / 2) > 3) return null;
  const seconds = Number(glyphs.join(''));
  return seconds < 60 ? seconds : null;
}

function readWhite(luma, width, left, top) {
  const scores = minutes.map(({ value, template }) => {
    let score = -1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const base = (top + MINUTE.top + dy) * width + left + MINUTE.left + dx;
      score = Math.max(score, correlate(template, i => luma[base + Math.floor(i / MINUTE.width) * width + i % MINUTE.width]));
    }
    return { value, score };
  });
  return pick(scores, MIN_MINUTE);
}

/** 읽지 못하면 null. 10분 이상은 {minutes}, 10분 미만은 {seconds}. */
export function readRuneCooldown(image, near) {
  const { luma, blurred } = blurredLuma(image);
  const at = findIcon(image, blurred, near);
  if (!at) return null;
  const box = { x: at.x, y: at.y, width: SIZE, height: SIZE };
  const seconds = readYellow(image, at.x, at.y);
  if (seconds === null) return null;
  // 어두워진 모양으로 찾았으면 시간도 그만큼 적어야 한다. 아니면 다른 버프다.
  if (at.shaded && !(seconds <= SHADED_SECONDS)) return null;
  if (seconds !== undefined) return { seconds, box };
  const value = readWhite(luma, image.width, at.x, at.y);
  return value === null ? null : { minutes: value, box };
}

let canvas;
/** 게임 화면 오른쪽 위만 작은 캔버스(615×290)로 옮긴다. */
export function grabRegion(video) {
  const scale = video.videoWidth / 1920;
  canvas ||= new OffscreenCanvas(REGION.width, REGION.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.clearRect(0, 0, REGION.width, REGION.height);
  context.drawImage(video, REGION.x * scale, REGION.y * scale, REGION.width * scale, REGION.height * scale,
    0, 0, REGION.width, REGION.height);
  return context.getImageData(0, 0, REGION.width, REGION.height);
}

/** 알림 사진에 넣을 부분. 읽은 아이콘과 바로 옆 칸까지만 담는다. */
export function evidenceAround(image, box) {
  if (!box) return image;
  const width = SIZE * 3, height = SIZE * 2;
  const x = Math.max(0, Math.min(image.width - width, box.x - SIZE)), y = Math.max(0, Math.min(image.height - height, box.y - 22));
  const part = new ImageData(width, height);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    part.data.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  return part;
}

export function cooldownText({ remaining, minutesOnly }) {
  if (remaining === null) return '재사용 대기 아이콘 찾는 중';
  const seconds = Math.floor(remaining / 1000);
  return '룬 재사용까지 ' + (minutesOnly ? '약 ' + Math.max(1, Math.floor(seconds / 60)) + '분'
    : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
}

export const ALERT_MINUTES = [10, 5, 3, 1];
const SLACK = 1500, NEW_RUNE = 30000, LATE = 60000, STALE = 15000;

/**
 * 끝나는 시각의 범위(lo~hi)를 갖고 있다가 읽을 때마다 좁힌다. 읽기가 끊겨도 시각은 그대로라 계속 셀 수 있다.
 * 처음에는 2번, 이미 세고 있는 값과 어긋나면 3번 이어서 같은 시각을 가리켜야 받아들인다.
 */
export class RuneCooldownTracker {
  constructor() { this.reset(); }
  reset() { this.lo = this.hi = null; this.freshAt = 0; this.pending = null; this.armed = new Set(); }

  observe(reading, now) {
    if (this.hi !== null && now > this.hi + SLACK) this.reset();
    if (reading) this.accept(reading, now);
    if (this.hi === null) return { alerts: [], remaining: null, minutesOnly: false };
    // 숫자를 보고 있는 동안에는 늦은 쪽을 쓰고(이르게 울리지 않게), 끊기면 가운데 값으로 센다.
    const end = now - this.freshAt < 10000 ? this.hi : (this.lo + this.hi) / 2;
    const remaining = Math.max(0, end - now), alerts = [];
    for (const minute of this.armed) {
      if (remaining > minute * 60000) continue;
      this.armed.delete(minute);
      if (remaining > minute * 60000 - LATE) alerts.push(minute);
    }
    return { alerts, remaining, minutesOnly: this.hi - this.lo > 5000 };
  }

  accept(reading, now) {
    const unitMs = reading.seconds === undefined ? 60000 : 1000;
    const lo = now + (reading.seconds ?? reading.minutes) * unitMs, hi = lo + unitMs;
    if (this.hi !== null && lo <= this.hi + SLACK && hi >= this.lo - SLACK) {
      this.lo = Math.max(lo, Math.min(hi, this.lo));
      this.hi = Math.min(hi, Math.max(lo, this.hi));
      this.freshAt = now;
      this.pending = null;
      return;
    }
    const p = this.pending;
    if (p && now - p.at < STALE && lo <= p.hi + SLACK && hi >= p.lo - SLACK) {
      p.lo = Math.max(lo, Math.min(hi, p.lo));
      p.hi = Math.min(hi, Math.max(lo, p.hi));
      p.at = now;
      p.count++;
    } else this.pending = { lo, hi, at: now, count: 1 };
    if (this.pending.count < (this.hi === null ? 2 : 3)) return;
    const next = this.pending;
    const renewed = this.hi === null || next.hi > this.hi + NEW_RUNE;
    if (renewed) this.armed = new Set(ALERT_MINUTES.filter(minute => next.hi - now > minute * 60000));
    this.lo = next.lo;
    this.hi = next.hi;
    this.freshAt = now;
    this.pending = null;
  }
}
