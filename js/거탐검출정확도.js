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
      && [...(state.recentPopupEvidence || []), ...(state.recentPhraseEvidence || [])].some((entry) => (
        entry
        && now - entry.seenAt <= 2500
        && ['floating-activation-text', 'floating-activation-layout', 'activation-banner']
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

  const PHRASE_MODEL = {"l":[[3,12,3,2,1,[0.003022,0.004425,0.003956,0.002098,0.0007434,0.001628,0.006305,0.0073,0.001873,0.0006015,0.001533,0.002143],[0.6515,-0.3148,-0.3086,0.2132,0.6662,0.7408,0.6669,0.0213,0.8921,0.8474,0.6335,0.4405]],[12,12,3,2,12,[0.02621,0.004519,0.004787,0.005563,0.01581,0.02753,0.01019,0.003046,0.07147,0.02555,0.02768,0.007283],[2.365,0.4437,0.5815,-0.6316,-0.09689,0.5053,0.3565,0.04199,0.324,-0.02051,-0.7534,0.05465]],[12,32,1,1,1,[0.008633,0.01889,0.01464,0.009573,0.01,0.01115,0.009646,0.01226,0.01256,0.002106,0.009652,0.002316,0.003549,0.01189,0.006837,0.01263,0.003057,0.007494,0.007222,0.005198,0.009464,0.00637,0.007313,0.008712,0.009132,0.004952,0.007207,0.006707,0.004131,0.007545,0.02518,0.0161],[-0.6059,-1.333,-0.3054,-0.6645,-0.4809,0.7182,0.5627,-0.6516,0.533,0.8053,1.129,0.09039,-0.03349,-1.777,-1.416,-1.855,0.2755,-0.03377,-0.2122,0.6182,1.367,0.9244,-0.8259,-2.358,-1.603,0.3087,-0.8519,0.7407,0.09977,1.015,-2.1,-1.613]],[32,32,3,1,32,[0.004452,0.005156,0.006445,0.007024,0.01345,0.01218,0.003367,0.002882,0.005228,0.0194,0.009446,0.0356,0.005853,0.004864,0.008221,0.008699,0.02278,0.01025,0.00786,0.01582,0.01493,0.009144,0.003634,0.005757,0.005398,0.003267,0.01473,0.01611,0.04362,0.01169,0.003706,0.006749],[0.01356,1.343,-0.4769,1.848,1.367,0.2474,0.8835,0.01697,0.1163,-0.07993,-1.065,2.612,-0.1354,-0.0957,0.02147,-0.02572,-0.02228,0.4544,-0.0126,-0.6657,0.9615,-0.6545,0.7627,0.6055,0.458,-0.984,-0.01843,-0.1107,1.007,0.02722,1.122,0.5746]],[32,32,1,1,1,[0.002937,0.001442,0.001185,0.009237,0.003635,0.004733,0.004244,0.002573,0.002825,0.00723,0.002427,0.0114,0.006688,0.01409,0.003469,0.004121,0.00533,0.003506,0.007645,0.00576,0.004965,0.009902,0.003064,0.00267,0.005475,0.004193,0.001855,0.005218,0.007241,0.002494,0.004801,0.00157],[0.6511,0.6776,0.9377,0.2606,1.165,0.3856,2.105,1.641,0.382,0.735,0.9517,0.5508,2.74,1.309,0.6483,-0.007705,-1.163,-0.5002,3.1,-0.1414,0.4993,-0.02876,-0.3198,0.5316,0.46,0.9859,0.6995,0.746,-0.06092,0.499,2.569,1.032]],[32,32,3,2,32,[0.005999,0.004371,0.01355,0.002301,0.004413,0.002573,0.009118,0.01396,0.007843,0.005681,0.0123,0.003289,0.004391,0.002399,0.01074,0.003882,0.003181,0.004697,0.006515,0.002375,0.007646,0.001183,0.004389,0.00838,0.004521,0.02255,0.008383,0.005078,0.007493,0.01014,0.006993,0.0127],[3.108,1.722,-6.005,-0.8737,-0.5728,0.04564,0.05943,0.02402,4.044,-0.6695,0.0779,-0.8803,0.07713,-0.07702,1.647,1.68,-0.3996,1.38,-0.1349,-0.1557,2.179,-0.05676,2.292,0.01058,-0.03782,-0.2255,0.01272,-2.313,-0.3214,-0.9738,0.04868,1.572]],[32,48,1,1,1,[0.002686,0.001461,0.005684,0.008286,0.001212,0.00218,0.002475,0.005773,0.002541,0.001725,0.007237,0.001881,0.002561,0.002432,0.001263,0.007278,0.000815,0.0008378,0.001797,0.004114,0.004862,0.003717,0.00109,0.0008496,0.001258,0.001738,0.004424,0.005947,0.000953,0.00285,0.001003,0.002186,0.0009795,0.002227,0.001477,0.00108,0.005081,0.004104,0.003307,0.00442,0.002786,0.0009726,0.009701,0.001794,0.005119,0.001753,0.0009352,0.001967],[0.5052,0.6356,-0.319,0.9,0.6283,0.7031,-0.1927,-0.7391,0.6812,0.7387,-0.8658,0.2504,1.175,0.5649,0.7158,1.318,0.8065,0.7851,0.5034,0.2018,-1.422,-0.0299,0.7633,0.708,0.7392,0.6625,0.3726,1.093,0.7648,0.1326,0.7775,0.3299,0.4,1.114,0.8135,0.543,0.718,-0.002307,0.5186,0.6545,0.4084,0.6883,-2.732,1.047,1.003,1.031,0.8256,0.9942]],[48,48,5,1,48,[0.003699,0.01682,0.002507,0.00171,0.02203,0.003816,0.005325,0.00246,0.005733,0.006274,0.007262,0.009946,0.005282,0.002739,0.01346,0.002182,0.01208,0.01232,0.009886,0.003932,0.002196,0.005325,0.01362,0.01625,0.008871,0.00337,0.005464,0.004451,0.004194,0.004561,0.005989,0.00552,0.005863,0.005488,0.01032,0.007829,0.008484,0.002989,0.003388,0.004649,0.004383,0.01651,0.003339,0.005015,0.003201,0.01047,0.02164,0.004987],[-0.141,-0.9639,0.657,0.2009,-0.2713,0.3171,-0.7234,1.772,0.2206,-0.3019,1.484,0.2028,0.4535,-0.3688,0.02356,1.364,-0.4516,-0.4754,0.4921,0.2941,-0.03474,0.2005,-0.2346,-0.2402,-0.3195,1.846,-0.8935,-0.08755,-0.2759,2.391,0.06758,-0.07553,-0.01493,-0.443,0.3229,0.4868,1.416,0.7139,-1.533,0.01927,0.1163,0.08438,-0.5644,0.4285,0.001572,0.3653,0.4457,-0.04734]],[48,48,1,1,1,[0.003745,0.00261,0.003566,0.001898,0.0032,0.003366,0.001123,0.007082,0.002971,0.003547,0.00254,0.009286,0.005865,0.00231,0.002316,0.005211,0.008836,0.006221,0.001268,0.002455,0.01018,0.003773,0.003125,0.006309,0.002613,0.003035,0.004009,0.005419,0.002388,0.002833,0.0041,0.003506,0.002094,0.006073,0.002286,0.00363,0.002436,0.004109,0.002523,0.002209,0.001062,0.003558,0.004727,0.003334,0.003573,0.003594,0.008376,0.002604],[0.7186,0.1993,-0.8914,0.677,0.4732,0.1542,0.06956,0.4397,0.3267,-0.2613,0.6545,-1.999,-0.4916,-0.2058,0.5033,-0.9806,0.2049,0.04608,0.9588,0.3811,1.0,0.8332,0.2083,0.6947,0.468,0.8799,-0.7562,0.6889,0.5225,-0.1247,1.972,0.3173,0.2221,-1.334,-0.2195,1.31,1.043,-0.1972,-0.3878,-0.3285,0.5791,0.2971,0.7726,0.8368,0.4796,0.7558,0.248,0.6219]],[48,48,5,1,48,[0.003661,0.00328,0.006076,0.0106,0.003877,0.006942,0.005337,0.003181,0.003933,0.007432,0.00896,0.00241,0.00399,0.005062,0.00277,0.002837,0.004179,0.0053,0.01182,0.008659,0.008113,0.01328,0.007794,0.002553,0.00715,0.004406,0.002992,0.002569,0.005496,0.005727,0.002858,0.003013,0.005551,0.002209,0.004386,0.004906,0.002651,0.006161,0.00525,0.003471,0.006001,0.007735,0.002551,0.01067,0.004779,0.007677,0.001979,0.005292],[1.065,-0.6724,0.3543,-1.638,0.2281,0.5206,1.215,0.081,1.719,-0.3764,0.2605,-0.672,-0.4321,0.4828,2.942,-0.2628,0.4193,-0.3783,4.137,-0.008962,0.01748,-0.3386,-0.6209,1.038,0.1593,2.169,-0.9581,0.6205,1.876,0.398,-1.046,-0.6806,1.586,1.793,-0.1621,1.022,-0.395,0.2894,0.2406,0.5993,0.529,0.2374,-0.08844,1.925,-0.4623,-0.5139,0.121,1.638]],[48,48,1,1,1,[0.00524,0.004213,0.001673,0.001995,0.004703,0.00362,0.003932,0.003429,0.003754,0.004363,0.003527,0.001676,0.001381,0.002483,0.001946,0.001668,0.003493,0.003682,0.005226,0.003107,0.001337,0.002087,0.003477,0.004139,0.005904,0.002489,0.004272,0.005063,0.003373,0.002432,0.00392,0.003341,0.005616,0.005318,0.003444,0.006353,0.002352,0.005081,0.004592,0.003785,0.001487,0.00131,0.003019,0.009003,0.003261,0.0004835,0.004691,0.001793],[-1.053,-1.24,0.01334,0.7798,-2.689,-1.006,0.8025,0.01943,-0.4764,-0.4734,0.9751,-0.5167,1.233,0.3386,0.4987,0.7023,-0.1831,-0.2572,-0.1889,0.824,1.059,-0.8416,-0.2381,-1.249,-0.6471,-1.034,-0.6466,-0.6405,-0.5969,-0.2128,-0.1061,-1.089,-0.1911,0.7624,1.493,0.2853,0.8897,1.58,1.592,-0.9284,-0.5239,0.7329,1.005,-0.3364,1.063,0.9963,-0.9639,1.125]],[48,48,3,1,48,[0.002308,0.003859,0.003262,0.008943,0.00371,0.003909,0.003325,0.008454,0.004536,0.007486,0.009089,0.00985,0.006531,0.008586,0.007931,0.00912,0.004876,0.003453,0.003491,0.004997,0.005959,0.006369,0.005096,0.003385,0.002839,0.01265,0.00249,0.001698,0.00824,0.00786,0.005215,0.006449,0.004165,0.003441,0.003434,0.0023,0.004851,0.002339,0.002881,0.00262,0.01848,0.01215,0.003879,0.002395,0.00457,0.01697,0.003167,0.007543],[0.8391,0.6011,1.71,3.806,-0.7604,0.5151,0.6303,0.416,-0.8999,-0.8413,2.282,-0.01993,1.898,-0.4932,1.178,-0.8905,1.186,1.08,0.3924,1.948,-0.5576,1.696,1.64,-0.6534,1.702,-0.4384,0.7619,1.043,-0.04114,-0.6193,-1.215,1.082,-0.9114,-0.7669,0.6838,-0.6593,1.45,-0.3786,0.187,1.389,0.1069,1.119,-0.6367,-0.2084,0.02498,6.4,-0.4894,-0.872]],[48,48,1,1,1,[0.003334,0.003013,0.002489,0.002437,0.004651,0.003514,0.002847,0.00415,0.002633,0.003288,0.005153,0.008975,0.003456,0.002042,0.004933,0.00243,0.002664,0.002862,0.002585,0.003427,0.002225,0.003531,0.004329,0.002912,0.004571,0.01352,0.00484,0.003211,0.002577,0.003135,0.001804,0.00352,0.003493,0.006811,0.002995,0.003036,0.003449,0.002155,0.004391,0.003635,0.001879,0.004759,0.008105,0.004598,0.00254,0.003844,0.003251,0.004992],[-0.1746,1.744,1.162,1.046,-0.5069,0.564,2.156,-1.024,0.1399,0.8612,0.6761,-1.42,0.8192,0.9945,1.649,-0.01036,0.8397,0.7143,0.3864,-0.2409,-0.184,-1.072,0.3501,0.4452,-0.1083,-0.02516,-0.9847,-0.5408,0.9674,1.163,0.9699,0.2334,1.396,-0.4887,-0.2878,1.418,0.2751,0.9575,0.0124,-0.1465,0.6111,-0.9596,-0.9207,1.584,0.7932,0.1318,0.3238,0.3583]],[48,1,1,1,1,[0.004903],[-0.2145]]],"w":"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"};
  // ── 안내 문구 모양 판독 ─────────────────────────────────────────────
  // "거짓말 탐지기가 / 발동되었습니다 / 입력을 위해 먼저 / N번 클릭하세요"의 획 배열을
  // 색과 무관하게 찾는 작은 합성곱 판독기다. 안내 문구는 글꼴로 그린 합성판만으로,
  // 거탐이 아닌 배경은 사냥 화면으로 학습했다. 여기에는 숫자 가중치만 있고 사진·영상은 없다.
  const PHRASE_LAYERS = PHRASE_MODEL.l.map(([input, output, kernel, stride, groups, scales, bias]) => (
    { input, output, kernel, stride, groups, scales, bias, weights: null }
  ));
  {
    const binary = typeof atob === 'function'
      ? atob(PHRASE_MODEL.w)
      : Buffer.from(PHRASE_MODEL.w, 'base64').toString('latin1');
    let offset = 0;
    for (const layer of PHRASE_LAYERS) {
      const each = layer.input / layer.groups * layer.kernel * layer.kernel;
      layer.weights = new Float32Array(layer.output * each);
      for (let i = 0; i < layer.weights.length; i++) {
        layer.weights[i] = (binary.charCodeAt(offset++) << 24 >> 24) * layer.scales[Math.floor(i / each)];
      }
    }
  }
  const phraseBuffers = [];
  const phrasePad = [];
  const phraseBuffer = (list, index, length) => {
    if (list[index]?.length !== length) list[index] = new Float32Array(length);
    return list[index];
  };

  const scorePhrase = ({ data, width, height }) => {
    const pixels = width * height;
    let input = phraseBuffer(phraseBuffers, 0, pixels * 3);
    for (let i = 0, p = 0; i < pixels; i++, p += 4) {
      input[i] = data[p] / 127.5 - 1;
      input[i + pixels] = data[p + 1] / 127.5 - 1;
      input[i + pixels * 2] = data[p + 2] / 127.5 - 1;
    }
    let w = width;
    let h = height;
    PHRASE_LAYERS.forEach((layer, index) => {
      const { kernel, stride, weights, bias, output } = layer;
      const pad = kernel >> 1;
      const outW = Math.floor((w + 2 * pad - kernel) / stride) + 1;
      const outH = Math.floor((h + 2 * pad - kernel) / stride) + 1;
      const inSize = w * h;
      const outSize = outW * outH;
      const out = phraseBuffer(phraseBuffers, index + 1, outSize * output);
      const last = index === PHRASE_LAYERS.length - 1;
      if (kernel === 1) {
        for (let o = 0; o < output; o++) {
          const plane = out.subarray(o * outSize, (o + 1) * outSize);
          plane.fill(bias[o]);
          for (let c = 0; c < layer.input; c += 4) {
            const w0 = weights[o * layer.input + c];
            const w1 = c + 1 < layer.input ? weights[o * layer.input + c + 1] : 0;
            const w2 = c + 2 < layer.input ? weights[o * layer.input + c + 2] : 0;
            const w3 = c + 3 < layer.input ? weights[o * layer.input + c + 3] : 0;
            const a = c * inSize;
            const b = a + inSize;
            const d = b + inSize;
            const e = d + inSize;
            for (let i = 0; i < outSize; i++) {
              plane[i] += w0 * input[a + i] + w1 * input[b + i] + w2 * input[d + i] + w3 * input[e + i];
            }
          }
          if (!last) for (let i = 0; i < outSize; i++) if (plane[i] < 0) plane[i] = 0;
        }
      } else {
        // 가장자리를 0으로 채운 판을 만들어 안쪽 반복문에서 경계 검사를 없앤다.
        const padW = w + 2 * pad;
        const planeSize = padW * (h + 2 * pad);
        const padded = phraseBuffer(phrasePad, index, planeSize * layer.input);
        for (let c = 0; c < layer.input; c++) {
          for (let y = 0; y < h; y++) {
            const from = c * inSize + y * w;
            padded.set(input.subarray(from, from + w), c * planeSize + (y + pad) * padW + pad);
          }
        }
        const depthwise = layer.groups > 1;
        const channels = depthwise ? 1 : layer.input;
        const each = channels * kernel * kernel;
        for (let o = 0; o < output; o++) {
          for (let i = 0, end = outSize, base = o * outSize; i < end; i++) out[base + i] = bias[o];
          for (let c = 0; c < channels; c++) {
            const plane = (depthwise ? o : c) * planeSize;
            for (let ky = 0; ky < kernel; ky++) {
              const at = o * each + (c * kernel + ky) * kernel;
              const k0 = weights[at];
              const k1 = weights[at + 1];
              const k2 = weights[at + 2];
              const k3 = kernel > 3 ? weights[at + 3] : 0;
              const k4 = kernel > 3 ? weights[at + 4] : 0;
              for (let y = 0; y < outH; y++) {
                let s = plane + (y * stride + ky) * padW;
                let t = o * outSize + y * outW;
                if (kernel === 3) {
                  for (let x = 0; x < outW; x++, s += stride, t++) {
                    out[t] += k0 * padded[s] + k1 * padded[s + 1] + k2 * padded[s + 2];
                  }
                } else {
                  for (let x = 0; x < outW; x++, s += stride, t++) {
                    out[t] += k0 * padded[s] + k1 * padded[s + 1] + k2 * padded[s + 2]
                      + k3 * padded[s + 3] + k4 * padded[s + 4];
                  }
                }
              }
            }
          }
          for (let i = o * outSize, end = i + outSize; i < end; i++) if (out[i] < 0) out[i] = 0;
        }
      }
      input = out;
      w = outW;
      h = outH;
    });
    let best = 0;
    for (let i = 1; i < w * h; i++) if (input[i] > input[best]) best = i;
    return {
      probability: 1 / (1 + Math.exp(-input[best])),
      centerX: (best % w * 8 + 3.5) / width,
      centerY: (Math.floor(best / w) * 8 + 3.5) / height
    };
  };

  // 확정 문턱은 실제 영상·공개 사진(학습에 쓰지 않음)과 일반 사냥 화면을 나란히 재서 정했다.
  const PHRASE_CONFIRM = 0.88;
  // 이보다 낮으면 안내 문구 모양이 없는 화면이다. 옛 색·줄 배열 후보만 있을 때 거른다.
  const PHRASE_TRACE = 0.5;
  const phraseEvidence = (imageData) => {
    const text = imageData?.textImage;
    if (!text?.data || text.data.length !== text.width * text.height * 4 || text.width < 64) return null;
    if (!text.phrase) text.phrase = scorePhrase(text);
    return text.phrase;
  };
  proto.scoreActivationPhrase = scorePhrase;

  const phraseMatch = (imageData, phrase) => {
    const height = Math.round(imageData.height * 0.31);
    const width = Math.round(imageData.height * 0.24);
    const x = Math.round(phrase.centerX * imageData.width - width / 2);
    const y = Math.round(phrase.centerY * imageData.height - height * 0.58);
    return {
      found: true,
      // 쓰지 않던 옛 이름을 다시 쓴다. 이미 도는 수신기와 매일 검토 도구가 아는 값이다.
      kind: 'activation-banner',
      type: '발동 안내형 거짓말 탐지기',
      confidence: phrase.probability,
      structuralStrength: 1,
      x: Math.min(Math.max(0, x), Math.max(0, imageData.width - width)),
      y: Math.min(Math.max(0, y), Math.max(0, imageData.height - height)),
      width,
      height
    };
  };

  proto.findPopupUniqueStructureEvidence = function findPopupUniqueStructureEvidence(imageData) {
    // 평소에는 두 번에 한 번만 문구를 읽고, 옛 규칙의 후보가 보이면 바로 읽어 확인한다.
    let phrase = imageData?.skipPhraseScan ? null : phraseEvidence(imageData);
    if (phrase?.probability >= PHRASE_CONFIRM) return phraseMatch(imageData, phrase);
    const circle = findCircularClickDetector(imageData);
    if (phrase && phrase.probability < PHRASE_TRACE) return circle;
    const clickPrompt = findClickInstructionPanel(imageData);
    const banner = clickPrompt || findActivationBanner(imageData);
    if (!banner) return circle;
    if (!phrase) phrase = phraseEvidence(imageData);
    if (phrase?.probability >= PHRASE_CONFIRM) return phraseMatch(imageData, phrase);
    // 문구 흔적이 전혀 없는 색·줄 배열은 꽃·스킬창·인벤토리 같은 배경이다.
    if (phrase && phrase.probability < PHRASE_TRACE) return circle;
    if (clickPrompt) return clickPrompt;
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
