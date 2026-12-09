/**
 * 사용자가 제공한 실제 거짓말 탐지기 29장과 이벤트 장비 합성창 음성 4장을 기준으로 한
 * 거탐 전용 구조 검증기다. 색상 템플릿 한 점수만으로 확정하지 않고,
 * 팝업 유형별 색 구조 또는 고유 미니게임 구조가 함께 보일 때만 확정한다.
 */
(() => {
  const analyzer = window.imageAnalyzer;
  if (!analyzer) return;

  const proto = analyzer.constructor.prototype;

  /**
   * 기존 매처는 네 템플릿을 모두 훑고도 전역 최저 한 개만 남겼다. 배경 UI가
   * 우연히 더 닮으면 실제 거탐 후보가 사라지므로, 같은 적분 영상과 같은 한 번의
   * 전수 탐색에서 유형별 최선 후보를 함께 보존한다.
   */
  proto.findPopupTemplateMatch = function findAllPopupTemplateMatches(imageData) {
    const templates = window.POPUP_TEMPLATES;
    if (!templates || !imageData?.data?.length) {
      return {
        found: false,
        type: '',
        confidence: 0,
        score: Infinity,
        normalizedScore: Infinity,
        templateCandidates: []
      };
    }

    const { width, height } = imageData;
    const integrals = this.buildPopupRgbIntegrals(imageData);
    const heightScale = height / 135;
    const searchHeights = [...new Set(
      [32, 40, 48, 58, 70, 84, 98]
        .map((value) => Math.max(18, Math.round(value * heightScale)))
        .filter((value) => value < height)
    )];
    const templateCandidates = [];
    let globalBest = {
      found: false,
      type: '',
      confidence: 0,
      score: Infinity,
      normalizedScore: Infinity
    };

    for (const template of Object.values(templates)) {
      let typeBest = {
        found: false,
        type: template.type,
        confidence: 0,
        score: Infinity,
        normalizedScore: Infinity
      };

      for (const candidateHeight of searchHeights) {
        const candidateWidth = Math.round(candidateHeight * template.aspect);
        if (candidateWidth >= width) continue;

        for (let y = 0; y <= height - candidateHeight; y += 3) {
          for (let x = 0; x <= width - candidateWidth; x += 3) {
            let difference = 0;
            for (let gridY = 0; gridY < 8; gridY++) {
              const y1 = y + Math.floor(candidateHeight * gridY / 8);
              const y2 = y + Math.floor(candidateHeight * (gridY + 1) / 8);
              for (let gridX = 0; gridX < 8; gridX++) {
                const x1 = x + Math.floor(candidateWidth * gridX / 8);
                const x2 = x + Math.floor(candidateWidth * (gridX + 1) / 8);
                const expected = template.pixels[gridY][gridX];
                for (let channel = 0; channel < 3; channel++) {
                  const actual = this.popupRgbCellMean(
                    integrals[channel],
                    width,
                    x1,
                    y1,
                    x2,
                    y2
                  );
                  difference += Math.abs(actual - expected[channel]);
                }
              }
            }

            const score = difference / (8 * 8 * 3);
            const normalizedScore = score / template.threshold;
            if (normalizedScore < typeBest.normalizedScore) {
              typeBest = {
                found: normalizedScore <= 1,
                type: template.type,
                templateKey: template.type,
                score,
                normalizedScore,
                confidence: Math.max(0, 1 - normalizedScore),
                x,
                y,
                width: candidateWidth,
                height: candidateHeight
              };
            }
          }
        }
      }

      templateCandidates.push(typeBest);
      if (typeBest.normalizedScore < globalBest.normalizedScore) globalBest = typeBest;
    }

    return { ...globalBest, templateCandidates };
  };

  const candidateColorEvidence = (imageData, match) => {
    if (!imageData?.data?.length || !Number.isFinite(match?.x)
      || !Number.isFinite(match?.width) || !Number.isFinite(match?.height)) {
      return null;
    }

    const { data, width, height } = imageData;
    const startX = Math.max(0, Math.floor(match.x));
    const startY = Math.max(0, Math.floor(match.y));
    const endX = Math.min(width, Math.ceil(match.x + match.width));
    const endY = Math.min(height, Math.ceil(match.y + match.height));
    const counts = {
      pixels: 0,
      dark: 0,
      bright: 0,
      red: 0,
      cyan: 0,
      blue: 0,
      green: 0,
      pink: 0,
      yellow: 0,
      neutral: 0
    };

    for (let y = startY; y < endY; y++) {
      for (let x = startX; x < endX; x++) {
        const index = (y * width + x) * 4;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        counts.pixels++;
        if (r < 75 && g < 85 && b < 95) counts.dark++;
        if (r > 175 && g > 175 && b > 170) counts.bright++;
        if (r >= 130 && r - g >= 35 && r - b >= 25) counts.red++;
        if (g > 85 && b > 90 && g > r * 1.15 && b > r * 1.15) counts.cyan++;
        if (b > 85 && b > r * 1.25 && g > r * 1.1) counts.blue++;
        if (g > 105 && g > r * 1.25 && g > b * 1.15) counts.green++;
        if (r > 145 && b > 105 && r > g * 1.25) counts.pink++;
        if (r > 145 && g > 105 && b < 100 && r > b * 1.6) counts.yellow++;
        if (Math.max(r, g, b) - Math.min(r, g, b) <= 15) counts.neutral++;
      }
    }

    const total = Math.max(1, counts.pixels);
    const ratios = {};
    for (const key of Object.keys(counts)) {
      if (key !== 'pixels') ratios[key] = counts[key] / total;
    }
    return ratios;
  };

  const buildBannerIntegrals = (imageData) => {
    const { data, width, height } = imageData;
    const stride = width + 1;
    const size = stride * (height + 1);
    const keys = ['dark', 'purple', 'gold', 'cyan'];
    const sums = Object.fromEntries(keys.map((key) => [key, new Uint32Array(size)]));

    for (let y = 1; y <= height; y++) {
      const row = { dark: 0, purple: 0, gold: 0, cyan: 0 };
      for (let x = 1; x <= width; x++) {
        const pixel = ((y - 1) * width + x - 1) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        if (r < 85 && g < 90 && b < 100) row.dark++;
        if (r >= 55 && b >= 65 && b - g >= 15 && r - g >= 5) row.purple++;
        if (r >= 130 && g >= 90 && b <= 110 && r - b >= 35) row.gold++;
        if (b >= 95 && g >= 85 && r <= 100 && b - r >= 20) row.cyan++;
        const position = y * stride + x;
        for (const key of keys) {
          sums[key][position] = sums[key][position - stride] + row[key];
        }
      }
    }
    return sums;
  };

  const integralRatio = (integral, imageWidth, x, y, width, height) => {
    const stride = imageWidth + 1;
    const x2 = x + width;
    const y2 = y + height;
    const count = integral[y2 * stride + x2] - integral[y * stride + x2]
      - integral[y2 * stride + x] + integral[y * stride + x];
    return count / Math.max(1, width * height);
  };

  const findFramedActivationBanner = (imageData) => {
    const { width, height } = imageData;
    const sums = buildBannerIntegrals(imageData);
    // 캔버스가 화면비를 보존하므로 UI 크기는 너비가 아니라 높이 배율로
    // 환산한다. 실제 width는 탐색 가능한 x 범위에만 사용한다.
    const baseScale = height / 135;
    let best = null;

    const heights = [14, 18, 22, 26].map((value) => Math.max(8, Math.round(value * baseScale)));
    const widths = [76, 92, 108, 124, 140].map((value) => Math.max(40, Math.round(value * baseScale)));
    const stepX = Math.max(2, Math.round(3 * baseScale));
    const stepY = Math.max(1, Math.round(2 * baseScale));
    const maxY = Math.min(height, Math.round(height * 0.62));

    for (const candidateHeight of new Set(heights)) {
      if (candidateHeight >= height) continue;
      for (const candidateWidth of new Set(widths)) {
        if (candidateWidth >= width || candidateWidth / candidateHeight < 4.2) continue;
        for (let y = 1; y <= Math.min(height - candidateHeight, maxY); y += stepY) {
          for (let x = 1; x <= width - candidateWidth - 1; x += stepX) {
            const dark = integralRatio(sums.dark, width, x, y, candidateWidth, candidateHeight);
            const purple = integralRatio(sums.purple, width, x, y, candidateWidth, candidateHeight);
            if (dark < 0.52 || purple < 0.44) continue;
            const gold = integralRatio(sums.gold, width, x, y, candidateWidth, candidateHeight);
            const cyan = integralRatio(sums.cyan, width, x, y, candidateWidth, candidateHeight);
            const insetX = Math.max(1, Math.round(2 * baseScale));
            const insetY = Math.max(1, Math.round(2 * baseScale));
            const innerWidth = candidateWidth - insetX * 2;
            const innerHeight = candidateHeight - insetY * 2;
            const innerDark = integralRatio(
              sums.dark,
              width,
              x + insetX,
              y + insetY,
              innerWidth,
              innerHeight
            );
            const innerPurple = integralRatio(
              sums.purple,
              width,
              x + insetX,
              y + insetY,
              innerWidth,
              innerHeight
            );
            const fullArea = candidateWidth * candidateHeight;
            const innerArea = innerWidth * innerHeight;
            const borderArea = Math.max(1, fullArea - innerArea);
            const borderPurple = (purple * fullArea - innerPurple * innerArea) / borderArea;
            // 실제 발동 안내는 검은 내부와 보라 테두리가 모두 연속된다.
            // 사냥 배경의 보라 몬스터/스킬 글자는 전체 색 비율만 비슷할 뿐
            // 내부 암부와 테두리 중 하나 이상이 끊겨 여기서 제외된다.
            if (dark < 0.64 || innerDark < 0.66 || borderPurple < 0.39) continue;
            const confidence = dark * 0.48 + purple * 0.48
              + Math.min(0.08, gold) * 0.35 + Math.min(0.10, cyan) * 0.15;
            const bannerMargins = [
              Math.min(1, Math.max(0, (dark - 0.64) / 0.20)),
              Math.min(1, Math.max(0, (innerDark - 0.66) / 0.20)),
              Math.min(1, Math.max(0, (borderPurple - 0.39) / 0.30))
            ];
            const structuralStrength = 0.60
              + bannerMargins.reduce((sum, value) => sum + value, 0) / bannerMargins.length * 0.40;
            if (!best || confidence > best.confidence) {
              best = {
                found: true,
                kind: 'activation-banner',
                type: '발동 안내형 거짓말 탐지기',
                confidence,
                structuralStrength,
                x,
                y,
                width: candidateWidth,
                height: candidateHeight,
                darkRatio: dark,
                purpleRatio: purple,
                innerDarkRatio: innerDark,
                borderPurpleRatio: borderPurple,
                goldRatio: gold,
                cyanRatio: cyan
              };
            }
          }
        }
      }
    }
    return best;
  };

  // 2026-08-20 실제 영상 2개와 사용자가 잘라 준 클릭 준비 패널 3장을 기준으로
  // 만든 8x8 색 배치다. 원본 영상/스크린샷은 저장소에 넣지 않는다.
  const CLICK_PROMPT_COLOR_PROFILE = [[[95,120,153],[95,111,142],[79,76,114],[111,97,111],[101,83,122],[73,76,119],[76,95,138],[94,102,130]],[[71,100,134],[74,80,108],[92,80,113],[119,93,106],[121,84,119],[115,81,126],[90,74,120],[74,74,108]],[[87,102,124],[81,76,101],[111,91,100],[122,95,103],[129,93,107],[134,88,119],[112,75,127],[50,44,84]],[[97,103,122],[81,77,95],[102,85,95],[107,89,99],[109,82,105],[118,80,118],[112,72,122],[72,61,83]],[[104,97,136],[87,86,94],[121,104,81],[120,101,90],[132,113,109],[122,89,109],[111,73,121],[97,87,107]],[[107,88,151],[93,90,97],[114,100,82],[117,95,91],[127,101,96],[128,94,105],[113,84,124],[82,89,104]],[[132,94,153],[116,94,124],[106,95,94],[106,88,93],[112,92,103],[123,95,116],[130,118,154],[118,123,152]],[[145,113,111],[172,151,121],[181,157,114],[163,123,106],[160,129,103],[162,141,115],[178,150,132],[172,146,111]]];

  const findClickInstructionPanel = (imageData) => {
    const { data, width, height } = imageData;
    const baseScale = height / 135;
    const stride = width + 1;
    const integralSize = stride * (height + 1);
    const yellow = new Uint32Array(integralSize);
    const tint = new Uint32Array(integralSize);
    const rgb = [0, 1, 2].map(() => new Uint32Array(integralSize));

    for (let y = 1; y <= height; y++) {
      let rowYellow = 0;
      let rowTint = 0;
      for (let x = 1; x <= width; x++) {
        const pixel = ((y - 1) * width + x - 1) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        if (r > 145 && g > 105 && b < 115 && r > b * 1.35 && g > b * 1.05) {
          rowYellow++;
        }
        if (r >= 55 && b >= 55 && (r - g >= 7 || b - g >= 10)) rowTint++;
        const position = y * stride + x;
        yellow[position] = yellow[position - stride] + rowYellow;
        tint[position] = tint[position - stride] + rowTint;
        for (let channel = 0; channel < 3; channel++) {
          rgb[channel][position] = rgb[channel][position - stride]
            + rgb[channel][position - 1]
            - rgb[channel][position - stride - 1]
            + data[pixel + channel];
        }
      }
    }

    const sumRect = (integral, x, y, candidateWidth, candidateHeight) => {
      const x2 = x + candidateWidth;
      const y2 = y + candidateHeight;
      return integral[y2 * stride + x2] - integral[y2 * stride + x]
        - integral[y * stride + x2] + integral[y * stride + x];
    };
    const candidates = [];
    const heights = [22, 26, 30]
      .map((value) => Math.max(16, Math.round(value * baseScale)))
      .filter((value, index, values) => values.indexOf(value) === index && value < height);
    const step = Math.max(2, Math.round(3 * baseScale));
    const pixelScale = baseScale * baseScale;
    const activeBandMinimum = Math.max(3, Math.round(3 * pixelScale));

    for (const candidateHeight of heights) {
      for (const aspect of [0.88, 1, 1.12]) {
        const candidateWidth = Math.round(candidateHeight * aspect);
        if (candidateWidth >= width) continue;
        for (let y = 0; y <= height - candidateHeight; y += step) {
          for (let x = 0; x <= width - candidateWidth; x += step) {
            const bandCounts = [];
            for (let band = 0; band < 5; band++) {
              const bandY1 = y + Math.floor(candidateHeight * band / 5);
              const bandY2 = y + Math.floor(candidateHeight * (band + 1) / 5);
              bandCounts.push(sumRect(
                yellow,
                x,
                bandY1,
                candidateWidth,
                bandY2 - bandY1
              ));
            }
            const totalYellow = bandCounts.reduce((sum, value) => sum + value, 0);
            const activeBands = bandCounts.filter((value) => value >= activeBandMinimum).length;
            const lowerActiveBands = bandCounts.slice(1)
              .filter((value) => value >= activeBandMinimum).length;
            if (activeBands < 4 || lowerActiveBands < 3
              || totalYellow < 45 * pixelScale || totalYellow > 135 * pixelScale) continue;

            const tintRatio = sumRect(
              tint,
              x,
              y,
              candidateWidth,
              candidateHeight
            ) / (candidateWidth * candidateHeight);
            const balance = 1 - Math.max(...bandCounts) / Math.max(1, totalYellow);
            if (tintRatio < 0.90 || balance < 0.52) continue;

            const layoutScore = activeBands * 1.5 + lowerActiveBands
              + Math.min(4, totalYellow / Math.max(1, 8 * pixelScale))
              + tintRatio * 3 + balance * 2;
            candidates.push({
              x,
              y,
              width: candidateWidth,
              height: candidateHeight,
              bandCounts,
              totalYellow,
              tintRatio,
              balance,
              layoutScore
            });
            // 전체 화면을 보되, 뒤의 색 프로필 비교는 배치 점수가 높은 후보만 수행한다.
            if (candidates.length >= 240) {
              candidates.sort((left, right) => right.layoutScore - left.layoutScore);
              candidates.length = 120;
            }
          }
        }
      }
    }

    candidates.sort((left, right) => right.layoutScore - left.layoutScore);
    candidates.length = Math.min(candidates.length, 80);
    let best = null;
    for (const candidate of candidates) {
      let difference = 0;
      for (let gridY = 0; gridY < 8; gridY++) {
        for (let gridX = 0; gridX < 8; gridX++) {
          const x1 = candidate.x + Math.floor(candidate.width * gridX / 8);
          const x2 = candidate.x + Math.floor(candidate.width * (gridX + 1) / 8);
          const y1 = candidate.y + Math.floor(candidate.height * gridY / 8);
          const y2 = candidate.y + Math.floor(candidate.height * (gridY + 1) / 8);
          const area = Math.max(1, (x2 - x1) * (y2 - y1));
          for (let channel = 0; channel < 3; channel++) {
            const actual = sumRect(rgb[channel], x1, y1, x2 - x1, y2 - y1) / area;
            difference += Math.abs(actual - CLICK_PROMPT_COLOR_PROFILE[gridY][gridX][channel]);
          }
        }
      }
      const colorScore = difference / (8 * 8 * 3);
      const combinedScore = colorScore - candidate.layoutScore * 0.8;
      if (!best || combinedScore < best.combinedScore) {
        best = { ...candidate, colorScore, combinedScore };
      }
    }

    if (!best) return null;
    const yellowColumnCounts = new Uint16Array(best.width);
    const yellowRowCounts = new Uint16Array(best.height);
    let horizontalYellowLinks = 0;
    for (let localY = 0; localY < best.height; localY++) {
      let previousYellow = false;
      for (let localX = 0; localX < best.width; localX++) {
        const pixel = ((best.y + localY) * width + best.x + localX) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        const isYellow = r > 145 && g > 105 && b < 115
          && r > b * 1.35 && g > b * 1.05;
        if (isYellow) {
          yellowColumnCounts[localX]++;
          yellowRowCounts[localY]++;
          if (previousYellow) horizontalYellowLinks++;
        }
        previousYellow = isYellow;
      }
    }
    const linePixelMinimum = Math.max(2, Math.round(2 * baseScale));
    const activeYellowColumns = [...yellowColumnCounts]
      .filter((count) => count >= linePixelMinimum).length;
    const activeYellowRows = [...yellowRowCounts]
      .filter((count) => count >= linePixelMinimum).length;
    const yellowColumnCoverage = activeYellowColumns / best.width;
    const horizontalYellowRatio = horizontalYellowLinks / Math.max(1, best.totalYellow);

    // 실제 클릭 준비 패널은 보라 별빛 바탕이 거의 전 영역에 이어지고,
    // 노란 안내 문자가 여러 행·열에 짧은 가로획을 만든다. 몬스터 갑옷과
    // 공격 이펙트는 색 프로필이 비슷해도 노란 윤곽이 성기거나 한 방향으로
    // 길게 이어지므로 이 문자 구조를 동시에 만족하지 못한다.
    if (best.combinedScore > 12 || best.colorScore > 24.5
      || best.tintRatio < 0.90
      || best.totalYellow < 45 * pixelScale
      || activeYellowRows < Math.max(7, Math.round(7 * baseScale))
      || yellowColumnCoverage < 0.46
      || horizontalYellowRatio < 0.34) return null;
    return {
      found: true,
      kind: 'click-instruction-panel',
      type: '클릭 준비형 거짓말 탐지기',
      confidence: Math.min(1, Math.max(0.60, 1 - best.combinedScore / 30)),
      structuralStrength: Math.min(1, 0.72 + Math.max(0, 12 - best.combinedScore) / 30),
      x: best.x,
      y: best.y,
      width: best.width,
      height: best.height,
      bandCounts: best.bandCounts,
      totalYellow: best.totalYellow,
      tintRatio: best.tintRatio,
      activeYellowRows,
      yellowColumnCoverage,
      horizontalYellowRatio,
      colorScore: best.colorScore,
      combinedScore: best.combinedScore
    };
  };

  const buildLuminance = (imageData) => {
    const { data, width, height } = imageData;
    const luminance = new Float32Array(width * height);
    for (let index = 0, pixel = 0; index < luminance.length; index++, pixel += 4) {
      luminance[index] = data[pixel] * 0.299 + data[pixel + 1] * 0.587 + data[pixel + 2] * 0.114;
    }
    return luminance;
  };

  const findCircularClickDetector = (imageData) => {
    const { data, width, height } = imageData;
    // 이 구조는 240x135 운영 입력에서 지름 약 84px이다. 다른 입력도 같은 비율로 환산한다.
    // 화면비 보존 캔버스에서는 UI의 기하 크기가 세로 배율을 따른다.
    // 16:10의 좁은 너비를 크기 배율에 섞으면 실제 원을 10% 작게 찾아 놓친다.
    const baseScale = height / 135;
    const radii = [38, 42, 46]
      .map((value) => Math.max(18, Math.round(value * baseScale)))
      .filter((value, index, all) => all.indexOf(value) === index && value * 2 < Math.min(width, height));
    if (!radii.length) return null;

    const luminance = buildLuminance(imageData);
    const sample = (x, y) => luminance[
      Math.max(0, Math.min(height - 1, Math.round(y))) * width
      + Math.max(0, Math.min(width - 1, Math.round(x)))
    ];
    const angles = Array.from({ length: 48 }, (_, index) => ({
      cos: Math.cos(index * Math.PI * 2 / 48),
      sin: Math.sin(index * Math.PI * 2 / 48)
    }));
    const step = Math.max(2, Math.round(3 * baseScale));
    let best = null;

    for (const radius of radii) {
      for (let centerY = radius; centerY <= height - radius; centerY += step) {
        for (let centerX = radius; centerX <= width - radius; centerX += step) {
          // 원주 계산은 후보당 수백 번의 밝기 샘플이 필요하다. 먼저 성긴 내부
          // 색 표본으로 청회색 원판 가능성이 없는 대부분의 좌표를 제거한다.
          let sparseBlue = 0;
          let sparsePurple = 0;
          let sparseCount = 0;
          for (const ratio of [0.28, 0.52, 0.78]) {
            for (let sparseIndex = 0; sparseIndex < 16; sparseIndex++) {
              const sparseAngle = sparseIndex * Math.PI * 2 / 16;
              const sparseX = Math.max(0, Math.min(
                width - 1,
                Math.round(centerX + Math.cos(sparseAngle) * radius * ratio)
              ));
              const sparseY = Math.max(0, Math.min(
                height - 1,
                Math.round(centerY + Math.sin(sparseAngle) * radius * ratio)
              ));
              const sparsePixel = (sparseY * width + sparseX) * 4;
              const sparseRed = data[sparsePixel];
              const sparseGreen = data[sparsePixel + 1];
              const sparseBlueValue = data[sparsePixel + 2];
              sparseCount++;
              if (sparseBlueValue > sparseRed + 18 && sparseBlueValue > sparseGreen + 8) {
                sparseBlue++;
              }
              if (sparseRed >= 55 && sparseBlueValue >= 65
                && sparseBlueValue - sparseGreen >= 15 && sparseRed - sparseGreen >= 5) {
                sparsePurple++;
              }
            }
          }
          if (sparseBlue / sparseCount < 0.56 || sparsePurple / sparseCount > 0.36) continue;

          let edge15 = 0;
          let edge25 = 0;
          let neutralEdge = 0;
          let brightEdge = 0;
          let innerSum = 0;
          let outerSum = 0;
          const edgeRadii = [];
          const edgePolarities = [];

          for (const angle of angles) {
            let previous = sample(
              centerX + angle.cos * (radius - 4 * baseScale),
              centerY + angle.sin * (radius - 4 * baseScale)
            );
            let maximumDifference = 0;
            let maximumRadius = radius;
            let maximumPolarity = 0;
            for (let offset = -3; offset <= 4; offset++) {
              const currentRadius = radius + offset * baseScale;
              const current = sample(
                centerX + angle.cos * currentRadius,
                centerY + angle.sin * currentRadius
              );
              const difference = Math.abs(current - previous);
              if (difference > maximumDifference) {
                maximumDifference = difference;
                maximumRadius = currentRadius;
                maximumPolarity = Math.sign(current - previous);
              }
              previous = current;
            }

            if (maximumDifference >= 15) edge15++;
            if (maximumDifference >= 25) edge25++;
            edgeRadii.push(maximumRadius);
            edgePolarities.push(maximumPolarity);
            const edgeX = Math.max(0, Math.min(
              width - 1,
              Math.round(centerX + angle.cos * maximumRadius)
            ));
            const edgeY = Math.max(0, Math.min(
              height - 1,
              Math.round(centerY + angle.sin * maximumRadius)
            ));
            const edgeIndex = (edgeY * width + edgeX) * 4;
            const r = data[edgeIndex];
            const g = data[edgeIndex + 1];
            const b = data[edgeIndex + 2];
            if (Math.max(r, g, b) - Math.min(r, g, b) <= 28) neutralEdge++;
            if ((r + g + b) / 3 >= 145) brightEdge++;
            innerSum += sample(
              centerX + angle.cos * radius * 0.72,
              centerY + angle.sin * radius * 0.72
            );
            outerSum += sample(
              centerX + angle.cos * radius * 1.18,
              centerY + angle.sin * radius * 1.18
            );
          }

          const innerMean = innerSum / angles.length;
          const outerMean = outerSum / angles.length;
          const contrast = Math.abs(innerMean - outerMean);
          const meanEdgeRadius = edgeRadii.reduce((sum, value) => sum + value, 0) / edgeRadii.length;
          const edgeRadiusDeviation = Math.sqrt(
            edgeRadii.reduce((sum, value) => sum + (value - meanEdgeRadius) ** 2, 0)
              / edgeRadii.length
          );
          const positivePolarity = edgePolarities.filter((value) => value > 0).length;
          const negativePolarity = edgePolarities.filter((value) => value < 0).length;
          const polarityConsistency = Math.max(positivePolarity, negativePolarity)
            / edgePolarities.length;
          // 실제 원형 판의 경계는 거의 같은 반지름에서 같은 밝기 방향으로 바뀐다.
          // 플랫폼·퀘스트 창·몬스터 외곽을 각도마다 따로 주워 만든 가짜 원은 이 두
          // 값이 흐트러지므로, 색 비율이 우연히 맞아도 확정하지 않는다. 반지름
          // 편차가 큰 이동 표본은 방향 일치가 더 강할 때만 추가 범위로 허용한다.
          const regularBoundary = edgeRadiusDeviation <= 2.05 * baseScale;
          const movingBoundary = edgeRadiusDeviation <= 2.45 * baseScale
            && polarityConsistency >= 0.70;
          const found = edge15 >= 46
            && edge25 >= 42
            && neutralEdge <= 11
            && brightEdge <= 16
            && innerMean <= 108
            && contrast <= 18
            && (regularBoundary || movingBoundary)
            && polarityConsistency >= 0.62;
          if (!found) continue;

          let blueSamples = 0;
          let purpleSamples = 0;
          let colorSamples = 0;
          for (const ratio of [0.18, 0.32, 0.46, 0.60, 0.74, 0.86]) {
            for (let sampleIndex = 0; sampleIndex < 32; sampleIndex++) {
              const sampleAngle = sampleIndex * Math.PI * 2 / 32;
              const sampleX = Math.max(0, Math.min(
                width - 1,
                Math.round(centerX + Math.cos(sampleAngle) * radius * ratio)
              ));
              const sampleY = Math.max(0, Math.min(
                height - 1,
                Math.round(centerY + Math.sin(sampleAngle) * radius * ratio)
              ));
              const sampleIndex4 = (sampleY * width + sampleX) * 4;
              const sampleRed = data[sampleIndex4];
              const sampleGreen = data[sampleIndex4 + 1];
              const sampleBlue = data[sampleIndex4 + 2];
              colorSamples++;
              if (sampleBlue > sampleRed + 18 && sampleBlue > sampleGreen + 8) blueSamples++;
              if (sampleRed >= 55 && sampleBlue >= 65
                && sampleBlue - sampleGreen >= 15 && sampleRed - sampleGreen >= 5) {
                purpleSamples++;
              }
            }
          }
          const blueInteriorRatio = blueSamples / colorSamples;
          const purpleInteriorRatio = purpleSamples / colorSamples;
          // 클릭 미니게임의 원형 판은 내부 전반에 청회색 계열이 이어진다.
          // 새 맵 구조물의 보라 구체와 버프/스킬 아이콘도 원주는 만들지만,
          // 내부가 보라색이거나 청회색 연속 면적이 부족하므로 제외한다.
          const movingBoundaryColorConsistent = regularBoundary
            || purpleInteriorRatio <= 0.065;
          const noisyBrightInterior = innerMean > 104
            && contrast > 12
            && polarityConsistency < 0.70;
          if (blueInteriorRatio < 0.84 || purpleInteriorRatio > 0.18
            || !movingBoundaryColorConsistent || noisyBrightInterior) continue;

          const confidence = edge25 / angles.length * 0.42
            + edge15 / angles.length * 0.20
            + (1 - neutralEdge / angles.length) * 0.16
            + Math.max(0, 108 - innerMean) / 108 * 0.12
            + Math.max(0, 18 - contrast) / 18 * 0.10;
          const circleMargins = [
            Math.min(1, Math.max(0, (edge25 - 42) / 6)),
            Math.min(1, Math.max(0, (blueInteriorRatio - 0.84) / 0.15)),
            Math.min(1, Math.max(0, (0.18 - purpleInteriorRatio) / 0.15))
          ];
          const structuralStrength = 0.60
            + circleMargins.reduce((sum, value) => sum + value, 0) / circleMargins.length * 0.40;
          if (!best || confidence > best.confidence) {
            best = {
              found: true,
              kind: 'circular-click-game',
              type: '원형 클릭형 거짓말 탐지기',
              confidence,
              structuralStrength,
              x: centerX - radius,
              y: centerY - radius,
              width: radius * 2,
              height: radius * 2,
              centerX,
              centerY,
              radius,
              edge15,
              edge25,
              neutralEdge,
              brightEdge,
              innerMean,
              outerMean,
              contrast,
              edgeRadiusDeviation,
              polarityConsistency,
              blueInteriorRatio,
              purpleInteriorRatio
            };
          }
        }
      }
    }
    return best;
  };

  const findFloatingActivationText = (imageData) => {
    if (!imageData?.data?.length) return null;
    const { data, width, height } = imageData;
    const stride = width + 1;
    const warm = new Uint32Array(stride * (height + 1));
    const warmMask = new Uint8Array(width * height);

    // 발동 안내는 배경 없이 떠다니며 전투광에 따라 노랑·금색·주황으로 바뀐다.
    // 고정 RGB 대신 붉은색과 녹색이 파란색보다 함께 강한 따뜻한 글자색을 모은다.
    for (let y = 1; y <= height; y++) {
      let rowWarm = 0;
      for (let x = 1; x <= width; x++) {
        const pixel = ((y - 1) * width + x - 1) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        if (r >= 140 && g >= 78 && b <= 150
          && r - b >= 28 && g - b >= 6 && r >= g * 0.88) {
          rowWarm++;
          warmMask[(y - 1) * width + x - 1] = 1;
        }
        const position = y * stride + x;
        warm[position] = warm[position - stride] + rowWarm;
      }
    }

    const sumRect = (x, y, candidateWidth, candidateHeight) => {
      const x2 = x + candidateWidth;
      const y2 = y + candidateHeight;
      return warm[y2 * stride + x2] - warm[y2 * stride + x]
        - warm[y * stride + x2] + warm[y * stride + x];
    };
    const baseScale = height / 135;
    const minimumWindow = baseScale < 0.75 ? 14 : 24;
    const widths = [32, 38, 44, 50, 56]
      .map((value) => Math.max(minimumWindow, Math.round(value * baseScale)));
    const heights = [30, 36, 42, 48]
      .map((value) => Math.max(minimumWindow, Math.round(value * baseScale)));
    const step = Math.max(baseScale < 0.75 ? 1 : 2, Math.round(2 * baseScale));
    const pixelScale = baseScale * baseScale;
    const candidates = [];

    for (const candidateHeight of new Set(heights)) {
      if (candidateHeight >= height) continue;
      for (const candidateWidth of new Set(widths)) {
        if (candidateWidth >= width || candidateWidth / candidateHeight < 0.65
          || candidateWidth / candidateHeight > 1.65) continue;
        for (let y = 0; y <= height - candidateHeight; y += step) {
          for (let x = 0; x <= width - candidateWidth; x += step) {
            const bandCounts = [];
            const totalWarm = sumRect(x, y, candidateWidth, candidateHeight);
            if (totalWarm < 30 * pixelScale || totalWarm > 190 * pixelScale) continue;

            for (let band = 0; band < 5; band++) {
              const bandY1 = y + Math.floor(candidateHeight * band / 5);
              const bandY2 = y + Math.floor(candidateHeight * (band + 1) / 5);
              bandCounts.push(sumRect(x, bandY1, candidateWidth, bandY2 - bandY1));
            }

            const minimumBand = Math.max(2, Math.round(2 * pixelScale));
            if (bandCounts[0] < minimumBand
              || bandCounts[1] < minimumBand * 2
              || bandCounts[2] < minimumBand * 2
              || bandCounts[3] < minimumBand * 2
              || bandCounts[4] < minimumBand * 2
            ) continue;
            const lowerTotal = bandCounts[1] + bandCounts[2] + bandCounts[3] + bandCounts[4];
            const lowerMax = Math.max(bandCounts[1], bandCounts[2], bandCounts[3], bandCounts[4]);
            const lowerMin = Math.min(bandCounts[1], bandCounts[2], bandCounts[3], bandCounts[4]);
            const balance = 1 - lowerMax / Math.max(1, lowerTotal);
            const lowerBandUniformity = lowerMax / Math.max(1, lowerMin);
            const topToLowerCountRatio = bandCounts[0] / Math.max(1, lowerTotal / 4);
            // 적분 영상에서 이미 계산된 5줄 비율 조건(아래 4줄 균일도·상단 카운트 비율)을
            // 후보 선별 전에 먼저 적용한다. 그렇지 않으면 전투 광원·데미지 숫자가
            // 상위 후보 정원을 채워 실제 5줄 안내 창이 정밀 검사 전에 탈락한다.
            if (balance < 0.55
              || lowerBandUniformity > 1.60
              || topToLowerCountRatio > 0.78) continue;
            const layoutScore = (1.60 - lowerBandUniformity) * 80
              + (0.78 - topToLowerCountRatio) * 60
              + balance * 40
              + Math.min(totalWarm / Math.max(1, pixelScale), 180) * 0.25;
            candidates.push({
              x,
              y,
              width: candidateWidth,
              height: candidateHeight,
              bandCounts,
              totalWarm,
              layoutScore
            });
            if (candidates.length >= 480) {
              candidates.sort((left, right) => right.layoutScore - left.layoutScore);
              candidates.length = 240;
            }
          }
        }
      }
    }

    candidates.sort((left, right) => right.layoutScore - left.layoutScore);
    candidates.length = Math.min(240, candidates.length);
    let best = null;
    let bestSelectionScore = -Infinity;
    for (const candidate of candidates) {
      const bands = [];
      const rowProfiles = [];
      for (let band = 0; band < 5; band++) {
        const bandY1 = candidate.y + Math.floor(candidate.height * band / 5);
        const bandY2 = candidate.y + Math.floor(candidate.height * (band + 1) / 5);
        let minX = candidate.width;
        let maxX = -1;
        let count = 0;
        let horizontalLinks = 0;
        for (let py = bandY1; py < bandY2; py++) {
          let previousWarm = false;
          for (let px = candidate.x; px < candidate.x + candidate.width; px++) {
            const isWarm = warmMask[py * width + px] === 1;
            if (isWarm) {
              count++;
              minX = Math.min(minX, px - candidate.x);
              maxX = Math.max(maxX, px - candidate.x);
              if (previousWarm) horizontalLinks++;
            }
            previousWarm = isWarm;
          }
        }
        bands.push({
          count,
          span: maxX >= minX ? maxX - minX + 1 : 0,
          center: maxX >= minX ? (minX + maxX) / 2 : candidate.width / 2,
          horizontalLinks
        });
      }

      for (let py = candidate.y; py < candidate.y + candidate.height; py++) {
        let count = 0;
        let minX = candidate.width;
        let maxX = -1;
        for (let px = candidate.x; px < candidate.x + candidate.width; px++) {
          if (warmMask[py * width + px] === 1) {
            count++;
            minX = Math.min(minX, px - candidate.x);
            maxX = Math.max(maxX, px - candidate.x);
          }
        }
        rowProfiles.push({ count, minX, maxX });
      }

      // 숫자 한 줄 + 안내문 네 줄. 이 간격 구조가 공격 숫자·스킬 광원과의 핵심 차이다.
      const activeRowMinimum = Math.max(2, Math.round(candidate.width * 0.08));
      const lineClusters = [];
      for (let row = 0; row < rowProfiles.length; row++) {
        const profile = rowProfiles[row];
        if (profile.count < activeRowMinimum) continue;
        const previous = lineClusters[lineClusters.length - 1];
        if (!previous || row > previous.end + 1) {
          lineClusters.push({
            start: row,
            end: row,
            minX: profile.minX,
            maxX: profile.maxX,
            count: profile.count
          });
        } else {
          previous.end = row;
          previous.minX = Math.min(previous.minX, profile.minX);
          previous.maxX = Math.max(previous.maxX, profile.maxX);
          previous.count += profile.count;
        }
      }
      if (lineClusters.length !== 5) continue;
      const clusterGaps = lineClusters.slice(1).map(
        (cluster, index) => cluster.start - lineClusters[index].end - 1
      );
      const minimumClusterGap = Math.max(1, Math.min(...clusterGaps));
      const lineGapUniformity = Math.max(...clusterGaps) / minimumClusterGap;
      const meanLineGap = clusterGaps.reduce((sum, value) => sum + value, 0)
        / clusterGaps.length;
      const clusterSpans = lineClusters.map((cluster) => cluster.maxX - cluster.minX + 1);
      const clusterCenters = lineClusters.map((cluster) => (cluster.minX + cluster.maxX) / 2);
      const lowerClusterSpans = clusterSpans.slice(1);
      const meanLowerClusterSpan = lowerClusterSpans.reduce((sum, value) => sum + value, 0) / 4;
      const meanLowerClusterCenter = clusterCenters.slice(1)
        .reduce((sum, value) => sum + value, 0) / 4;
      if (lineGapUniformity > 2.50
        || clusterSpans[0] > meanLowerClusterSpan * 0.58
        || lowerClusterSpans.some((span) => span < candidate.width * 0.30)
        || Math.abs(clusterCenters[0] - meanLowerClusterCenter) > candidate.width * 0.22
        || clusterCenters.slice(1)
          .some((center) => Math.abs(center - meanLowerClusterCenter) > candidate.width * 0.24)) continue;

      const lowerSpans = bands.slice(1).map((band) => band.span);
      const meanLowerSpan = lowerSpans.reduce((sum, value) => sum + value, 0) / 4;
      const lowerCounts = bands.slice(1).map((band) => band.count);
      const meanLowerCount = lowerCounts.reduce((sum, value) => sum + value, 0) / 4;
      const lowerBandUniformity = Math.max(...lowerCounts)
        / Math.max(1, Math.min(...lowerCounts));
      const topToLowerCountRatio = bands[0].count / Math.max(1, meanLowerCount);
      const lowerCenters = bands.slice(1).map((band) => band.center);
      const meanLowerCenter = lowerCenters.reduce((sum, value) => sum + value, 0) / 4;
      const horizontalLinks = bands.reduce((sum, band) => sum + band.horizontalLinks, 0);
      if (meanLowerSpan < candidate.width * 0.46
        || lowerSpans.some((span) => span < candidate.width * 0.30)
        // 실제 안내의 아래 네 문장은 길이가 비슷하다. 몬스터 윤곽·버프 숫자가
        // 우연히 다섯 덩어리가 된 경우에는 줄별 픽셀 양이 크게 흔들린다.
        || lowerBandUniformity > 1.60
        // 맨 위는 두 자리 카운트 숫자이므로 본문 네 줄보다 분명히 작아야 한다.
        || topToLowerCountRatio > 0.78
        || bands[0].span > meanLowerSpan * 0.72
        || Math.abs(bands[0].center - meanLowerCenter) > candidate.width * 0.20
        || lowerCenters.some((center) => Math.abs(center - meanLowerCenter) > candidate.width * 0.22)
        || horizontalLinks / Math.max(1, candidate.totalWarm) < 0.16) continue;

      const edgePenalty = (
        Math.min(
          candidate.x,
          width - candidate.x - candidate.width,
          candidate.y,
          height - candidate.y - candidate.height
        ) <= 1
      ) ? 0.12 : 0;
      const horizontalWarmRatio = horizontalLinks / Math.max(1, candidate.totalWarm);
      const confidence = Math.min(1, 0.66
        + Math.min(0.12, candidate.totalWarm / Math.max(1, 650 * pixelScale))
        + Math.min(0.10, meanLowerSpan / candidate.width * 0.14)
        + Math.min(0.12, horizontalWarmRatio * 0.22)
        - edgePenalty);
      // 모든 5줄 엄격 조건을 통과한 후보끼리 비교할 때는 1.0으로 포화되는
      // 단순 픽셀량 대신 줄 균일도·상단 숫자 분리도·줄 간격 균일도가 가장
      // 깨끗한 중심 상자를 고른다.
      const selectionScore = (1.60 - lowerBandUniformity) * 0.60
        + (0.78 - topToLowerCountRatio) * 0.45
        + Math.max(0, 2.50 - lineGapUniformity) * 0.10
        + Math.min(0.24, horizontalWarmRatio * 0.35)
        + Math.min(0.12, meanLowerSpan / candidate.width * 0.14)
        - edgePenalty * 1.5;
      if (!best || selectionScore > bestSelectionScore) {
        bestSelectionScore = selectionScore;
        best = {
          found: true,
          kind: 'floating-activation-text',
          type: '발동 안내형 거짓말 탐지기',
          confidence,
          structuralStrength: 0.94,
          x: candidate.x,
          y: candidate.y,
          width: candidate.width,
          height: candidate.height,
          totalWarm: candidate.totalWarm,
          bandCounts: bands.map((band) => band.count),
          lowerBandUniformity,
          topToLowerCountRatio,
          topSpan: bands[0].span,
          meanLowerSpan,
          horizontalWarmRatio,
          lineClusterCount: lineClusters.length,
          lineGapUniformity,
          meanLineGap
        };
      }
    }
    return best;
  };

  const findColorIndependentFloatingActivation = (imageData) => {
    if (!imageData?.data?.length) return null;
    const { data, width, height } = imageData;
    let previewSalient = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const pixel = (y * width + x) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const spread = maximum - minimum;
        if (minimum >= 168
          || (maximum >= 118 && spread >= 34 && r + g + b >= 240)) {
          previewSalient++;
          if (previewSalient >= 4) break;
        }
      }
      if (previewSalient >= 4) break;
    }
    if (previewSalient < 4) return null;

    const stride = width + 1;
    const salient = new Uint32Array(stride * (height + 1));
    const salientMask = new Uint8Array(width * height);
    let salientTotal = 0;

    // 거탐 글자의 색조는 계속 달라지지만 게임 배경보다 밝거나 채도가 높다.
    // 특정 RGB 범위 대신 밝은 무채색과 채도 높은 모든 색을 같은 전경으로 묶는다.
    for (let y = 1; y <= height; y++) {
      let rowSalient = 0;
      for (let x = 1; x <= width; x++) {
        const pixel = ((y - 1) * width + x - 1) * 4;
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const spread = maximum - minimum;
        const neutralBright = minimum >= 168;
        const chromaticBright = maximum >= 118 && spread >= 34 && r + g + b >= 240;
        if (neutralBright || chromaticBright) {
          rowSalient++;
          salientTotal++;
          salientMask[(y - 1) * width + x - 1] = 1;
        }
        const position = y * stride + x;
        salient[position] = salient[position - stride] + rowSalient;
      }
    }
    if (salientTotal < 16) return null;

    const sumRect = (x, y, candidateWidth, candidateHeight) => {
      const x2 = x + candidateWidth;
      const y2 = y + candidateHeight;
      return salient[y2 * stride + x2] - salient[y2 * stride + x]
        - salient[y * stride + x2] + salient[y * stride + x];
    };
    const baseScale = height / 135;
    const minimumWindow = baseScale < 0.75 ? 12 : 18;
    // 4개 대표 높이와 3개 가로세로비만 훑는다. 각 창은 실제 글자보다
    // 넉넉하게 잡히므로 연속된 모든 크기를 하나씩 검사할 필요가 없다.
    const candidateHeights = [24, 34, 46, 62]
      .map((value) => Math.max(minimumWindow, Math.round(value * baseScale)));
    const widthRatios = [0.78, 1.08, 1.42];
    const step = Math.max(baseScale < 0.75 ? 3 : 6, Math.round(6 * baseScale));
    const candidates = [];

    for (const candidateHeight of new Set(candidateHeights)) {
      if (candidateHeight >= height) continue;
      const candidateWidths = widthRatios
        .map((ratio) => Math.max(minimumWindow, Math.round(candidateHeight * ratio)));
      for (const candidateWidth of new Set(candidateWidths)) {
        if (candidateWidth >= width) continue;
        for (let y = 0; y <= height - candidateHeight; y += step) {
          for (let x = 0; x <= width - candidateWidth; x += step) {
            const area = candidateWidth * candidateHeight;
            const totalSalient = sumRect(x, y, candidateWidth, candidateHeight);
            if (totalSalient < Math.max(16, area * 0.025)
              || totalSalient > area * 0.48) continue;

            const bandCounts = [];
            for (let band = 0; band < 5; band++) {
              const bandY1 = y + Math.floor(candidateHeight * band / 5);
              const bandY2 = y + Math.floor(candidateHeight * (band + 1) / 5);
              bandCounts.push(sumRect(x, bandY1, candidateWidth, bandY2 - bandY1));
            }
            const minimumBand = Math.max(2, Math.round(candidateWidth * 0.035));
            if (bandCounts[0] < minimumBand
              || bandCounts.slice(1).some((count) => count < minimumBand * 1.5)) continue;
            const lowerTotal = bandCounts.slice(1).reduce((sum, count) => sum + count, 0);
            const balance = 1 - Math.max(...bandCounts.slice(1)) / Math.max(1, lowerTotal);
            if (balance < 0.48) continue;
            candidates.push({
              x,
              y,
              width: candidateWidth,
              height: candidateHeight,
              totalSalient,
              layoutScore: totalSalient + balance * area * 0.08
            });
            if (candidates.length >= 300) {
              candidates.sort((left, right) => right.layoutScore - left.layoutScore);
              candidates.length = 140;
            }
          }
        }
      }
    }

    candidates.sort((left, right) => right.layoutScore - left.layoutScore);
    candidates.length = Math.min(90, candidates.length);
    let best = null;
    for (const candidate of candidates) {
      const rowProfiles = [];
      let horizontalLinks = 0;
      for (let py = candidate.y; py < candidate.y + candidate.height; py++) {
        let count = 0;
        let minX = candidate.width;
        let maxX = -1;
        let previousSalient = false;
        for (let px = candidate.x; px < candidate.x + candidate.width; px++) {
          const isSalient = salientMask[py * width + px] === 1;
          if (isSalient) {
            count++;
            minX = Math.min(minX, px - candidate.x);
            maxX = Math.max(maxX, px - candidate.x);
            if (previousSalient) horizontalLinks++;
          }
          previousSalient = isSalient;
        }
        rowProfiles.push({ count, minX, maxX });
      }

      const activeRowMinimum = Math.max(2, Math.round(candidate.width * 0.055));
      const maximumBlankRows = Math.max(1, Math.round(baseScale));
      const lineClusters = [];
      for (let row = 0; row < rowProfiles.length; row++) {
        const profile = rowProfiles[row];
        if (profile.count < activeRowMinimum) continue;
        const previous = lineClusters[lineClusters.length - 1];
        if (!previous || row > previous.end + maximumBlankRows + 1) {
          lineClusters.push({
            start: row,
            end: row,
            minX: profile.minX,
            maxX: profile.maxX,
            count: profile.count
          });
        } else {
          previous.end = row;
          previous.minX = Math.min(previous.minX, profile.minX);
          previous.maxX = Math.max(previous.maxX, profile.maxX);
          previous.count += profile.count;
        }
      }
      if (lineClusters.length !== 5) continue;

      const clusterSpans = lineClusters.map((cluster) => cluster.maxX - cluster.minX + 1);
      const clusterCenters = lineClusters.map((cluster) => (cluster.minX + cluster.maxX) / 2);
      const clusterHeights = lineClusters.map((cluster) => cluster.end - cluster.start + 1);
      const clusterCounts = lineClusters.map((cluster) => cluster.count);
      const verticalCenters = lineClusters.map((cluster) => (cluster.start + cluster.end) / 2);
      const verticalGaps = verticalCenters.slice(1)
        .map((center, index) => center - verticalCenters[index]);
      const lowerSpans = clusterSpans.slice(1);
      const meanLowerSpan = lowerSpans.reduce((sum, value) => sum + value, 0) / 4;
      const meanLowerCenter = clusterCenters.slice(1)
        .reduce((sum, value) => sum + value, 0) / 4;
      const minimumGap = Math.min(...verticalGaps);
      const maximumGap = Math.max(...verticalGaps);
      const lowerCounts = clusterCounts.slice(1);
      const meanLowerCount = lowerCounts.reduce((sum, value) => sum + value, 0) / 4;
      const lowerCountUniformity = Math.max(...lowerCounts)
        / Math.max(1, Math.min(...lowerCounts));
      const topToLowerCountRatio = clusterCounts[0] / Math.max(1, meanLowerCount);
      const horizontalRatio = horizontalLinks / Math.max(1, candidate.totalSalient);
      const density = candidate.totalSalient / (candidate.width * candidate.height);

      if (clusterSpans[0] > meanLowerSpan * 0.62
        || lowerSpans.some((span) => span < candidate.width * 0.32)
        || Math.abs(clusterCenters[0] - meanLowerCenter) > candidate.width * 0.23
        || clusterCenters.slice(1)
          .some((center) => Math.abs(center - meanLowerCenter) > candidate.width * 0.27)
        || clusterHeights.some((lineHeight) => lineHeight > candidate.height * 0.22)
        // 색상 무관 경로에서도 맨 위 숫자는 작고, 아래 네 문장의 획 양은
        // 서로 비슷해야 한다. 몬스터 몸체·검광·데미지 숫자가 우연히 다섯
        // 덩어리가 된 경우는 줄별 픽셀 양이 크게 흔들려 여기서 제외된다.
        || lowerCountUniformity > 1.50
        || topToLowerCountRatio > 0.76
        || minimumGap < candidate.height * 0.085
        || maximumGap / Math.max(1, minimumGap) > 2.05
        || horizontalRatio < 0.12) continue;

      const touchesEdge = Math.min(
        candidate.x,
        width - candidate.x - candidate.width,
        candidate.y,
        height - candidate.y - candidate.height
      ) <= 1;
      const confidence = Math.min(0.965, 0.76
        + Math.min(0.08, density * 0.45)
        + Math.min(0.08, meanLowerSpan / candidate.width * 0.10)
        + Math.min(0.06, horizontalRatio * 0.12)
        - (touchesEdge ? 0.08 : 0));
      if (!best || confidence > best.confidence) {
        best = {
          found: true,
          kind: 'floating-activation-layout',
          type: '발동 안내형 거짓말 탐지기',
          confidence,
          structuralStrength: 0.92,
          x: candidate.x,
          y: candidate.y,
          width: candidate.width,
          height: candidate.height,
          totalSalient: candidate.totalSalient,
          clusterCounts,
          lowerCountUniformity,
          topToLowerCountRatio,
          topSpan: clusterSpans[0],
          meanLowerSpan,
          horizontalSalientRatio: horizontalRatio,
          lineClusterCount: lineClusters.length
        };
      }
    }
    return best;
  };

  const findActivationBanner = (imageData) => {
    const warmFloating = findFloatingActivationText(imageData);
    // 사용자가 확인한 실제 발동 안내는 숫자 한 줄과 문장 네 줄이 화면을
    // 떠다니는 형태다. 화면 위쪽의 검은 타이머·금색 시스템 문구·보라
    // 테두리가 예전 가로 배너 조건과 겹치므로 가로 배너는 확정 근거에서
    // 제외하고, 떠다니는 5줄 구조만 반환한다.
    return warmFloating || (
      imageData.skipColorIndependentActivation
        ? null
        : findColorIndependentFloatingActivation(imageData)
    );
  };

  // 150ms 중간 틱의 절반 크기 화면에서 상태를 바꾸지 않고 떠다니는 안내만
  // 가볍게 찾는다. 양성일 때만 240x135 정밀 검사를 즉시 당겨 실행한다.
  // 이미 미확정 발동 안내 후보를 추적 중인 짧은 확인 창(2.5초)에서는 144x81
  // 축소로 1픽셀 줄 간격이 뭉개져 중간 프레임을 놓치지 않도록 정밀 검사를 이어 간다.
  proto.findFloatingActivationFastEvidence = function findFloatingActivationFastEvidence(imageData) {
    const state = this.popupState;
    const now = Date.now();
    const trackingUnconfirmedFloating = Boolean(
      state
      && !state.cooldownActive
      && !state.popupEventActive
      && Array.isArray(state.recentPopupEvidence)
      && state.recentPopupEvidence.some((entry) => (
        entry
        && now - entry.seenAt <= 2500
        && ['floating-activation-text', 'floating-activation-layout']
          .includes(entry.match?.structuralEvidence)
      ))
    );
    if (trackingUnconfirmedFloating) {
      return {
        found: true,
        kind: 'floating-activation-tracking',
        type: '발동 안내형 거짓말 탐지기',
        confidence: 0
      };
    }
    return findFloatingActivationText(imageData)
      || findColorIndependentFloatingActivation(imageData);
  };

  proto.findPopupUniqueStructureEvidence = function findPopupUniqueStructureEvidence(imageData) {
    const clickPrompt = findClickInstructionPanel(imageData);
    if (clickPrompt) return clickPrompt;
    const banner = findActivationBanner(imageData);
    const circle = findCircularClickDetector(imageData);
    if (!banner) return circle;
    if (!circle) return banner;
    return (circle.structuralStrength || 0) > (banner.structuralStrength || 0)
      ? circle
      : banner;
  };

  const verifyTemplateCandidate = (analyzerInstance, imageData, candidate) => {
    if (!candidate?.found) return null;
    const normalizedScore = Number.isFinite(candidate.normalizedScore)
      ? candidate.normalizedScore
      : Infinity;
    const colors = candidateColorEvidence(imageData, candidate);
    let templateEvidence = '';

    if (colors && candidate.type === '버섯 안내창형 거짓말 탐지기'
      && normalizedScore <= 0.90
      && colors.red >= 0.015
      && colors.pink >= 0.015
      && (colors.cyan >= 0.20 || colors.dark >= 0.16)) {
      templateEvidence = 'mushroom-color-layout';
    } else if (colors && candidate.type === '도형 선택형 거짓말 탐지기'
      && normalizedScore <= 0.90
      && colors.bright >= 0.62
      && colors.neutral >= 0.68
      && colors.yellow >= 0.025) {
      templateEvidence = 'shape-panel-layout';
    } else if (colors && candidate.type === '파란 이미지 선택형 거짓말 탐지기'
      && normalizedScore <= 0.99
      && colors.cyan >= 0.50
      && colors.blue >= 0.55
      // 세로가 긴 1280x790 원본은 운영 화면비(219x135)로 축소하면 점수가
      // 높아진다. 완화 구간에서는 청색 면적과 붉은 제목을 모두 확인한다.
      && (normalizedScore <= 0.90 || (
        colors.cyan >= 0.58
        && colors.blue >= 0.68
        && analyzerInstance.findLieDetectorTitleEvidence(imageData, candidate).found
      ))) {
      templateEvidence = 'blue-panel-layout';
    } else if (colors && candidate.type === '반투명 숫자형 거짓말 탐지기'
      && normalizedScore <= 0.94
      && colors.yellow >= 0.07
      && colors.green >= 0.14
      && colors.red >= 0.04
      // 29장 중 경계 사진 한 장은 붉은 제목이 선명하지만 압축·주석 때문에
      // 템플릿 점수만 0.90을 살짝 넘는다. 완화 구간은 제목과 더 강한 색 구조를
      // 동시에 요구해 일반 사냥 이펙트가 숫자형으로 들어오는 것을 차단한다.
      && (normalizedScore <= 0.90 || (
        colors.red >= 0.12
        && colors.yellow >= 0.085
        && analyzerInstance.findLieDetectorTitleEvidence(imageData, candidate).found
      ))) {
      templateEvidence = 'number-overlay-layout';
    }

    if (!templateEvidence) return null;
    return {
      ...candidate,
      found: true,
      verified: true,
      templateEvidence,
      colorEvidence: colors,
      evidenceStrength: 1 - normalizedScore * 0.5
    };
  };

  const stabilizePopupTracking = (analyzerInstance, imageData, verified) => {
    const detectedType = verified.type;
    const evidenceBox = {
      x: verified.x,
      y: verified.y,
      width: verified.width,
      height: verified.height
    };
    const centerX = verified.x + verified.width / 2;
    const centerY = verified.y + verified.height / 2;
    const trackingSize = Math.max(40, Math.round(imageData.height * 0.42));
    let trackingX = Math.round(centerX - trackingSize / 2);
    let trackingY = Math.round(centerY - trackingSize / 2);
    const previous = analyzerInstance.popupState?.lastMatch;

    // 템플릿형/발동 배너형/원형 클릭형 사이에서 화면 효과가 바뀌더라도,
    // 같은 팝업 중심이면 이전 추적 상자를 유지해 2프레임 연속 근거가 끊기지 않는다.
    if (previous && Number.isFinite(previous.x) && Number.isFinite(previous.y)) {
      const previousCenterX = previous.x + (previous.width || trackingSize) / 2;
      const previousCenterY = previous.y + (previous.height || trackingSize) / 2;
      if (Math.hypot(centerX - previousCenterX, centerY - previousCenterY) <= trackingSize * 0.55) {
        trackingX = previous.x;
        trackingY = previous.y;
      }
    }

    analyzerInstance.popupState.lastDetectedSubtype = detectedType;
    return {
      ...verified,
      // 상태 머신은 이 안정형 이름과 상자를 사용하고, 실제 알림 문구에는 아래
      // detectedType을 사용한다.
      type: '거짓말 탐지기 팝업',
      detectedType,
      evidenceBox,
      x: trackingX,
      y: trackingY,
      width: trackingSize,
      height: trackingSize
    };
  };

  proto.verifyPopupTemplateMatch = function verifyPopupWithIndependentEvidence(imageData, match = {}) {
    const candidates = Array.isArray(match.templateCandidates) && match.templateCandidates.length
      ? match.templateCandidates
      : [match];
    const verifiedTemplates = candidates
      .map((candidate) => verifyTemplateCandidate(this, imageData, candidate))
      .filter(Boolean)
      .sort((left, right) => right.evidenceStrength - left.evidenceStrength);

    if (verifiedTemplates.length) {
      const verified = verifiedTemplates[0];
      // 붉은 픽셀 군집은 진단 정보로만 남긴다. 제목색만으로 verified를 만들지 않는다.
      const title = this.findLieDetectorTitleEvidence(imageData, verified);
      return stabilizePopupTracking(this, imageData, {
        ...verified,
        titleEvidence: title.found,
        titlePixelCount: title.pixelCount,
        titleColumnSpan: title.columnSpan
      });
    }

    const structure = this.findPopupUniqueStructureEvidence(imageData);
    if (structure?.found) {
      const title = this.findLieDetectorTitleEvidence(imageData, match);
      return stabilizePopupTracking(this, imageData, {
        ...match,
        found: true,
        verified: true,
        type: structure.type,
        confidence: structure.confidence,
        x: structure.x,
        y: structure.y,
        width: structure.width,
        height: structure.height,
        titleEvidence: title.found,
        structuralEvidence: structure.kind,
        structure
      });
    }

    const title = this.findLieDetectorTitleEvidence(imageData, match);
    const colors = candidateColorEvidence(imageData, match);
    return {
      ...match,
      verified: false,
      titleEvidence: title.found,
      titlePixelCount: title.pixelCount,
      titleColumnSpan: title.columnSpan,
      colorEvidence: colors
    };
  };

  const originalTriggerPopupStructureAlert = proto.triggerPopupStructureAlert;
  proto.triggerPopupStructureAlert = function triggerPopupWithSubtype(fallbackType, options = {}) {
    return originalTriggerPopupStructureAlert.call(
      this,
      this.popupState.lastDetectedSubtype || fallbackType,
      options
    );
  };

  const originalReset = proto.reset;
  proto.reset = function resetPopupTrackingState() {
    const result = originalReset.call(this);
    this.popupState.lastMatch = null;
    this.popupState.lastDetectedSubtype = '';
    return result;
  };
})();
