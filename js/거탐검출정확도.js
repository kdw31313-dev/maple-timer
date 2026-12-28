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
  // 후보 자리를 두 배 해상도(화면 높이 540 기준 192x224)로 다시 읽는 확인기. 낱글자 획이 보이는
  // 크기라서 이름표·칭호·획득 문구가 여러 줄 쌓인 모양과 실제 안내 문구를 가른다.
  const PHRASE_CHECK_MODEL = {"l":[[3,12,3,2,1,[0.004203,0.001778,0.009514,0.00297,0.002844,0.004011,0.001598,0.002663,0.0048,0.002152,0.001874,0.001593],[0.3369,-0.6027,0.4911,0.4989,0.04223,0.5468,0.623,-0.3721,0.4161,0.5668,0.14,-0.3727]],[12,12,3,2,12,[0.005052,0.02394,0.01016,0.01069,0.007467,0.01317,0.0555,0.01057,0.01444,0.02701,0.02321,0.01332],[-0.5515,0.4497,0.04619,-0.09008,0.1534,-0.06272,-0.04112,0.2033,-0.05621,0.5035,0.09758,-0.6987]],[12,24,1,1,1,[0.006404,0.006519,0.008038,0.006489,0.006181,0.008605,0.005105,0.006108,0.007543,0.003596,0.003444,0.006803,0.005222,0.01009,0.006002,0.002623,0.009746,0.002181,0.002844,0.005806,0.01005,0.00438,0.004745,0.00844],[0.007893,-0.682,0.612,-0.3896,-0.4918,0.9979,0.121,-0.2282,-0.05054,0.4778,0.8412,0.1554,0.4333,-1.25,-0.8283,-0.03448,-0.08232,0.5833,0.574,0.3456,-0.4211,0.7095,0.6546,-0.2857]],[24,24,3,1,24,[0.01057,0.006823,0.007996,0.007854,0.006985,0.02239,0.01827,0.004832,0.01116,0.02774,0.01246,0.01395,0.01719,0.003685,0.002918,0.01071,0.005229,0.01584,0.008921,0.01412,0.007952,0.01645,0.02208,0.007276],[-0.01709,-0.002723,0.05188,-0.09482,0.3556,-0.09515,0.03019,0.3978,-0.06161,-0.4058,-0.4789,-0.06794,-0.3195,0.3721,0.169,1.127,0.3504,2.801,-0.5062,-0.1422,0.2932,-0.5335,0.819,-0.1124]],[24,32,1,1,1,[0.003268,0.004775,0.006351,0.006356,0.008087,0.007038,0.003014,0.002389,0.005908,0.006051,0.01138,0.004942,0.009289,0.006036,0.004131,0.006644,0.008582,0.003572,0.003583,0.005134,0.005341,0.003416,0.003906,0.004952,0.005889,0.005407,0.003781,0.007364,0.00395,0.005114,0.007477,0.002277],[0.1599,0.8106,-0.7488,0.6507,0.09171,-0.1283,0.2055,0.03232,-0.3519,0.3236,-0.5959,-0.3226,-0.1137,1.07,0.8807,0.5741,0.6336,-0.1594,0.247,0.3963,-0.02814,0.7771,-0.273,0.7216,0.01393,-0.07672,-0.0204,0.1719,0.9033,-0.5754,-0.202,0.2042]],[32,32,3,2,32,[0.007948,0.007544,0.004645,0.004638,0.0049,0.005615,0.005855,0.005219,0.004195,0.00457,0.005249,0.007533,0.003118,0.006256,0.005046,0.00565,0.005742,0.005046,0.007431,0.006159,0.006802,0.006557,0.005548,0.0072,0.004145,0.005881,0.007893,0.004652,0.008087,0.006104,0.00554,0.01099],[0.1075,-0.8714,-0.01101,0.7753,-0.04129,-0.1306,0.666,-0.7659,-0.4826,-0.2954,-0.1797,-0.1161,-0.08808,0.7881,-0.8019,1.007,-1.233,-0.08495,1.864,-0.1572,1.669,0.01618,0.06857,-0.1362,1.14,-0.3314,1.1,1.157,-1.094,-1.054,-0.06348,0.108]],[32,48,1,1,1,[0.004499,0.004493,0.003925,0.001683,0.001988,0.00353,0.004039,0.00496,0.003514,0.004868,0.00365,0.002462,0.005793,0.002907,0.003288,0.004136,0.005069,0.003691,0.003287,0.004809,0.003071,0.002717,0.001831,0.002554,0.003501,0.003992,0.002637,0.001805,0.002791,0.004782,0.002929,0.001415,0.003411,0.00331,0.007031,0.00633,0.00081,0.002581,0.002829,0.003791,0.004155,0.004522,0.001663,0.004801,0.006195,0.004938,0.007077,0.00332],[-0.2895,-0.5381,0.06605,0.7884,0.1163,0.2548,-0.2742,1.423,0.8982,1.693,0.2824,0.6075,-0.8469,0.09806,-0.03059,0.1022,2.031,1.451,0.5685,-0.2054,0.267,-0.311,0.2113,0.8382,1.452,0.5458,1.182,0.2569,0.6852,0.1542,0.4593,0.7642,-0.09459,-0.04363,0.1152,0.2058,0.6243,0.9625,0.03383,-0.4109,1.089,0.09264,1.054,0.991,0.8947,-0.2934,1.128,0.5553]],[48,48,5,1,48,[0.002451,0.00331,0.00398,0.007594,0.007889,0.003954,0.009968,0.003552,0.008012,0.004602,0.005051,0.008283,0.00359,0.006729,0.007797,0.003307,0.004047,0.004725,0.005892,0.003802,0.004138,0.004698,0.01398,0.007076,0.005092,0.004805,0.00718,0.007558,0.005147,0.004125,0.007684,0.007417,0.007287,0.002849,0.004962,0.003235,0.01481,0.006601,0.008019,0.00631,0.003973,0.005362,0.009789,0.004458,0.003652,0.00447,0.00316,0.004012],[0.647,0.1929,1.572,0.3799,0.1912,0.661,0.57,-0.3483,-0.06427,0.2525,0.07191,1.097,0.7894,1.082,0.3442,-0.01399,0.3129,-0.2247,1.248,0.7513,-1.251,0.6579,-0.5627,0.5991,-0.371,0.2907,0.7634,1.145,0.1922,0.3868,-0.2223,1.177,0.7474,0.2249,-0.04521,0.3049,0.3368,0.8053,1.597,-0.4534,-0.9733,0.6525,0.9405,-0.9539,0.2809,0.2175,-0.472,0.5003]],[48,48,1,1,1,[0.002988,0.004238,0.002974,0.003604,0.004179,0.004891,0.003473,0.004499,0.003675,0.002245,0.001539,0.001715,0.003902,0.00444,0.002955,0.003044,0.004848,0.003194,0.003248,0.005289,0.0045,0.002444,0.00239,0.002457,0.004403,0.003263,0.003701,0.003991,0.004693,0.003036,0.002401,0.002384,0.005471,0.001906,0.002414,0.006313,0.00124,0.004527,0.004,0.004103,0.003565,0.004591,0.00364,0.003302,0.002328,0.001778,0.004213,0.002568],[0.1647,-0.5963,0.6659,-0.03238,0.4791,1.18,-0.1096,0.854,-0.1158,0.9762,0.6167,0.6046,0.08546,-0.3692,-0.8171,-0.205,0.8484,0.532,1.117,-0.989,0.03404,0.2983,0.5008,0.6315,0.2037,0.2069,0.7697,0.4109,-0.08684,0.3859,0.09957,0.9002,0.2196,0.8021,0.6464,0.08806,0.9594,0.5604,-0.7712,0.5608,-0.6477,-0.9141,-0.6426,1.103,1.087,-0.2437,0.4252,0.07258]],[48,48,5,1,48,[0.002743,0.003158,0.003194,0.004426,0.003389,0.003511,0.008299,0.005356,0.004429,0.005992,0.00455,0.005146,0.007527,0.002755,0.00556,0.004032,0.004125,0.007851,0.003997,0.004916,0.002966,0.004146,0.005626,0.005558,0.00448,0.004228,0.005123,0.004323,0.003272,0.002403,0.006257,0.00411,0.002503,0.005904,0.005261,0.001977,0.01215,0.004053,0.003257,0.004563,0.004475,0.002063,0.005118,0.005501,0.006098,0.005101,0.003009,0.004084],[-0.03325,-0.5934,1.028,-0.7324,0.4348,-0.3992,-0.5431,0.515,-0.3048,0.124,0.2174,1.888,0.6047,-0.3124,-0.466,0.6895,0.2918,0.03369,0.08611,0.3912,-0.235,1.797,0.4948,0.7815,-0.5177,0.8521,0.6717,-0.2943,-0.1883,-0.6473,-0.6789,0.9978,0.05355,-0.1359,0.15,0.8045,2.112,-0.4166,0.7712,0.8151,0.5185,0.3202,1.034,0.08905,0.0351,0.9174,-1.11,0.6511]],[48,48,1,1,1,[0.004461,0.002851,0.004705,0.003804,0.004401,0.00294,0.004525,0.004134,0.003162,0.004419,0.004533,0.003515,0.004567,0.005573,0.005437,0.003526,0.003546,0.004149,0.005422,0.003331,0.004179,0.003532,0.002688,0.003217,0.002998,0.002028,0.003344,0.003017,0.002439,0.002669,0.002591,0.002664,0.005038,0.004809,0.004878,0.005112,0.006965,0.002092,0.00568,0.003617,0.002392,0.003232,0.005274,0.003801,0.002793,0.004423,0.003809,0.003524],[-0.2452,0.535,0.5434,0.7412,0.2907,0.9193,0.6167,-0.3731,0.2458,0.6946,0.1712,-1.041,1.236,-0.2395,-1.138,1.51,-0.2885,-0.3577,0.2663,-0.2738,0.1068,0.8319,-0.832,0.5012,-0.2035,0.924,-0.8218,-0.6025,1.214,0.7682,0.6699,0.395,-1.349,0.3384,-0.1179,-0.6325,0.0004636,0.1914,-0.5569,-0.3582,-0.4117,0.4448,-0.7088,0.1303,0.2122,-0.08826,0.1544,0.4394]],[48,48,3,2,48,[0.003304,0.005672,0.003943,0.004114,0.00519,0.005686,0.003317,0.004287,0.004525,0.00427,0.003545,0.00679,0.003768,0.004498,0.003627,0.005413,0.004367,0.004645,0.004779,0.007162,0.005127,0.005723,0.00519,0.00537,0.003816,0.00559,0.006092,0.006223,0.008208,0.01083,0.006703,0.0066,0.003348,0.004891,0.005464,0.003325,0.002921,0.009896,0.003674,0.006052,0.005754,0.004767,0.003561,0.00389,0.005562,0.003861,0.004799,0.004212],[0.477,-0.2361,-1.03,1.239,0.643,0.6495,-0.3784,1.038,-0.7143,-0.4525,0.7147,-0.04524,-0.569,-0.02023,-0.616,-0.5757,-0.4067,-0.569,1.132,-0.4987,-0.47,-0.281,-0.4071,-0.7401,1.068,0.3216,-0.5673,1.294,-0.07952,0.4801,-0.9437,-0.6299,0.6333,0.3301,-0.4592,1.667,0.7358,1.099,-0.817,1.389,-0.7197,-0.6762,-0.7281,-0.5847,-0.8592,-0.3527,0.2318,1.136]],[48,56,1,1,1,[0.002936,0.001807,0.004272,0.001872,0.002521,0.004445,0.0023,0.003154,0.002292,0.002251,0.002968,0.005706,0.001888,0.003837,0.004933,0.002912,0.003482,0.005341,0.00381,0.005306,0.002667,0.003353,0.003579,0.004208,0.002491,0.004539,0.001462,0.003608,0.002961,0.005047,0.00478,0.001997,0.002626,0.001674,0.002786,0.003363,0.004408,0.001851,0.003566,0.00206,0.00179,0.00241,0.003554,0.003324,0.003551,0.002723,0.005771,0.002182,0.001702,0.002143,0.003725,0.002696,0.002404,0.001834,0.00394,0.002077],[0.696,0.4512,1.66,0.618,1.03,-0.3146,1.653,0.2024,0.7391,0.3163,0.6915,-0.541,0.6286,-0.4694,1.355,0.7198,0.5118,-0.1633,0.3463,0.2911,0.05605,-0.4273,0.8122,0.5996,0.5508,-0.4032,0.8252,-0.4351,0.7572,-0.3535,-0.04785,0.3019,-1.25,0.7535,0.08668,0.3239,-1.128,0.7325,-0.009595,0.7587,0.1038,0.1937,0.5235,1.395,0.2492,0.5406,-0.3558,-0.5711,0.349,0.05029,0.2902,-0.1878,0.2082,0.79,0.4925,0.6229]],[56,56,5,1,56,[0.006517,0.006274,0.002399,0.007176,0.003671,0.004029,0.003262,0.00384,0.003336,0.008121,0.005854,0.002693,0.005138,0.005097,0.003148,0.005169,0.002711,0.006371,0.002859,0.003572,0.005677,0.004887,0.008995,0.004061,0.006754,0.002953,0.008512,0.002933,0.00559,0.003666,0.00286,0.007714,0.004522,0.01018,0.005919,0.002995,0.004364,0.007511,0.004455,0.006611,0.009142,0.007719,0.006573,0.005996,0.003257,0.003739,0.002438,0.004119,0.006098,0.004245,0.006062,0.005991,0.004777,0.008204,0.004688,0.005367],[0.08511,-0.06133,-0.5693,0.6138,-0.02527,0.4542,0.8679,0.4606,-0.5626,-0.9259,0.8843,-0.2023,-0.6892,1.126,-0.7107,0.7557,-0.08655,-0.181,-0.5692,-0.5369,0.585,-0.6157,0.05645,-0.8958,0.0181,-0.6542,1.103,-0.2221,-0.495,-0.3529,0.01232,-0.6769,-0.8332,-1.777,0.2511,-1.051,-0.681,0.09949,0.7476,0.6426,-0.842,0.1483,-0.5852,2.099,0.1252,0.8204,0.1066,-0.434,1.062,-0.1311,-0.3957,-0.2564,0.2221,-0.9157,0.01095,-1.261]],[56,56,1,1,1,[0.001816,0.002618,0.002404,0.004585,0.002244,0.003324,0.002108,0.002328,0.00399,0.002687,0.00264,0.003188,0.003653,0.002255,0.003139,0.003197,0.002618,0.001962,0.002782,0.002988,0.004609,0.002753,0.001978,0.00295,0.00447,0.002204,0.003924,0.003338,0.002023,0.004818,0.001987,0.002229,0.003315,0.002876,0.002656,0.003314,0.003273,0.002703,0.003919,0.003355,0.005083,0.001806,0.003159,0.00361,0.002488,0.002974,0.003674,0.002712,0.003255,0.002996,0.004087,0.002584,0.006269,0.002955,0.002669,0.002783],[0.8971,0.2914,-0.2613,-0.5895,0.1788,0.3488,-0.4839,0.05695,-0.742,0.06349,0.08616,-0.5802,-0.5702,-0.1612,0.2919,0.7258,0.1396,0.3679,0.6636,0.8504,-0.3114,-0.06489,0.1625,0.3327,-0.1571,-0.1087,-0.2774,0.2195,0.218,-0.9797,0.1935,0.6067,0.5266,0.2676,-0.4985,-1.384,-1.455,-0.9967,0.1652,0.9375,0.6394,1.066,-0.2757,0.4339,-0.06093,-0.4934,0.3953,0.3533,0.5915,-0.2,0.1769,0.2367,-1.004,0.3898,0.227,-1.079]],[56,56,3,1,56,[0.004955,0.004601,0.003859,0.007221,0.008299,0.005862,0.004652,0.005166,0.005031,0.007552,0.01107,0.005334,0.001915,0.00752,0.004965,0.003298,0.005394,0.008354,0.004556,0.006819,0.006036,0.007454,0.00811,0.005742,0.007321,0.005517,0.006051,0.007556,0.004331,0.007324,0.005824,0.01018,0.01065,0.0101,0.009732,0.006518,0.005183,0.005687,0.004684,0.006007,0.003102,0.007057,0.005349,0.00428,0.01691,0.003273,0.002855,0.004111,0.008313,0.007843,0.003424,0.007977,0.003583,0.00557,0.009327,0.004661],[-0.9819,1.292,0.5152,0.06537,1.023,-0.3278,-0.5024,-0.6072,-0.01151,0.7353,0.1103,0.6234,-0.3124,1.409,0.1468,-0.9763,1.27,1.258,0.1053,0.6152,-0.7407,1.53,0.1785,-0.6778,-0.531,0.1107,-0.5907,-0.3317,0.6354,-0.529,-0.1056,1.114,-0.6801,0.4898,-0.3625,0.4305,-0.02487,-0.2653,-0.5578,-0.6586,-0.8357,-0.6166,-0.06403,1.239,-0.6155,-0.5705,-0.7271,-0.7942,0.4635,0.9637,-0.8702,0.7759,0.3895,-0.4543,1.849,-0.5669]],[56,56,1,1,1,[0.003227,0.003095,0.002831,0.003585,0.003179,0.003648,0.002661,0.005461,0.00303,0.003999,0.002559,0.001985,0.00481,0.003592,0.002653,0.002689,0.003054,0.003066,0.005265,0.005635,0.005355,0.00516,0.004432,0.003004,0.003171,0.005266,0.002699,0.004395,0.003403,0.00425,0.00256,0.002584,0.002766,0.004203,0.003014,0.00432,0.003691,0.003605,0.002233,0.004236,0.002679,0.003705,0.004157,0.004236,0.003192,0.004986,0.004875,0.00255,0.004463,0.002853,0.004484,0.004522,0.004319,0.005526,0.00346,0.004491],[-0.1913,-0.05017,-0.2727,0.9664,0.07045,0.9165,-0.1729,0.6248,-0.3255,0.5625,0.07943,-0.2513,-0.449,-0.6972,0.8984,0.8297,-0.7139,-0.09362,0.6379,-0.9626,1.74,0.7011,0.69,1.133,0.8449,-0.9601,0.8426,1.452,0.1565,-0.1082,0.3225,1.112,0.3163,0.07765,1.23,-0.29,1.547,0.1688,0.3427,-1.133,0.8614,-0.9632,1.262,-0.1562,1.541,1.578,0.4063,0.5031,-0.9306,0.4298,-0.2456,1.585,0.6571,-1.227,0.7424,-0.5656]],[56,1,1,1,1,[0.00591],[-0.1124]]],"w":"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"};
  const readPhraseModel = (model) => {
    const layers = model.l.map(([input, output, kernel, stride, groups, scales, bias]) => (
      { input, output, kernel, stride, groups, scales, bias, weights: null }
    ));
    const binary = typeof atob === 'function'
      ? atob(model.w)
      : Buffer.from(model.w, 'base64').toString('latin1');
    let offset = 0;
    for (const layer of layers) {
      const each = layer.input / layer.groups * layer.kernel * layer.kernel;
      layer.weights = new Float32Array(layer.output * each);
      for (let i = 0; i < layer.weights.length; i++) {
        layer.weights[i] = (binary.charCodeAt(offset++) << 24 >> 24) * layer.scales[Math.floor(i / each)];
      }
    }
    return { layers, buffers: [], pads: [] };
  };
  const PHRASE_FINDER = readPhraseModel(PHRASE_MODEL);
  const PHRASE_CHECKER = readPhraseModel(PHRASE_CHECK_MODEL);
  const phraseBuffer = (list, index, length) => {
    if (list[index]?.length !== length) list[index] = new Float32Array(length);
    return list[index];
  };

  const runPhraseModel = (model, { data, width, height }) => {
    const phraseBuffers = model.buffers;
    const phrasePad = model.pads;
    const pixels = width * height;
    let input = phraseBuffer(phraseBuffers, 0, pixels * 3);
    for (let i = 0, p = 0; i < pixels; i++, p += 4) {
      input[i] = data[p] / 127.5 - 1;
      input[i + pixels] = data[p + 1] / 127.5 - 1;
      input[i + pixels * 2] = data[p + 2] / 127.5 - 1;
    }
    let w = width;
    let h = height;
    model.layers.forEach((layer, index) => {
      const { kernel, stride, weights, bias, output } = layer;
      const pad = kernel >> 1;
      const outW = Math.floor((w + 2 * pad - kernel) / stride) + 1;
      const outH = Math.floor((h + 2 * pad - kernel) / stride) + 1;
      const inSize = w * h;
      const outSize = outW * outH;
      const out = phraseBuffer(phraseBuffers, index + 1, outSize * output);
      const last = index === model.layers.length - 1;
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
    return { map: input, w, h };
  };

  // 가장 강한 자리부터 최대 네 곳. 칭호가 더 강하게 읽혀도 다른 곳의 진짜 안내를 함께 본다.
  const PHRASE_PLACES = 4;
  const scorePhrase = (image) => {
    const { map, w, h } = runPhraseModel(PHRASE_FINDER, image);
    const places = [];
    while (places.length < PHRASE_PLACES) {
      let best = -1;
      for (let i = 0; i < w * h; i++) {
        if (best >= 0 && map[i] <= map[best]) continue;
        const x = i % w;
        const y = Math.floor(i / w);
        if (!places.some((place) => Math.abs(place.x - x) <= 3 && Math.abs(place.y - y) <= 3)) best = i;
      }
      if (best < 0) break;
      const x = best % w;
      const y = Math.floor(best / w);
      places.push({
        x,
        y,
        probability: 1 / (1 + Math.exp(-map[best])),
        centerX: (x * 8 + 3.5) / image.width,
        centerY: (y * 8 + 3.5) / image.height
      });
    }
    return { ...places[0], places, map: map.slice(0, w * h), columns: w, width: image.width, height: image.height };
  };
  const checkPhrase = (image) => {
    const { map, w, h } = runPhraseModel(PHRASE_CHECKER, image);
    let best = map[0];
    for (let i = 1; i < w * h; i++) if (map[i] > best) best = map[i];
    return 1 / (1 + Math.exp(-best));
  };

  // 확정 문턱은 실제 영상·공개 사진(학습에 쓰지 않음)과 일반 사냥 화면을 나란히 재서 정했다.
  const PHRASE_CONFIRM = 0.88;
  // 두 배 해상도 확인을 통과해야 하는 점수. 조각을 줄 수 없는 화면(옛 시험)은 위 문턱만 쓴다.
  const PHRASE_CHECK = 0.5;
  // 1차가 조금 모자란 자리도 확인기가 뚜렷하게 읽으면 받아들인다(글자가 가려지거나 크기가 다른 안내).
  const PHRASE_FAINT = 0.7;
  const PHRASE_FAINT_CHECK = 0.8;
  // 이보다 낮으면 안내 문구 모양이 없는 화면이다. 옛 색·줄 배열 후보만 있을 때 거른다.
  const PHRASE_TRACE = 0.5;
  const phraseEvidence = (imageData) => {
    const text = imageData?.textImage;
    if (!text?.data || text.data.length !== text.width * text.height * 4 || text.width < 64) return null;
    if (text.phrase) return text.phrase;
    const phrase = scorePhrase(text);
    phrase.confirmed = null;
    for (const place of phrase.places) {
      const strong = place.probability >= PHRASE_CONFIRM;
      if (!strong && (place.probability < PHRASE_FAINT || !imageData.phraseZoom)) break;
      const zoom = imageData.phraseZoom?.(place.centerX, place.centerY);
      const check = zoom?.data ? checkPhrase(zoom) : null;
      if (check === null ? !strong : check < (strong ? PHRASE_CHECK : PHRASE_FAINT_CHECK)) continue;
      phrase.confirmed = { ...place, check };
      break;
    }
    text.phrase = phrase;
    return phrase;
  };
  proto.scoreActivationPhrase = scorePhrase;
  proto.checkActivationPhrase = checkPhrase;

  // 옛 색·줄 배열 후보는 그 자리 근처에 문구 흔적이 있어야 한다. 화면 반대쪽 이름표의 흔적으로는 통과하지 않는다.
  const hasPhraseTraceNear = (imageData, phrase, box) => {
    const scale = phrase.height / imageData.height;
    const centerX = (box.x + box.width / 2) * scale;
    const centerY = (box.y + box.height / 2) * scale;
    const floor = Math.log(PHRASE_TRACE / (1 - PHRASE_TRACE));
    return phrase.map.some((value, i) => value >= floor
      && Math.abs(i % phrase.columns * 8 + 3.5 - centerX) <= phrase.height * 0.18
      && Math.abs(Math.floor(i / phrase.columns) * 8 + 3.5 - centerY) <= phrase.height * 0.15);
  };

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
      // 두 배 해상도 확인 점수를 알림 근거에 남긴다.
      structuralStrength: phrase.check ?? 1,
      x: Math.min(Math.max(0, x), Math.max(0, imageData.width - width)),
      y: Math.min(Math.max(0, y), Math.max(0, imageData.height - height)),
      width,
      height
    };
  };

  proto.findPopupUniqueStructureEvidence = function findPopupUniqueStructureEvidence(imageData) {
    // 평소에는 두 번에 한 번만 문구를 읽고, 옛 규칙의 후보가 보이면 바로 읽어 확인한다.
    let phrase = imageData?.skipPhraseScan ? null : phraseEvidence(imageData);
    if (phrase?.confirmed) return phraseMatch(imageData, phrase.confirmed);
    const circle = findCircularClickDetector(imageData);
    if (phrase && phrase.probability < PHRASE_TRACE) return circle;
    const clickPrompt = findClickInstructionPanel(imageData);
    let banner = clickPrompt || findActivationBanner(imageData);
    if (!banner) return circle;
    if (!phrase) phrase = phraseEvidence(imageData);
    if (phrase?.confirmed) return phraseMatch(imageData, phrase.confirmed);
    // 문구 흔적이 전혀 없는 색·줄 배열은 꽃·스킬창·인벤토리 같은 배경이다.
    if (phrase && phrase.probability < PHRASE_TRACE) return circle;
    // 클릭 준비형도 같은 안내 문구다. 화면 다른 곳의 이름표 흔적만으로 배경 장식을 통과시키지 않는다.
    if (clickPrompt && (!phrase || hasPhraseTraceNear(imageData, phrase, clickPrompt))) return clickPrompt;
    if (clickPrompt) banner = findActivationBanner(imageData);
    if (!banner || (phrase && !hasPhraseTraceNear(imageData, phrase, banner))) return circle;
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
