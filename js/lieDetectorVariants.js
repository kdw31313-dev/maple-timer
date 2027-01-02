/**
 * LieDetectorVariants - 메이플스토리 거짓말탐지기 전 유형 감지 & 텔레그램 알림 전용 모듈
 *
 * 원칙:
 * - 오직 화면 감지 + 크롭 사진/알림 문구 생성만 수행한다.
 * - 마우스 클릭, 키보드 입력, 자동 풀기 기능은 절대 포함하지 않는다.
 * - 화장한 비올레타는 기존 js/violetta.js가 전담하며 이 모듈에서는 제외한다.
 * - 실제 게임 화면 표본이 없는 유형은 공개 UI 구조(모달 테두리·문구 박스·입력창·5행 보기·
 *   반투명 클릭창·투명 도형 영역·생성형 이미지·음성 키패드)를 기반으로 판정한다.
 */
(() => {
  const STORAGE_KEY = 'maple_lie_detector_variants_v1';

  const VARIANT_DEFS = {
    textInput: {
      id: 'textInput',
      label: '문장 입력 거탐',
      emoji: '📝',
      alertText: '📝 거짓말탐지기: 문장 입력 — 제시 문구를 확인하세요',
      captionTitle: '📝 거짓말탐지기: 문장 입력',
      actionHint: '제시 문구를 확인하고 게임 창에 직접 입력하세요.',
      defaultEnabled: true,
      absentResetMs: 3200,
      minReAlertMs: 12000,
    },
    correctSentence: {
      id: 'correctSentence',
      label: '올바른 문장 찾기',
      emoji: '📚',
      alertText: '📚 거짓말탐지기: 올바른 문장 찾기 — 보기 5개 중 직접 선택',
      captionTitle: '📚 거짓말탐지기: 올바른 문장 찾기',
      actionHint: '보기 5개 중 올바른 문장을 직접 선택하세요.',
      defaultEnabled: true,
      absentResetMs: 3200,
      minReAlertMs: 12000,
    },
    clickDetector: {
      id: 'clickDetector',
      label: '클릭 거탐',
      emoji: '🖱️',
      alertText: '🖱️ 거짓말탐지기: 클릭 거탐 — 지금 떠 있는 창을 클릭!',
      captionTitle: '🖱️ 거짓말탐지기: 클릭 거탐',
      actionHint: '지금 떠 있는 반투명 창을 직접 클릭하세요.',
      defaultEnabled: true,
      absentResetMs: 4500,
      minReAlertMs: 15000,
    },
    transparentShape: {
      id: 'transparentShape',
      label: '투명 도형 찾기',
      emoji: '🔷',
      alertText: '🔷 거짓말탐지기: 투명 도형 찾기 — 도형을 마우스로 따라가세요',
      captionTitle: '🔷 거짓말탐지기: 투명 도형 찾기',
      actionHint: '움직이며 투명해지는 도형을 마우스로 따라가세요 (텔레그램 알림은 보조용).',
      defaultEnabled: true,
      absentResetMs: 4000,
      minReAlertMs: 15000,
    },
    generativeAi: {
      id: 'generativeAi',
      label: '생성형 AI 거탐',
      emoji: '🤖',
      alertText: '🤖 거짓말탐지기: 생성형 AI 퀴즈 — 문제 사진을 확인하세요',
      captionTitle: '🤖 거짓말탐지기: 생성형 AI 퀴즈',
      actionHint: '전송된 문제 사진을 보고 게임 창에서 직접 답을 선택하세요.',
      defaultEnabled: true,
      absentResetMs: 3500,
      minReAlertMs: 12000,
    },
    voiceDetector: {
      id: 'voiceDetector',
      label: '음성 거탐',
      emoji: '🔊',
      alertText: '🔊 거짓말탐지기: 음성 거탐 — 재생 후 숫자 4개를 직접 입력',
      captionTitle: '🔊 거짓말탐지기: 음성 거탐',
      actionHint: '재생 버튼을 눌러 들리는 숫자 4개를 키패드로 직접 입력하세요 (화면 공유로 음성 판별 불가).',
      defaultEnabled: true,
      absentResetMs: 3500,
      minReAlertMs: 12000,
    },
  };

  const VARIANT_ORDER = [
    'textInput',
    'correctSentence',
    'clickDetector',
    'transparentShape',
    'generativeAi',
    'voiceDetector',
  ];

  function defaultSettings() {
    const enabled = {};
    for (const id of VARIANT_ORDER) enabled[id] = VARIANT_DEFS[id].defaultEnabled;
    return enabled;
  }

  function loadSettings(storage = globalThis.localStorage) {
    const defaults = defaultSettings();
    if (!storage) return defaults;
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaults;
      for (const id of VARIANT_ORDER) {
        if (typeof parsed[id] === 'boolean') defaults[id] = parsed[id];
      }
    } catch { /* ignore storage errors */ }
    return defaults;
  }

  function saveSettings(settings, storage = globalThis.localStorage) {
    if (!storage) return false;
    try {
      const clean = {};
      for (const id of VARIANT_ORDER) clean[id] = Boolean(settings[id]);
      storage.setItem(STORAGE_KEY, JSON.stringify(clean));
      return true;
    } catch {
      return false;
    }
  }

  // ── 저수준 픽셀 유틸리티 ────────────────────────────────────────────
  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function lum(r, g, b) {
    return r * 0.299 + g * 0.587 + b * 0.114;
  }

  function rgbAt(frame, x, y) {
    const px = clamp(Math.round(x), 0, frame.width - 1);
    const py = clamp(Math.round(y), 0, frame.height - 1);
    const i = (py * frame.width + px) * 4;
    const d = frame.data;
    return [d[i], d[i + 1], d[i + 2]];
  }

  function hueBin(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (delta < 28 || max < 55) return -1;
    let h = 0;
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
    return Math.min(11, Math.floor(h / 30));
  }

  // 메이플 모달 상단 헤더(어두운 남색/슬레이트/청록 UI 크롬 — 녹색·갈색 사냥 배경 제외)
  function isHeaderChrome(r, g, b) {
    const l = lum(r, g, b);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    return (
      l >= 12 && l <= 105
      && r <= 105 && g <= 125 && b <= 155
      && b >= r - 6 && b >= g - 8
      && spread <= 115
    );
  }

  // 비올레타 전용 헤더 색 (js/violetta.js와 동일 기준)
  function isViolettaHeaderPixel(r, g, b) {
    return r < 50 && g >= 32 && g <= 110 && (b - g) >= 9 && (g - r) >= 24;
  }

  function isViolettaTealOrGray(r, g, b) {
    const teal = r < 104 && g > 130 && b > 140 && (g - r) > 69;
    const gray = r > 61 && r < 183 && Math.abs(g - r) < 22 && Math.abs(g - b) < 22;
    return teal || gray;
  }

  function isCoolTranslucent(r, g, b) {
    return b >= 65 && b >= r + 12 && (r + g + b) >= 100 && (r + g + b) <= 600;
  }

  function isBrightRim(r, g, b) {
    const l = lum(r, g, b);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    // 청록/하늘/노랑/흰색 계열의 선명한 테두리 광택
    return (
      l >= 165
      || (b >= 150 && g >= 130 && b - r >= 25)
      || (r >= 180 && g >= 150 && max - min >= 55)
    );
  }

  function isAccentButtonColor(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const spread = max - min;
    // 청록/파랑/초록/주황/금색 계열 버튼
    return max >= 120 && spread >= 45 && (g >= 95 || b >= 125 || (r >= 165 && g >= 100));
  }

  // ── 150ms 빠른 프리뷰 후보 검사 (저부하 유지) ──────────────────────
  function hasFastSignal(preview) {
    if (!preview?.data?.length || preview.width < 60 || preview.height < 40) return false;
    const { data, width, height } = preview;
    const minRun = Math.max(14, Math.round(width * 0.16));
    let headerRows = 0;
    for (let y = 2; y < height - 10; y += 3) {
      let run = 0;
      let best = 0;
      let gap = 0;
      const row = y * width;
      for (let x = 2; x < width - 2; x += 2) {
        const i = (row + x) * 4;
        if (isHeaderChrome(data[i], data[i + 1], data[i + 2])) {
          run += 2;
          gap = 0;
          if (run > best) best = run;
        } else if (run > 0 && gap < 6) {
          gap += 2;
        } else {
          run = 0;
          gap = 0;
        }
      }
      if (best >= minRun) {
        headerRows++;
        if (headerRows >= 3) return true;
      }
    }
    return false;
  }

  // ── 1단계: 모달 팝업 후보 위치 탐색 ────────────────────────────────
  function boxIoU(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w);
    const y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (inter <= 0) return 0;
    return inter / Math.max(1, a.w * a.h + b.w * b.h - inter);
  }

  function isViolettaPopupBox(frame, box) {
    // 비올레타 팝업은 js/violetta.js와 동일하게:
    // 1) 상단 청록 헤더([8,59,84] 계열) + 헤더 위아래의 밝은 흰색 테두리 띠
    // 2) 하단 4개 슬롯(65/162/259/356 / 420)에 모두 청록 또는 회색 버튼이 배치됨
    const slots = [65 / 420, 162 / 420, 259 / 420, 356 / 420];
    let hdrHits = 0;
    const hdrSamples = 16;
    for (let i = 0; i < hdrSamples; i++) {
      const u = 0.08 + (0.84 * i) / (hdrSamples - 1);
      const [r, g, b] = rgbAt(frame, box.x + u * box.w, box.y + 0.12 * box.h);
      if (isViolettaHeaderPixel(r, g, b)) hdrHits++;
    }
    if (hdrHits < hdrSamples * 0.55) return false;

    // 비올레타 특유의 헤더 위아래 흰색 테두리(white trim) 확인
    const isWhiteTrim = (r, g, b) => Math.min(r, g, b) > 182;
    let trimHits = 0;
    for (const u of [0.16, 0.84]) {
      let hasTopTrim = false;
      let hasBotTrim = false;
      for (const v of [0.06, 0.07, 0.08]) {
        const [r, g, b] = rgbAt(frame, box.x + u * box.w, box.y + v * box.h);
        if (isWhiteTrim(r, g, b)) { hasTopTrim = true; break; }
      }
      for (const v of [0.17, 0.18, 0.19, 0.20]) {
        const [r, g, b] = rgbAt(frame, box.x + u * box.w, box.y + v * box.h);
        if (isWhiteTrim(r, g, b)) { hasBotTrim = true; break; }
      }
      if (hasTopTrim && hasBotTrim) trimHits++;
    }
    if (trimHits < 2) return false;

    let slotHits = 0;
    for (const su of slots) {
      let ok = 0;
      for (const dv of [0.85, 0.88, 0.90]) {
        const [r, g, b] = rgbAt(frame, box.x + su * box.w, box.y + dv * box.h);
        if (isViolettaTealOrGray(r, g, b)) ok++;
      }
      if (ok >= 2) slotHits++;
    }
    return slotHits >= 3;
  }

  function measureBoxBorders(frame, x, y, w, h) {
    const { data, width, height } = frame;
    if (x < 0 || y < 0 || x + w > width || y + h > height) return null;

    // 4변 안쪽/바깥쪽 경계 대비와 테두리 균일도를 측정한다.
    const samples = 24;
    let topEdge = 0, botEdge = 0, leftEdge = 0, rightEdge = 0;
    let topConsistent = 0, botConsistent = 0, leftConsistent = 0, rightConsistent = 0;

    const refTop = rgbAt(frame, x + w * 0.5, y + 1);
    const refBot = rgbAt(frame, x + w * 0.5, y + h - 2);
    const refLeft = rgbAt(frame, x + 1, y + h * 0.5);
    const refRight = rgbAt(frame, x + w - 2, y + h * 0.5);

    const diff = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

    for (let i = 1; i <= samples; i++) {
      const t = i / (samples + 1);
      const tx = Math.round(x + t * w);
      const ty = Math.round(y + t * h);

      const inTop = rgbAt(frame, tx, y + 1);
      const outTop = rgbAt(frame, tx, Math.max(0, y - 3));
      if (diff(inTop, outTop) >= 34) topEdge++;
      if (diff(inTop, refTop) <= 68) topConsistent++;

      const inBot = rgbAt(frame, tx, y + h - 2);
      const outBot = rgbAt(frame, tx, Math.min(height - 1, y + h + 2));
      if (diff(inBot, outBot) >= 34) botEdge++;
      if (diff(inBot, refBot) <= 68) botConsistent++;

      const inLeft = rgbAt(frame, x + 1, ty);
      const outLeft = rgbAt(frame, Math.max(0, x - 3), ty);
      if (diff(inLeft, outLeft) >= 34) leftEdge++;
      if (diff(inLeft, refLeft) <= 68) leftConsistent++;

      const inRight = rgbAt(frame, x + w - 2, ty);
      const outRight = rgbAt(frame, Math.min(width - 1, x + w + 2), ty);
      if (diff(inRight, outRight) >= 34) rightEdge++;
      if (diff(inRight, refRight) <= 68) rightConsistent++;
    }

    const edgeRatio = (topEdge + botEdge + leftEdge + rightEdge) / (samples * 4);
    const minSideEdge = Math.min(topEdge, botEdge, leftEdge, rightEdge) / samples;
    const consistency = (topConsistent + botConsistent + leftConsistent + rightConsistent) / (samples * 4);
    const minConsistency = Math.min(topConsistent, botConsistent, leftConsistent, rightConsistent) / samples;

    // 헤더 영역 색 비율 확인 (테두리 3px 안쪽부터 검사)
    const hdrH = Math.max(6, Math.round(h * 0.14));
    let hdrChrome = 0;
    let hdrTotal = 0;
    for (let py = y + 3; py < Math.min(y + hdrH, height); py += 2) {
      for (let px = x + 4; px < x + w - 4; px += 3) {
        const idx = (py * width + px) * 4;
        hdrTotal++;
        if (isHeaderChrome(data[idx], data[idx + 1], data[idx + 2])) hdrChrome++;
      }
    }
    const headerRatio = hdrTotal > 0 ? hdrChrome / hdrTotal : 0;

    return {
      edgeRatio,
      minSideEdge,
      consistency,
      minConsistency,
      headerRatio,
      score: edgeRatio * 0.4 + consistency * 0.35 + headerRatio * 0.25,
    };
  }

  function findModalCandidates(frame) {
    if (!frame?.data?.length || frame.width < 120 || frame.height < 80) return [];
    const { data, width, height } = frame;
    const minW = Math.max(54, Math.round(width * 0.17));
    const maxW = Math.round(width * 0.68);
    const minH = Math.max(50, Math.round(height * 0.20));
    const maxH = Math.round(height * 0.80);
    const maxGap = Math.max(14, Math.round(width * 0.06));

    // 행별 헤더 크롬 수평 런 탐색 (같은 헤더 색조만 이어 붙여 배경 합류 방지)
    const rowRuns = [];
    for (let y = 2; y < height - minH; y += 2) {
      let start = -1;
      let lastHit = -1;
      let hitCount = 0;
      let ar = 0, ag = 0, ab = 0;
      const rowOff = y * width;
      for (let x = 2; x < width - 2; x++) {
        const i = (rowOff + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const ok = isHeaderChrome(r, g, b);
        const sameChrome = ok && (start < 0 || (Math.abs(r - ar) + Math.abs(g - ag) + Math.abs(b - ab)) <= 48);
        if (sameChrome) {
          if (start < 0) {
            start = x;
            ar = r; ag = g; ab = b;
          }
          lastHit = x;
          hitCount++;
        } else if (start >= 0 && (x - lastHit > maxGap || (ok && (Math.abs(r - ar) + Math.abs(g - ag) + Math.abs(b - ab)) > 48))) {
          const runW = lastHit - start + 1;
          if (runW >= minW && runW <= maxW && hitCount / runW >= 0.42) {
            rowRuns.push({ y, x1: start, x2: lastHit, w: runW });
          }
          if (ok) {
            start = x;
            lastHit = x;
            hitCount = 1;
            ar = r; ag = g; ab = b;
          } else {
            start = -1;
            hitCount = 0;
          }
        }
      }
      if (start >= 0) {
        const runW = lastHit - start + 1;
        if (runW >= minW && runW <= maxW && hitCount / runW >= 0.42) {
          rowRuns.push({ y, x1: start, x2: lastHit, w: runW });
        }
      }
    }

    // 수직으로 인접하고 좌우 경계가 정렬된 상단 헤더 밴드로 묶기 (상단 14% 높이까지만 헤더로 추적)
    const maxHeaderSpan = Math.max(12, Math.round(height * 0.14));
    const bands = [];
    for (const run of rowRuns) {
      let merged = false;
      for (let i = bands.length - 1; i >= 0; i--) {
        const b = bands[i];
        if (run.y - b.y2 > 6) continue;
        if (Math.abs(run.x1 - b.x1) <= 6 && Math.abs(run.x2 - b.x2) <= 6) {
          if (run.y - b.y1 <= maxHeaderSpan) {
            b.y2 = run.y;
            b.x1 = Math.round((b.x1 * b.rows + run.x1) / (b.rows + 1));
            b.x2 = Math.round((b.x2 * b.rows + run.x2) / (b.rows + 1));
            b.rows++;
          } else {
            // 이미 같은 모달 본문 내부로 내려온 행이므로 새 밴드를 만들지 않고 무시
            b.y2 = run.y;
          }
          merged = true;
          break;
        }
      }
      if (!merged) {
        bands.push({ x1: run.x1, x2: run.x2, y1: run.y, y2: run.y, rows: 1 });
      }
    }

    const candidates = [];
    const diffRgb = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

    for (const band of bands) {
      if (band.rows < 2) continue;
      let boxX = band.x1;
      let boxW = band.x2 - band.x1 + 1;
      let boxY = band.y1;
      // 헤더 바로 위쪽 외곽선(1~3px)이 배경과 뚜렷이 대비되면 상단 경계에 포함
      for (let up = 1; up <= 3 && boxY > 1; up++) {
        const prev = rgbAt(frame, boxX + boxW * 0.5, boxY - 1);
        const above = rgbAt(frame, boxX + boxW * 0.5, Math.max(0, boxY - 3));
        if (diffRgb(prev, above) >= 35) boxY--;
        else break;
      }
      // 좌·우 1~3px 외곽선 확장 확인
      const midHdrY = Math.min(height - 1, band.y1 + 6);
      for (let side = 1; side <= 3 && boxX > 1; side++) {
        const lIn = rgbAt(frame, boxX - 1, midHdrY);
        const lOut = rgbAt(frame, Math.max(0, boxX - 3), midHdrY);
        if (diffRgb(lIn, lOut) >= 35) { boxX--; boxW++; }
        else break;
      }
      for (let side = 1; side <= 3 && boxX + boxW < width - 1; side++) {
        const rIn = rgbAt(frame, boxX + boxW, midHdrY);
        const rOut = rgbAt(frame, Math.min(width - 1, boxX + boxW + 2), midHdrY);
        if (diffRgb(rIn, rOut) >= 35) boxW++;
        else break;
      }

      // boxY + minH .. boxY + maxH 구간에서 좌·우 테두리가 유지되는 선명한 하단 경계 탐색
      const leftBorderRef = rgbAt(frame, boxX + 1, Math.min(height - 1, boxY + 12));
      const rightBorderRef = rgbAt(frame, Math.min(width - 1, boxX + boxW - 2), Math.min(height - 1, boxY + 12));
      let bestYBot = -1;
      let bestBotScore = -1;
      const maxYSearch = Math.min(height - 2, boxY + maxH);
      let brokenSides = 0;

      for (let y = boxY + 14; y <= maxYSearch; y++) {
        const lPx = rgbAt(frame, boxX + 1, y);
        const rPx = rgbAt(frame, Math.min(width - 1, boxX + boxW - 2), y);
        const lOut = rgbAt(frame, Math.max(0, boxX - 3), y);
        const rOut = rgbAt(frame, Math.min(width - 1, boxX + boxW + 2), y);
        const lOk = diffRgb(lPx, leftBorderRef) <= 85 || diffRgb(lPx, lOut) >= 34;
        const rOk = diffRgb(rPx, rightBorderRef) <= 85 || diffRgb(rPx, rOut) >= 34;
        if (!lOk && !rOk) {
          brokenSides++;
          if (brokenSides >= 6) break;
        } else {
          brokenSides = 0;
        }

        const bh = y - boxY + 1;
        if (bh < minH) continue;
        const aspect = boxW / bh;
        if (aspect < 0.62 || aspect > 2.0) continue;

        let edgeHits = 0;
        let uniformHits = 0;
        const refRow = rgbAt(frame, boxX + boxW * 0.5, y - 1);
        for (let s = 1; s <= 12; s++) {
          const sx = Math.round(boxX + (boxW * s) / 13);
          const inP = rgbAt(frame, sx, y - 1);
          const outP = rgbAt(frame, sx, Math.min(height - 1, y + 2));
          if (diffRgb(inP, outP) >= 34) edgeHits++;
          if (diffRgb(inP, refRow) <= 65) uniformHits++;
        }
        if (edgeHits >= 9 && uniformHits >= 8) {
          const sc = edgeHits + uniformHits * 0.8 + (bh / height) * 4;
          if (sc > bestBotScore) {
            bestBotScore = sc;
            bestYBot = y;
          }
        }
      }

      if (bestYBot < 0) continue;
      const boxH = bestYBot - boxY + 1;
      const border = measureBoxBorders(frame, boxX, boxY, boxW, boxH);
      if (!border) continue;
      if (border.edgeRatio < 0.68 || border.minSideEdge < 0.50 || border.consistency < 0.62 || border.headerRatio < 0.35) {
        continue;
      }

      const cand = { x: boxX, y: boxY, w: boxW, h: boxH, border };
      if (isViolettaPopupBox(frame, cand)) continue;
      candidates.push(cand);
    }

    // 비최대 억제(NMS)
    candidates.sort((a, b) => b.border.score - a.border.score || (b.w * b.h - a.w * a.h));
    const kept = [];
    for (const c of candidates) {
      if (kept.every((k) => boxIoU(k, c) < 0.45)) kept.push(c);
      if (kept.length >= 4) break;
    }
    return kept;
  }

  // ── 2단계: 모달 내부 구조 특징 추출 및 5개 모달 유형 분류 ───────────
  function sampleRegion(frame, box, u0, v0, u1, v1) {
    const x0 = clamp(Math.floor(box.x + u0 * box.w), 0, frame.width - 1);
    const y0 = clamp(Math.floor(box.y + v0 * box.h), 0, frame.height - 1);
    const x1 = clamp(Math.ceil(box.x + u1 * box.w), x0 + 1, frame.width);
    const y1 = clamp(Math.ceil(box.y + v1 * box.h), y0 + 1, frame.height);
    const { data, width } = frame;

    let n = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    let sumL = 0, sumL2 = 0;
    let gradSum = 0;
    let satCount = 0;
    let accentCount = 0;
    const hueCounts = new Uint32Array(12);
    const lums = [];

    for (let y = y0; y < y1; y++) {
      const rowOff = y * width;
      for (let x = x0; x < x1; x++) {
        const i = (rowOff + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        n++;
        sumR += r; sumG += g; sumB += b;
        sumL += l; sumL2 += l * l;
        lums.push(l);
        const hb = hueBin(r, g, b);
        if (hb >= 0) {
          hueCounts[hb]++;
          satCount++;
        }
        if (isAccentButtonColor(r, g, b)) accentCount++;
        if (x + 1 < x1 && y + 1 < y1) {
          const ir = i + 4;
          const id = i + width * 4;
          const gx = Math.abs(r - data[ir]) + Math.abs(g - data[ir + 1]) + Math.abs(b - data[ir + 2]);
          const gy = Math.abs(r - data[id]) + Math.abs(g - data[id + 1]) + Math.abs(b - data[id + 2]);
          gradSum += (gx + gy) / 6;
        }
      }
    }

    const total = Math.max(1, n);
    const meanL = sumL / total;
    const stdL = Math.sqrt(Math.max(0, sumL2 / total - meanL * meanL));
    lums.sort((a, b) => a - b);
    const medianL = lums[Math.floor(lums.length * 0.5)] ?? meanL;
    let activeHueBins = 0;
    for (let h = 0; h < 12; h++) {
      if (hueCounts[h] >= Math.max(6, satCount * 0.045)) activeHueBins++;
    }

    return {
      x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, n,
      meanR: sumR / total, meanG: sumG / total, meanB: sumB / total,
      meanL, stdL, medianL,
      meanGrad: gradSum / total,
      satRatio: satCount / total,
      accentRatio: accentCount / total,
      activeHueBins,
      hueCounts,
    };
  }

  function modalBackdropColor(frame, box) {
    // 모달 내부 좌우 여백(u=0.03..0.06, 0.94..0.97, v=0.22..0.85)의 중앙값 색을 바탕색으로 본다.
    const rs = [], gs = [], bs = [];
    for (let k = 0; k < 16; k++) {
      const v = 0.22 + (0.62 * k) / 15;
      for (const u of [0.04, 0.96]) {
        const [r, g, b] = rgbAt(frame, box.x + u * box.w, box.y + v * box.h);
        rs.push(r); gs.push(g); bs.push(b);
      }
    }
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const m = Math.floor(rs.length / 2);
    return [rs[m], gs[m], bs[m]];
  }

  function countTextTransitions(frame, x0, y0, x1, y1) {
    const { data, width } = frame;
    let transitions = 0;
    let pixels = 0;
    for (let y = y0; y < y1; y++) {
      let prevL = lum(data[(y * width + x0) * 4], data[(y * width + x0) * 4 + 1], data[(y * width + x0) * 4 + 2]);
      for (let x = x0 + 1; x < x1; x++) {
        const i = (y * width + x) * 4;
        const curL = lum(data[i], data[i + 1], data[i + 2]);
        if (Math.abs(curL - prevL) >= 34) transitions++;
        prevL = curL;
        pixels++;
      }
    }
    return transitions / Math.max(1, pixels);
  }

  // (1) 음성 거탐: 상단 재생 버튼 + 4칸 숫자 입력 슬롯 + 하단 균일 키패드 격자(3x4 / 4x3 / 2x5)
  function scoreVoiceDetector(frame, box, backdrop) {
    const { data, width } = frame;
    const x0 = Math.floor(box.x + box.w * 0.08);
    const x1 = Math.ceil(box.x + box.w * 0.92);
    const y0 = Math.floor(box.y + box.h * 0.44);
    const y1 = Math.ceil(box.y + box.h * 0.92);
    const kw = x1 - x0;
    const kh = y1 - y0;
    if (kw < 24 || kh < 20) return { score: 0 };

    const bgDiff = (r, g, b) => Math.abs(r - backdrop[0]) + Math.abs(g - backdrop[1]) + Math.abs(b - backdrop[2]);
    const rowFill = new Float32Array(kh);
    const colFill = new Float32Array(kw);
    const keyMask = new Uint8Array(kw * kh);

    for (let ly = 0; ly < kh; ly++) {
      const rowOff = (y0 + ly) * width;
      let rHits = 0;
      for (let lx = 0; lx < kw; lx++) {
        const i = (rowOff + x0 + lx) * 4;
        const isKey = bgDiff(data[i], data[i + 1], data[i + 2]) >= 30;
        if (isKey) {
          keyMask[ly * kw + lx] = 1;
          rHits++;
          colFill[lx]++;
        }
      }
      rowFill[ly] = rHits / kw;
    }
    for (let lx = 0; lx < kw; lx++) colFill[lx] /= kh;

    const findBands = (arr, thresh, minLen) => {
      const bands = [];
      let s = -1;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] >= thresh) {
          if (s < 0) s = i;
        } else if (s >= 0) {
          if (i - s >= minLen) bands.push({ start: s, end: i - 1, len: i - s });
          s = -1;
        }
      }
      if (s >= 0 && arr.length - s >= minLen) bands.push({ start: s, end: arr.length - 1, len: arr.length - s });
      return bands;
    };

    const keyRows = findBands(rowFill, 0.35, Math.max(4, Math.round(kh * 0.08)));
    const keyCols = findBands(colFill, 0.32, Math.max(4, Math.round(kw * 0.07)));

    const isValidGrid = (
      (keyRows.length >= 3 && keyRows.length <= 4 && keyCols.length >= 3 && keyCols.length <= 4)
      || (keyRows.length >= 2 && keyRows.length <= 3 && keyCols.length >= 4 && keyCols.length <= 6)
    );
    if (!isValidGrid) return { score: 0 };

    const rowLens = keyRows.map((b) => b.len);
    const colLens = keyCols.map((b) => b.len);
    const rowUniform = Math.max(...rowLens) / Math.max(1, Math.min(...rowLens));
    const colUniform = Math.max(...colLens) / Math.max(1, Math.min(...colLens));
    if (rowUniform > 1.8 || colUniform > 1.8) return { score: 0 };

    // 격자 교차 셀이 실제로 채워진 키 버튼인지 검증
    let filledCells = 0;
    const totalCells = keyRows.length * keyCols.length;
    for (const r of keyRows) {
      for (const c of keyCols) {
        let on = 0;
        let area = 0;
        for (let ly = r.start; ly <= r.end; ly++) {
          for (let lx = c.start; lx <= c.end; lx++) {
            area++;
            if (keyMask[ly * kw + lx]) on++;
          }
        }
        if (on / Math.max(1, area) >= 0.62) filledCells++;
      }
    }
    const cellFillRatio = filledCells / Math.max(1, totalCells);
    if (cellFillRatio < 0.72) return { score: 0 };

    // 상단 영역(v=0.16..0.44): 재생 버튼(채도 높은 버튼) + 4칸 숫자 슬롯 확인
    const upper = sampleRegion(frame, box, 0.08, 0.16, 0.92, 0.44);
    const hasPlayButton = upper.accentRatio >= 0.035 && upper.accentRatio <= 0.42;

    // 4개 가로 슬롯 탐지 (v=0.20..0.44, u=0.08..0.92)
    const sx0 = Math.floor(box.x + box.w * 0.08);
    const sx1 = Math.ceil(box.x + box.w * 0.92);
    const sy0 = Math.floor(box.y + box.h * 0.20);
    const sy1 = Math.ceil(box.y + box.h * 0.44);
    let bestSlots = 0;
    for (let y = sy0; y < sy1; y += 2) {
      const segs = [];
      let s = -1;
      for (let x = sx0; x < sx1; x++) {
        const i = (y * width + x) * 4;
        const on = bgDiff(data[i], data[i + 1], data[i + 2]) >= 34 && !isAccentButtonColor(data[i], data[i + 1], data[i + 2]);
        if (on) {
          if (s < 0) s = x;
        } else if (s >= 0) {
          if (x - s >= 5) segs.push(x - s);
          s = -1;
        }
      }
      if (s >= 0 && sx1 - s >= 5) segs.push(sx1 - s);
      if (segs.length === 4) {
        const ratio = Math.max(...segs) / Math.max(1, Math.min(...segs));
        if (ratio <= 1.6) bestSlots++;
      }
    }
    const hasFourSlots = bestSlots >= 2;

    let score = 0.56 * cellFillRatio;
    if (hasPlayButton) score += 0.24;
    if (hasFourSlots) score += 0.22;
    return {
      score: Math.min(0.99, score),
      details: { keyRows: keyRows.length, keyCols: keyCols.length, cellFillRatio, hasPlayButton, hasFourSlots },
    };
  }

  // (2) 올바른 문장 찾기: 모달 본문에 균등 간격 5개 가로 문장 보기 행
  function scoreCorrectSentence(frame, box, backdrop) {
    const { data, width } = frame;
    const x0 = Math.floor(box.x + box.w * 0.07);
    const x1 = Math.ceil(box.x + box.w * 0.93);
    const y0 = Math.floor(box.y + box.h * 0.17);
    const y1 = Math.ceil(box.y + box.h * 0.88);
    const rw = x1 - x0;
    const rh = y1 - y0;
    if (rw < 30 || rh < 30) return { score: 0 };

    const bgDiff = (r, g, b) => Math.abs(r - backdrop[0]) + Math.abs(g - backdrop[1]) + Math.abs(b - backdrop[2]);
    const rowCov = new Float32Array(rh);

    for (let ly = 0; ly < rh; ly++) {
      const rowOff = (y0 + ly) * width;
      let hits = 0;
      for (let lx = 0; lx < rw; lx++) {
        const i = (rowOff + x0 + lx) * 4;
        if (bgDiff(data[i], data[i + 1], data[i + 2]) >= 24) hits++;
      }
      rowCov[ly] = hits / rw;
    }

    // 수평 폭이 넓은(>= 62%) 연속 행 밴드 추출
    const rawBands = [];
    let s = -1;
    for (let ly = 0; ly < rh; ly++) {
      if (rowCov[ly] >= 0.62) {
        if (s < 0) s = ly;
      } else if (s >= 0) {
        const len = ly - s;
        if (len >= Math.max(4, Math.round(rh * 0.055))) {
          rawBands.push({ start: s, end: ly - 1, len });
        }
        s = -1;
      }
    }
    if (s >= 0) {
      const len = rh - s;
      if (len >= Math.max(4, Math.round(rh * 0.055))) {
        rawBands.push({ start: s, end: rh - 1, len });
      }
    }

    // 맨 아래 확인 버튼 행이 1개 더 잡혀 6개가 되면 상위 5개를 평가
    const bands = rawBands.length === 6 ? rawBands.slice(0, 5) : rawBands;
    if (bands.length !== 5) return { score: 0 };

    const lens = bands.map((b) => b.len);
    const heightUniform = Math.max(...lens) / Math.max(1, Math.min(...lens));
    if (heightUniform > 1.75) return { score: 0 };

    const gaps = [];
    for (let i = 1; i < bands.length; i++) {
      gaps.push(bands[i].start - bands[i - 1].end - 1);
    }
    const minGap = Math.min(...gaps);
    const maxGap = Math.max(...gaps);
    if (minGap < 1 || maxGap / Math.max(1, minGap) > 2.6) return { score: 0 };

    // 각 행 내부가 연속 가로 바(키패드처럼 세로 틈이 많지 않음)이고 문장 글자 획이 있는지 확인
    let rowsWithText = 0;
    let continuousRows = 0;
    for (const band of bands) {
      const midY = y0 + Math.floor((band.start + band.end) / 2);
      let gapCols = 0;
      for (let lx = Math.floor(rw * 0.1); lx < Math.ceil(rw * 0.9); lx++) {
        const i = (midY * width + x0 + lx) * 4;
        if (bgDiff(data[i], data[i + 1], data[i + 2]) < 16) gapCols++;
      }
      if (gapCols / Math.max(1, rw * 0.8) <= 0.18) continuousRows++;

      const textRate = countTextTransitions(
        frame,
        x0 + Math.floor(rw * 0.08),
        y0 + band.start + 1,
        x1 - Math.floor(rw * 0.08),
        y0 + band.end
      );
      if (textRate >= 0.035) rowsWithText++;
    }

    if (continuousRows < 4 || rowsWithText < 4) return { score: 0 };
    const score = Math.min(
      0.98,
      0.52 + (continuousRows / 5) * 0.22 + (rowsWithText / 5) * 0.18 + Math.max(0, 1.75 - heightUniform) * 0.08
    );
    return {
      score,
      details: { rows: bands.length, heightUniform, minGap, maxGap, continuousRows, rowsWithText },
    };
  }

  // (3) 일반 문장 입력 거탐: 상단 제시 문구 박스 + 하단 1줄 입력창 + 확인 버튼
  function scoreTextInput(frame, box, backdrop) {
    const { data, width } = frame;
    const x0 = Math.floor(box.x + box.w * 0.08);
    const x1 = Math.ceil(box.x + box.w * 0.92);
    const rw = x1 - x0;
    const yStart = Math.floor(box.y + box.h * 0.17);
    const yEnd = Math.ceil(box.y + box.h * 0.82);
    const rh = yEnd - yStart;
    if (rw < 30 || rh < 24) return { score: 0 };

    const bgDiff = (r, g, b) => Math.abs(r - backdrop[0]) + Math.abs(g - backdrop[1]) + Math.abs(b - backdrop[2]);
    const rowCov = new Float32Array(rh);
    for (let ly = 0; ly < rh; ly++) {
      const rowOff = (yStart + ly) * width;
      let hits = 0;
      for (let lx = 0; lx < rw; lx++) {
        const i = (rowOff + x0 + lx) * 4;
        if (bgDiff(data[i], data[i + 1], data[i + 2]) >= 28) hits++;
      }
      rowCov[ly] = hits / rw;
    }

    // 수평으로 넓은 서브 박스 구간(제시 문구 박스 + 아래 1줄 입력창) 분리
    const bands = [];
    let s = -1;
    for (let ly = 0; ly < rh; ly++) {
      if (rowCov[ly] >= 0.56) {
        if (s < 0) s = ly;
      } else if (s >= 0) {
        if (ly - s >= Math.max(5, Math.round(box.h * 0.05))) {
          bands.push({ start: s, end: ly - 1, len: ly - s, y0: yStart + s, y1: yStart + ly });
        }
        s = -1;
      }
    }
    if (s >= 0 && rh - s >= Math.max(5, Math.round(box.h * 0.05))) {
      bands.push({ start: s, end: rh - 1, len: rh - s, y0: yStart + s, y1: yStart + rh });
    }

    if (bands.length < 2 || bands.length > 3) return { score: 0 };

    // 위쪽 큰 제시 문구 박스 + 아래쪽 얇고 균일한 1줄 입력창 조합 찾기
    let bestPair = null;
    for (let i = 0; i < bands.length - 1; i++) {
      const promptBand = bands[i];
      const inputBand = bands[i + 1];
      const promptRelH = promptBand.len / box.h;
      const inputRelH = inputBand.len / box.h;
      const gap = inputBand.start - promptBand.end;
      if (promptRelH < 0.14 || promptRelH > 0.44) continue;
      if (inputRelH < 0.06 || inputRelH > 0.19) continue;
      if (gap < 1 || gap > box.h * 0.16) continue;
      if (rw / Math.max(1, inputBand.len) < 2.8) continue;

      // 제시 문구 박스: 글자 획 전환이 충분하되, 생성형 AI 사진처럼 4개 이상 다채로운 색상은 아님
      const promptStats = sampleRegion(
        frame,
        box,
        0.10,
        (promptBand.y0 - box.y) / box.h,
        0.90,
        (promptBand.y1 - box.y) / box.h
      );
      const promptTextRate = countTextTransitions(
        frame,
        x0 + Math.floor(rw * 0.05),
        promptBand.y0 + 2,
        x1 - Math.floor(rw * 0.05),
        promptBand.y1 - 2
      );
      if (promptTextRate < 0.045 || promptStats.activeHueBins >= 5) continue;

      // 1줄 입력창: 안쪽이 깔끔하고 균일함 (낮은 표준편차, 낮은 텍스처 경사)
      const inputStats = sampleRegion(
        frame,
        box,
        0.12,
        (inputBand.y0 + 2 - box.y) / box.h,
        0.88,
        (inputBand.y1 - 2 - box.y) / box.h
      );
      if (inputStats.stdL > 26 || inputStats.meanGrad > 12) continue;

      bestPair = { promptBand, inputBand, promptTextRate, promptStats, inputStats };
      break;
    }

    if (!bestPair) return { score: 0 };

    // 하단 확인 버튼 영역(v=0.75..0.96)
    const bottomStats = sampleRegion(frame, box, 0.15, 0.76, 0.85, 0.95);
    const hasConfirmButton = bottomStats.accentRatio >= 0.05 || bottomStats.stdL >= 18;

    let score = 0.72;
    if (bestPair.promptTextRate >= 0.08) score += 0.08;
    if (bestPair.inputStats.stdL <= 12) score += 0.08;
    if (hasConfirmButton) score += 0.09;
    return {
      score: Math.min(0.97, score),
      details: {
        promptTextRate: Number(bestPair.promptTextRate.toFixed(3)),
        inputStdL: Number(bestPair.inputStats.stdL.toFixed(1)),
        hasConfirmButton,
      },
    };
  }

  // (4) 생성형 AI 거탐: 다채로운 고엔트로피 생성 이미지 뷰포트 + 질문 문구 + 보기/확인 버튼
  function scoreGenerativeAi(frame, box) {
    const imgStats = sampleRegion(frame, box, 0.10, 0.22, 0.90, 0.72);
    if (imgStats.w < 24 || imgStats.h < 20) return { score: 0 };

    // 다채로운 색조(4개 이상 색상군)와 충분한 채도·질감
    if (imgStats.activeHueBins < 4 || imgStats.satRatio < 0.24 || imgStats.meanGrad < 8) {
      return { score: 0 };
    }

    // 4사분면 전체에 시각적 디테일이 고루 분포(단일 소형 도형/텍스트 줄과 구분)
    const quads = [
      sampleRegion(frame, box, 0.12, 0.24, 0.49, 0.47),
      sampleRegion(frame, box, 0.51, 0.24, 0.88, 0.47),
      sampleRegion(frame, box, 0.12, 0.49, 0.49, 0.70),
      sampleRegion(frame, box, 0.51, 0.49, 0.88, 0.70),
    ];
    let richQuads = 0;
    for (const q of quads) {
      if (q.meanGrad >= 6.5 && (q.stdL >= 14 || q.satRatio >= 0.25)) richQuads++;
    }
    if (richQuads < 3) return { score: 0 };

    // 상단 질문 텍스트 또는 하단 선택지/확인 버튼 확인
    const headerText = countTextTransitions(
      frame,
      Math.floor(box.x + box.w * 0.08),
      Math.floor(box.y + box.h * 0.06),
      Math.ceil(box.x + box.w * 0.92),
      Math.ceil(box.y + box.h * 0.22)
    );
    const bottomControls = sampleRegion(frame, box, 0.08, 0.74, 0.92, 0.95);
    const hasBottomControls = bottomControls.accentRatio >= 0.04 || bottomControls.stdL >= 16;
    if (!hasBottomControls) return { score: 0 };

    let score = 0.58 + Math.min(0.18, (imgStats.activeHueBins - 3) * 0.05) + (richQuads / 4) * 0.12;
    if (headerText >= 0.03) score += 0.06;
    if (bottomControls.accentRatio >= 0.06) score += 0.05;
    return {
      score: Math.min(0.98, score),
      details: {
        activeHueBins: imgStats.activeHueBins,
        satRatio: Number(imgStats.satRatio.toFixed(2)),
        richQuads,
        meanGrad: Number(imgStats.meanGrad.toFixed(1)),
      },
    };
  }

  // (5) 투명 도형 찾기: 어둡고 균일한 게임 영역 + 내부의 국소 반투명 발광 도형 + 진행 게이지 바
  function scoreTransparentShape(frame, box) {
    const arena = sampleRegion(frame, box, 0.08, 0.20, 0.92, 0.80);
    if (arena.w < 28 || arena.h < 24) return { score: 0 };

    // 배경은 대체로 어둡고 단조로워야 함 (생성형 AI 다채색 사진과 명확히 구분)
    if (arena.medianL > 105 || arena.activeHueBins >= 4) return { score: 0 };

    const { data, width } = frame;
    let darkBg = 0;
    let glowCount = 0;
    let edgeGlow = 0;
    let minX = arena.x1, maxX = arena.x0, minY = arena.y1, maxY = arena.y0;
    const glowThresh = arena.medianL + 30;

    for (let y = arena.y0 + 2; y < arena.y1 - 2; y++) {
      for (let x = arena.x0 + 2; x < arena.x1 - 2; x++) {
        const i = (y * width + x) * 4;
        const l = lum(data[i], data[i + 1], data[i + 2]);
        if (Math.abs(l - arena.medianL) <= 22) {
          darkBg++;
        } else if (l >= glowThresh) {
          glowCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          // 윤곽선(경계 픽셀) 여부: 상하좌우 중 하나라도 어두우면 외곽선 픽셀
          const lUp = lum(data[((y - 1) * width + x) * 4], data[((y - 1) * width + x) * 4 + 1], data[((y - 1) * width + x) * 4 + 2]);
          const lDn = lum(data[((y + 1) * width + x) * 4], data[((y + 1) * width + x) * 4 + 1], data[((y + 1) * width + x) * 4 + 2]);
          const lLt = lum(data[(y * width + x - 1) * 4], data[(y * width + x - 1) * 4 + 1], data[(y * width + x - 1) * 4 + 2]);
          const lRt = lum(data[(y * width + x + 1) * 4], data[(y * width + x + 1) * 4 + 1], data[(y * width + x + 1) * 4 + 2]);
          if (Math.min(lUp, lDn, lLt, lRt) < glowThresh - 10) edgeGlow++;
        }
      }
    }

    const innerArea = Math.max(1, (arena.w - 4) * (arena.h - 4));
    const darkBgRatio = darkBg / innerArea;
    const glowRatio = glowCount / innerArea;
    if (darkBgRatio < 0.62 || glowRatio < 0.012 || glowRatio > 0.30) return { score: 0 };

    const shapeW = maxX - minX + 1;
    const shapeH = maxY - minY + 1;
    const shapeSpanRatioW = shapeW / arena.w;
    const shapeSpanRatioH = shapeH / arena.h;
    // 국소적인 도형(전체 아레나를 덮는 가로 텍스트나 테두리 잡음이 아님)
    if (shapeSpanRatioW < 0.08 || shapeSpanRatioW > 0.72 || shapeSpanRatioH < 0.10 || shapeSpanRatioH > 0.78) {
      return { score: 0 };
    }
    const outlineRatio = edgeGlow / Math.max(1, glowCount);
    if (outlineRatio < 0.22) return { score: 0 };

    // 하단 또는 상단 진행/타이머 게이지 바 확인
    const gaugeBottom = sampleRegion(frame, box, 0.08, 0.81, 0.92, 0.94);
    const gaugeTop = sampleRegion(frame, box, 0.08, 0.12, 0.92, 0.21);
    const hasGauge = gaugeBottom.accentRatio >= 0.06 || gaugeTop.accentRatio >= 0.06;
    if (!hasGauge) return { score: 0 };

    const score = Math.min(
      0.97,
      0.56 + Math.min(0.16, (darkBgRatio - 0.55) * 0.45) + Math.min(0.14, outlineRatio * 0.25) + 0.11
    );
    return {
      score,
      details: {
        darkBgRatio: Number(darkBgRatio.toFixed(2)),
        glowRatio: Number(glowRatio.toFixed(3)),
        outlineRatio: Number(outlineRatio.toFixed(2)),
        hasGauge,
      },
    };
  }

  // (6) 클릭 거탐: 반투명 이동형 클릭 창(사각 또는 원형 발광 테두리 + 반투명 청/보라 내부 + 클릭 안내)
  function findClickOverlay(frame) {
    if (!frame?.data?.length || frame.width < 120 || frame.height < 80) return null;
    const { data, width, height } = frame;

    // A) 반투명 사각 클릭 창: 선명한 밝은 테두리(청록/금색/흰색) 상단/하단 수평 런 탐색
    const minW = Math.max(44, Math.round(width * 0.12));
    const maxW = Math.round(width * 0.42);
    const minH = Math.max(30, Math.round(height * 0.10));
    const maxH = Math.round(height * 0.38);

    const rimRuns = [];
    for (let y = 2; y < height - minH; y += 2) {
      let s = -1;
      const rowOff = y * width;
      for (let x = 2; x < width - 2; x++) {
        const i = (rowOff + x) * 4;
        const ok = isBrightRim(data[i], data[i + 1], data[i + 2]);
        if (ok) {
          if (s < 0) s = x;
        } else if (s >= 0) {
          const len = x - s;
          if (len >= minW && len <= maxW) rimRuns.push({ y, x1: s, x2: x - 1, w: len });
          s = -1;
        }
      }
      if (s >= 0) {
        const len = width - 2 - s;
        if (len >= minW && len <= maxW) rimRuns.push({ y, x1: s, x2: width - 3, w: len });
      }
    }

    let best = null;
    for (let i = 0; i < rimRuns.length; i++) {
      const top = rimRuns[i];
      for (let j = i + 1; j < rimRuns.length; j++) {
        const bot = rimRuns[j];
        const h = bot.y - top.y + 1;
        if (h < minH) continue;
        if (h > maxH) break;
        if (Math.abs(top.x1 - bot.x1) > 4 || Math.abs(top.x2 - bot.x2) > 4) continue;
        const w = Math.round((top.w + bot.w) / 2);
        const aspect = w / h;
        if (aspect < 0.75 || aspect > 2.4) continue;

        // 좌·우 테두리 발광 연속성 검증
        let leftHits = 0, rightHits = 0, sideSamples = 0;
        for (let py = top.y; py <= bot.y; py += 2) {
          sideSamples++;
          const [lr, lg, lb] = rgbAt(frame, top.x1, py);
          const [rr, rg, rb] = rgbAt(frame, top.x2, py);
          if (isBrightRim(lr, lg, lb)) leftHits++;
          if (isBrightRim(rr, rg, rb)) rightHits++;
        }
        const sideRatio = (leftHits + rightHits) / Math.max(1, sideSamples * 2);
        if (sideRatio < 0.74) continue;

        // 내부: 반투명 청/보라/남색 계열 비율 + 중앙 클릭 안내 문구 전환율 확인
        let coolCount = 0;
        let interiorTotal = 0;
        for (let py = top.y + 4; py < bot.y - 3; py += 2) {
          for (let px = top.x1 + 4; px < top.x2 - 3; px += 2) {
            const idx = (py * width + px) * 4;
            interiorTotal++;
            if (isCoolTranslucent(data[idx], data[idx + 1], data[idx + 2])) coolCount++;
          }
        }
        const coolRatio = coolCount / Math.max(1, interiorTotal);
        if (coolRatio < 0.45) continue;

        const textRate = countTextTransitions(
          frame,
          top.x1 + Math.floor(w * 0.12),
          top.y + Math.floor(h * 0.20),
          top.x2 - Math.floor(w * 0.12),
          bot.y - Math.floor(h * 0.20)
        );
        if (textRate < 0.035) continue;

        // 테두리 바깥과 내부 대비 검증 (단색 밝은 화면 오탐 방지)
        const outTop = rgbAt(frame, top.x1 + w * 0.5, Math.max(0, top.y - 3));
        const inMid = rgbAt(frame, top.x1 + w * 0.5, top.y + h * 0.5);
        const rimMid = rgbAt(frame, top.x1 + w * 0.5, top.y);
        const rimContrast = Math.abs(rimMid[0] - outTop[0]) + Math.abs(rimMid[1] - outTop[1]) + Math.abs(rimMid[2] - outTop[2]);
        const rimInContrast = Math.abs(rimMid[0] - inMid[0]) + Math.abs(rimMid[1] - inMid[1]) + Math.abs(rimMid[2] - inMid[2]);
        if (rimContrast < 45 || rimInContrast < 45) continue;

        const score = Math.min(0.96, 0.58 + sideRatio * 0.18 + Math.min(0.14, coolRatio * 0.18) + Math.min(0.08, textRate));
        if (!best || score > best.score) {
          best = {
            variant: 'clickDetector',
            score,
            box: { x: top.x1, y: top.y, w, h },
            details: { shape: 'translucent-rect', sideRatio: Number(sideRatio.toFixed(2)), coolRatio: Number(coolRatio.toFixed(2)), textRate: Number(textRate.toFixed(3)) },
          };
        }
      }
    }
    if (best) return best;

    // B) 반투명 원형 클릭 창 (이동형)
    const radii = [0.10, 0.13, 0.16, 0.19].map((r) => Math.max(16, Math.round(height * r)));
    const angles = Array.from({ length: 32 }, (_, idx) => ({
      c: Math.cos((idx * Math.PI * 2) / 32),
      s: Math.sin((idx * Math.PI * 2) / 32),
    }));
    const step = Math.max(3, Math.round(height / 65));
    for (const r of radii) {
      for (let cy = r + 2; cy <= height - r - 2; cy += step) {
        for (let cx = r + 2; cx <= width - r - 2; cx += step) {
          // 빠른 4점 사전 검사 (±2px 허용)
          let qHits = 0;
          for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            for (let dr = -2; dr <= 2; dr++) {
              const [pr, pg, pb] = rgbAt(frame, cx + ux * (r + dr), cy + uy * (r + dr));
              if (isBrightRim(pr, pg, pb)) { qHits++; break; }
            }
          }
          if (qHits < 3) continue;

          let rimHits = 0;
          let coolHits = 0;
          for (const a of angles) {
            let hit = false;
            for (const dr of [-2, -1, 0, 1, 2]) {
              const [pr, pg, pb] = rgbAt(frame, cx + a.c * (r + dr), cy + a.s * (r + dr));
              if (isBrightRim(pr, pg, pb)) { hit = true; break; }
            }
            if (hit) rimHits++;
            const [ir, ig, ib] = rgbAt(frame, cx + a.c * r * 0.65, cy + a.s * r * 0.65);
            if (isCoolTranslucent(ir, ig, ib)) coolHits++;
          }
          const rimRatio = rimHits / angles.length;
          const coolRatio = coolHits / angles.length;
          if (rimRatio < 0.75 || coolRatio < 0.58) continue;

          const textRate = countTextTransitions(
            frame,
            Math.floor(cx - r * 0.55),
            Math.floor(cy - r * 0.40),
            Math.ceil(cx + r * 0.55),
            Math.ceil(cy + r * 0.40)
          );
          if (textRate < 0.03) continue;

          const score = Math.min(0.95, 0.55 + rimRatio * 0.22 + coolRatio * 0.14 + Math.min(0.06, textRate));
          if (!best || score > best.score) {
            best = {
              variant: 'clickDetector',
              score,
              box: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 },
              details: { shape: 'translucent-circle', rimRatio: Number(rimRatio.toFixed(2)), coolRatio: Number(coolRatio.toFixed(2)), textRate: Number(textRate.toFixed(3)) },
            };
          }
        }
      }
    }
    return best;
  }

  // ── 프레임 통합 분류기 ─────────────────────────────────────────────
  function detectFrame(frame, enabledMap = null) {
    if (!frame?.data?.length || frame.width < 120 || frame.height < 80) return null;
    const isEnabled = (id) => !enabledMap || enabledMap[id] !== false;

    const modalBoxes = findModalCandidates(frame);
    let best = null;

    for (const box of modalBoxes) {
      const backdrop = modalBackdropColor(frame, box);
      const scores = [];
      if (isEnabled('voiceDetector')) {
        const r = scoreVoiceDetector(frame, box, backdrop);
        if (r.score >= 0.72) scores.push({ variant: 'voiceDetector', ...r });
      }
      if (isEnabled('correctSentence')) {
        const r = scoreCorrectSentence(frame, box, backdrop);
        if (r.score >= 0.72) scores.push({ variant: 'correctSentence', ...r });
      }
      if (isEnabled('textInput')) {
        const r = scoreTextInput(frame, box, backdrop);
        if (r.score >= 0.72) scores.push({ variant: 'textInput', ...r });
      }
      if (isEnabled('generativeAi')) {
        const r = scoreGenerativeAi(frame, box);
        if (r.score >= 0.72) scores.push({ variant: 'generativeAi', ...r });
      }
      if (isEnabled('transparentShape')) {
        const r = scoreTransparentShape(frame, box);
        if (r.score >= 0.72) scores.push({ variant: 'transparentShape', ...r });
      }

      scores.sort((a, b) => b.score - a.score);
      if (scores.length > 0 && (!best || scores[0].score > best.score)) {
        best = {
          variant: scores[0].variant,
          score: scores[0].score,
          box: { x: box.x, y: box.y, w: box.w, h: box.h },
          normalizedBox: {
            x: box.x / frame.width,
            y: box.y / frame.height,
            w: box.w / frame.width,
            h: box.h / frame.height,
          },
          frameSize: { width: frame.width, height: frame.height },
          details: scores[0].details,
        };
      }
    }

    if (!best && isEnabled('clickDetector')) {
      const click = findClickOverlay(frame);
      if (click && click.score >= 0.72) {
        best = {
          variant: 'clickDetector',
          score: click.score,
          box: click.box,
          normalizedBox: {
            x: click.box.x / frame.width,
            y: click.box.y / frame.height,
            w: click.box.w / frame.width,
            h: click.box.h / frame.height,
          },
          frameSize: { width: frame.width, height: frame.height },
          details: click.details,
        };
      }
    }

    if (!best) return null;
    const def = VARIANT_DEFS[best.variant];
    return {
      ...best,
      label: def.label,
      alertText: def.alertText,
      captionTitle: def.captionTitle,
      actionHint: def.actionHint,
    };
  }

  // ── 이벤트 단위 중복 방지 트래커 ───────────────────────────────────
  function createEventId(variant, seq) {
    try {
      if (globalThis.crypto?.randomUUID) {
        return 'ldv_' + variant.slice(0, 4) + '_' + globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 10);
      }
    } catch { /* fallback */ }
    return 'ldv_' + variant.slice(0, 4) + '_' + Date.now().toString(36) + '_' + seq;
  }

  class VariantTracker {
    constructor(options = {}) {
      this.settings = { ...defaultSettings(), ...(options.settings || {}) };
      this.states = new Map();
      this.seq = 0;
      this.onDetect = typeof options.onDetect === 'function' ? options.onDetect : null;
      this.onClear = typeof options.onClear === 'function' ? options.onClear : null;
      this.lastEvent = null;
    }

    setEnabled(id, enabled) {
      if (!Object.hasOwn(VARIANT_DEFS, id)) return false;
      this.settings[id] = Boolean(enabled);
      if (!enabled) this.states.delete(id);
      return true;
    }

    getSettings() {
      return { ...this.settings };
    }

    reset() {
      this.states.clear();
      this.lastEvent = null;
    }

    // 기존 imageAnalyzer가 클릭/도형 팝업을 먼저 포착했을 때도 중복 없이 연결 가능
    observe(frame, now = Date.now(), meta = {}) {
      // 화장한 비올레타 미니게임 활성 중에는 비올레타 전담
      if (meta.violettaActive) return null;

      let detection = detectFrame(frame, this.settings);

      // 프레임에서 직접 분류되지 않았을 때, 기존 imageAnalyzer가 확인한 클릭/도형 구조 보조 연결
      if (!detection && meta.legacyKind) {
        const mapped = mapLegacyPopupKind(meta.legacyKind);
        if (mapped && this.settings[mapped] !== false) {
          const def = VARIANT_DEFS[mapped];
          const b = meta.legacyBox && meta.legacySize
            ? {
                x: meta.legacyBox.x / Math.max(1, meta.legacySize.width),
                y: meta.legacyBox.y / Math.max(1, meta.legacySize.height),
                w: meta.legacyBox.width / Math.max(1, meta.legacySize.width),
                h: meta.legacyBox.height / Math.max(1, meta.legacySize.height),
              }
            : null;
          detection = {
            variant: mapped,
            score: 0.85,
            box: meta.legacyBox || null,
            normalizedBox: b,
            frameSize: meta.legacySize || (frame ? { width: frame.width, height: frame.height } : null),
            details: { bridgedFrom: meta.legacyKind },
            label: def.label,
            alertText: def.alertText,
            captionTitle: def.captionTitle,
            actionHint: def.actionHint,
          };
        }
      }

      // 감지되지 않은 기존 활성 유형의 사라짐 시간 갱신
      for (const [id, st] of this.states.entries()) {
        if (detection && detection.variant === id) continue;
        if (st.active) {
          if (st.disappearSince == null) st.disappearSince = now;
          const absentResetMs = VARIANT_DEFS[id].absentResetMs;
          if (now - st.disappearSince >= absentResetMs) {
            st.active = false;
            st.disappearSince = null;
            this.onClear?.(id, st);
          }
        }
      }

      if (!detection) return null;

      const id = detection.variant;
      const def = VARIANT_DEFS[id];
      let st = this.states.get(id);
      if (!st) {
        st = { active: false, eventId: null, firstSeenAt: 0, lastSeenAt: 0, alertedAt: -Infinity, disappearSince: null, box: null };
        this.states.set(id, st);
      }

      st.lastSeenAt = now;
      st.disappearSince = null;
      st.box = detection.normalizedBox;

      if (st.active) {
        // 같은 팝업 이벤트 유지 중 (클릭 창이 이동해도 중복 발송 차단)
        return { ...detection, eventId: st.eventId, duplicate: true, detectedAt: now };
      }

      // 새 이벤트 발생: 첫 감지 프레임에서 즉시 알림 생성
      st.active = true;
      st.firstSeenAt = now;
      st.alertedAt = now;
      st.eventId = createEventId(id, ++this.seq);

      const event = {
        ...detection,
        eventId: st.eventId,
        duplicate: false,
        detectedAt: now,
        ocrText: typeof meta.ocrText === 'string' && meta.ocrText.trim() ? meta.ocrText.trim() : '',
      };
      this.lastEvent = event;
      this.onDetect?.(event);
      return event;
    }
  }

  function mapLegacyPopupKind(kind) {
    if (kind === 'click-instruction-panel' || kind === 'circular-click-game') return 'clickDetector';
    if (kind === 'shape-panel-layout') return 'transparentShape';
    return null;
  }

  // ── 선명한 팝업 영역 크롭 (PNG/JPEG data URL + Blob) ────────────────
  function dataUrlToBlob(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      throw Error('invalid data URL');
    }
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw Error('malformed data URL');
    const header = dataUrl.slice(5, comma);
    const mimeMatch = /^([^;]+)/.exec(header);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
    const isBase64 = /;base64$/i.test(header);
    const payload = dataUrl.slice(comma + 1);
    let bytes;
    if (isBase64) {
      if (typeof atob === 'function') {
        const bin = atob(payload);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else if (typeof Buffer === 'function') {
        bytes = new Uint8Array(Buffer.from(payload, 'base64'));
      } else {
        throw Error('base64 decode unavailable');
      }
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload));
    }
    if (typeof Blob === 'function') return new Blob([bytes], { type: mimeType });
    return { size: bytes.byteLength, type: mimeType, bytes };
  }

  function computeCropRect(srcW, srcH, normalizedBox, padRatio = 0.08) {
    if (!normalizedBox || !Number.isFinite(normalizedBox.w) || !Number.isFinite(normalizedBox.h)
      || normalizedBox.w <= 0.02 || normalizedBox.h <= 0.02) {
      return { x: 0, y: 0, w: srcW, h: srcH, isFullFrame: true };
    }
    const rawX = normalizedBox.x * srcW;
    const rawY = normalizedBox.y * srcH;
    const rawW = normalizedBox.w * srcW;
    const rawH = normalizedBox.h * srcH;
    const padX = Math.max(12, rawW * padRatio);
    const padY = Math.max(12, rawH * padRatio);
    const x0 = clamp(Math.floor(rawX - padX), 0, Math.max(0, srcW - 1));
    const y0 = clamp(Math.floor(rawY - padY), 0, Math.max(0, srcH - 1));
    const x1 = clamp(Math.ceil(rawX + rawW + padX), x0 + 1, srcW);
    const y1 = clamp(Math.ceil(rawY + rawH + padY), y0 + 1, srcH);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, isFullFrame: false };
  }

  function cropVariantPhoto(source, normalizedBox, options = {}) {
    const doc = options.document || globalThis.document;
    if (!doc?.createElement) throw Error('canvas unavailable');

    let drawable = source;
    let srcW = source?.videoWidth || source?.width || 0;
    let srcH = source?.videoHeight || source?.height || 0;

    // Raw ImageData fallback when video is unavailable
    if (source?.data && source.width && source.height && typeof source.getContext !== 'function') {
      const tmp = doc.createElement('canvas');
      tmp.width = source.width;
      tmp.height = source.height;
      tmp.getContext('2d').putImageData(source, 0, 0);
      drawable = tmp;
      srcW = source.width;
      srcH = source.height;
    }

    if (!drawable || srcW <= 0 || srcH <= 0) throw Error('source frame unavailable');

    const cropRect = computeCropRect(srcW, srcH, normalizedBox, options.padRatio ?? 0.08);
    const maxDim = options.maxDim || 1080;
    let outW = cropRect.w;
    let outH = cropRect.h;
    // 글자 가독성을 위해 너무 작으면 최대 1.5배 확대, 너무 크면 maxDim 이하로 축소
    if (Math.max(outW, outH) < 520) {
      const up = Math.min(1.5, 520 / Math.max(outW, outH));
      outW = Math.round(outW * up);
      outH = Math.round(outH * up);
    }
    if (Math.max(outW, outH) > maxDim) {
      const down = maxDim / Math.max(outW, outH);
      outW = Math.max(1, Math.round(outW * down));
      outH = Math.max(1, Math.round(outH * down));
    }

    const canvas = doc.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (ctx.imageSmoothingQuality !== undefined) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawable, cropRect.x, cropRect.y, cropRect.w, cropRect.h, 0, 0, outW, outH);

    const preferMime = options.mimeType || 'image/png';
    let dataUrl = '';
    if (typeof canvas.toDataURL === 'function') {
      dataUrl = canvas.toDataURL(preferMime, preferMime === 'image/jpeg' ? 0.92 : undefined);
      // PNG가 2MB를 넘으면 고화질 JPEG로 전환해 전송 지연을 줄인다.
      if (preferMime === 'image/png' && dataUrl.length > 2_600_000) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      }
    }
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw Error('photo encoding failed');
    }
    const blob = dataUrlToBlob(dataUrl);
    const mimeType = blob.type || preferMime;
    return { dataUrl, blob, mimeType, cropRect, width: outW, height: outH };
  }

  function formatVariantCaption(event, now = new Date()) {
    const def = VARIANT_DEFS[event?.variant];
    const header = event?.alertText || def?.alertText || '🚨 거짓말탐지기 감지';
    const time = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      dateStyle: 'short',
      timeStyle: 'medium',
      hour12: false,
    }).format(now);
    const lines = [header, '────────────'];
    if (event?.ocrText) {
      lines.push('🔤 인식 문구: ' + event.ocrText);
    }
    if (def?.actionHint) {
      lines.push('👉 ' + def.actionHint);
    }
    lines.push('ℹ️ 알림 전용 · 게임 창에서 직접 입력/선택하세요');
    lines.push('🕒 ' + time + ' (한국 시간)');
    return lines.join('\n').slice(0, 1024);
  }

  const exportsObj = {
    STORAGE_KEY,
    VARIANT_DEFS,
    VARIANT_ORDER,
    defaultSettings,
    loadSettings,
    saveSettings,
    hasFastSignal,
    findModalCandidates,
    findClickOverlay,
    detectFrame,
    mapLegacyPopupKind,
    VariantTracker,
    computeCropRect,
    dataUrlToBlob,
    cropVariantPhoto,
    formatVariantCaption,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
    return;
  }

  // ── 브라우저 런타임 바인딩 ─────────────────────────────────────────
  const tracker = new VariantTracker({ settings: loadSettings() });
  const statusBanner = document.getElementById('lie-detector-variant-status');
  const summaryEl = document.getElementById('lie-detector-variants-summary');
  const lastEl = document.getElementById('lie-detector-variants-last');

  function updateSummaryUI(lastText) {
    if (summaryEl) {
      const settings = tracker.getSettings();
      const onCount = VARIANT_ORDER.filter((id) => settings[id]).length;
      summaryEl.textContent = `거탐 전 유형 텔레그램 알림 (알림 전용 · ${onCount}/${VARIANT_ORDER.length} 켜짐)`;
    }
    if (lastEl && lastText !== undefined) {
      lastEl.textContent = lastText;
    }
  }

  function bindVariantToggles() {
    const settings = tracker.getSettings();
    for (const id of VARIANT_ORDER) {
      const checkbox = document.getElementById('toggle-variant-' + id);
      if (!checkbox) continue;
      checkbox.checked = Boolean(settings[id]);
      checkbox.addEventListener('change', () => {
        tracker.setEnabled(id, checkbox.checked);
        saveSettings(tracker.getSettings());
        updateSummaryUI();
      });
    }
    updateSummaryUI('대기 중 · 감지 시 즉시 사진+알림 전송 (자동 입력 없음)');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindVariantToggles, { once: true });
  } else {
    bindVariantToggles();
  }

  function stop() {
    tracker.reset();
    if (statusBanner) {
      statusBanner.hidden = true;
      statusBanner.textContent = '';
    }
    updateSummaryUI('대기 중 · 감지 시 즉시 사진+알림 전송 (자동 입력 없음)');
  }

  function scan(frame, videoEl, meta = {}) {
    if (!frame?.data?.length) return null;
    const event = tracker.observe(frame, Date.now(), {
      violettaActive: Boolean(meta.violettaActive),
    });
    if (!event) {
      if (statusBanner && !statusBanner.hidden && !Array.from(tracker.states.values()).some((s) => s.active)) {
        statusBanner.hidden = true;
      }
      return null;
    }

    if (statusBanner) {
      statusBanner.textContent = event.alertText;
      statusBanner.hidden = false;
    }
    updateSummaryUI(`최근 감지: ${event.label}`);

    if (!event.duplicate) {
      let photo = null;
      try {
        photo = cropVariantPhoto(videoEl?.videoWidth ? videoEl : frame, event.normalizedBox);
      } catch {
        // 사진 크롭 실패 시 텍스트 폴백 전송을 위해 null로 넘긴다.
        photo = null;
      }
      try {
        window.lieDetectorVariants.send?.(event, photo);
      } catch { /* 알림 전송 오류는 프레임 루프를 중단하지 않는다. */ }
    }
    return event;
  }

  window.lieDetectorVariants = {
    ...exportsObj,
    tracker,
    scan,
    stop,
    getSettings: () => tracker.getSettings(),
    setEnabled(id, enabled) {
      const ok = tracker.setEnabled(id, enabled);
      if (ok) {
        saveSettings(tracker.getSettings());
        const checkbox = document.getElementById('toggle-variant-' + id);
        if (checkbox) checkbox.checked = Boolean(enabled);
        updateSummaryUI();
      }
      return ok;
    },
    send: null,
  };
})();
