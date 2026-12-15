#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const 프로젝트 = path.resolve(__dirname, '..');

let 알림목록 = [];
const 캔버스만들기 = () => {
  let 현재프레임 = null;
  const ctx = {
    clearRect() {},
    drawImage(source) {
      if (source && source.__frame) 현재프레임 = source.__frame;
    },
    getImageData(x, y, width, height) {
      if (현재프레임 && 현재프레임.width === width && 현재프레임.height === height) {
        return {
          width,
          height,
          data: new Uint8ClampedArray(현재프레임.data)
        };
      }
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    },
    fillRect() {},
    fillText() {},
    measureText() { return { width: 10 }; },
    setLineDash() {},
    strokeRect() {}
  };
  return {
    width: 0,
    height: 0,
    style: {},
    classList: { add() {}, remove() {} },
    getContext() { return ctx; },
    addEventListener() {},
    getBoundingClientRect() { return { width: 1920, height: 1080 }; }
  };
};

let rVfc콜백 = null;
let rVfc번호 = 0;
let 취소된rVfc = [];
const 가짜비디오 = {
  readyState: 2,
  HAVE_CURRENT_DATA: 2,
  videoWidth: 1920,
  videoHeight: 1080,
  __frame: null,
  classList: { add() {}, remove() {} },
  addEventListener() {},
  getBoundingClientRect() { return { width: 1920, height: 1080 }; },
  requestVideoFrameCallback(cb) {
    rVfc콜백 = cb;
    return ++rVfc번호;
  },
  cancelVideoFrameCallback(id) {
    취소된rVfc.push(id);
    rVfc콜백 = null;
  }
};

const 토글상태 = {
  'toggle-rune-detection': { checked: false },
  'toggle-popup-detection': { checked: true }
};

global.window = global;
global.addEventListener = () => {};
global.document = {
  hidden: false,
  getElementById(id) {
    if (id === 'game-video') return 가짜비디오;
    if (id === 'analysis-canvas' || id === 'roi-overlay-canvas') return 캔버스만들기();
    return 토글상태[id] || null;
  },
  createElement(tag) {
    return tag === 'canvas' ? 캔버스만들기() : {};
  }
};

global.audioNotifier = {
  notify(message, category, options = {}) {
    알림목록.push({ message, category, options });
  }
};

let 예약콜백 = null;
global.setInterval = (cb) => { 예약콜백 = cb; return 1; };
global.clearInterval = () => { 예약콜백 = null; };

[
  'js/거탐인식기기준.js',
  'js/imageAnalyzer.js',
  'js/검출정확도개선.js',
  'js/거탐검출정확도.js',
  'js/screenCapture.js'
].forEach((파일) => require(path.join(프로젝트, 파일)));

const ImageAnalyzer = global.imageAnalyzer.constructor;

const 빈프레임만들기 = (fill = [30, 50, 70]) => {
  const width = 240;
  const height = 135;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = 255;
  }
  return { width, height, data };
};

const 도형일치만들기 = (score = 10, normalizedScore = 0.625) => ({
  found: true,
  verified: true,
  type: '거짓말 탐지기 팝업',
  detectedType: '도형 선택형 거짓말 탐지기',
  templateEvidence: 'shape-panel-layout',
  score,
  normalizedScore,
  confidence: 1 - normalizedScore,
  titleEvidence: true,
  colorEvidence: { bright: 0.72, neutral: 0.75, yellow: 0.05 },
  evidenceBox: { x: 100, y: 40, width: 64, height: 56 },
  x: 100,
  y: 40,
  width: 57,
  height: 57
});

const 불일치결과 = {
  found: false,
  verified: false,
  type: '',
  detectedType: '',
  confidence: 0,
  normalizedScore: 1.4,
  score: 28
};

const 원래시각 = Date.now;
let 가상시각 = 100000;
Date.now = () => 가상시각;

try {
  // 1) 직전 프레임 이력 상한(8) + JSON 진단 지표 검증
  {
    알림목록 = [];
    const 분석기 = new ImageAnalyzer();
    let 호출번호 = 0;
    분석기.findPopupTemplateMatch = () => ({
      found: 호출번호 >= 10,
      type: '도형 선택형 거짓말 탐지기',
      score: 호출번호 >= 10 ? 10 : 24,
      normalizedScore: 호출번호 >= 10 ? 0.625 : 1.5,
      templateCandidates: [
        { type: '도형 선택형 거짓말 탐지기', found: 호출번호 >= 10, score: 10, normalizedScore: 0.625 }
      ]
    });
    분석기.verifyPopupTemplateMatch = () => (++호출번호 >= 11 ? 도형일치만들기() : 불일치결과);

    for (let i = 0; i < 12; i++) {
      가상시각 += 300;
      const frame = 빈프레임만들기([20 + i, 40, 60]);
      frame.frameMeta = { frameId: i + 1, isDuplicateFrame: false, presentedFrames: i + 1, mediaTime: i * 0.3, capturedAt: 가상시각 };
      분석기.processPopupStructureFrame(frame);
    }

    assert.equal(알림목록.length, 1, '12프레임(마지막 2프레임 양성)에서 1회 알림이 울려야 합니다.');
    assert.equal(분석기.popupState.preAlertHistory.length, 8, '직전 프레임 이력은 최대 8장으로 제한되어야 합니다.');
    const ev = 알림목록[0].options.evidence;
    assert.match(ev.detectorVersion, /^\d{4}-\d{2}-\d{2}\.\d+$/);
    const loaded = 분석기.processPopupStructureFrame.toString();
    assert.ok(loaded.includes("detectorVersion:'" + ev.detectorVersion + "'"));
    assert.equal(ev.templateEvidence, 'shape-panel-layout');
    assert.equal(ev.consecutiveCount, 2);
    assert.equal(ev.requiredConsecutive, 2);
    assert.equal(ev.normalizedScore, 0.625);
    assert.equal(ev.titleEvidence, true);
    assert.equal(ev.frameId, 12);
    assert.equal(ev.triggerTrail.length, 8, 'JSON triggerTrail은 최근 8프레임을 담아야 합니다.');
    assert.equal(ev.triggerTrail[7].verified, true);
    assert.equal(ev.triggerTrail[6].verified, true);
    assert.equal(ev.triggerTrail[5].verified, false);
    assert.equal(ev.triggerTrail[7].offsetFromAlertMs, 0);
    assert.equal(ev.triggerTrail[6].offsetFromAlertMs, -300);
    assert.equal(ev.preAlertFrames.length, 8, '사전 프레임 이미지 버퍼는 8장으로 제한되어야 합니다.');
    assert.equal(ev.preAlertFrames[7].data.length, 240 * 135 * 4);
  }

  // 2) 동일 제시 프레임 중복 제거: 포그라운드 정지 프레임(rVFC 미진행 + 동일 픽셀)은 1프레임 오탐을 승격시키지 않음
  {
    알림목록 = [];
    const 관리자 = global.screenCaptureManager;
    const 분석기 = global.imageAnalyzer;
    분석기.reset();
    관리자.stopVideoFrameTracking();
    관리자.isStreaming = true;
    document.hidden = false;

    const 원래탐색 = 분석기.findPopupTemplateMatch;
    const 원래검증 = 분석기.verifyPopupTemplateMatch;
    try {
      분석기.findPopupTemplateMatch = () => ({ found: true, type: '도형 선택형 거짓말 탐지기', score: 10, normalizedScore: 0.625 });
      분석기.verifyPopupTemplateMatch = () => 도형일치만들기();

      관리자.startLoop();
      assert.equal(typeof rVfc콜백, 'function', 'rVFC가 등록되어야 합니다.');

      const 정지프레임 = 빈프레임만들기([80, 90, 100]);
      가짜비디오.__frame = 정지프레임;
      rVfc콜백(100, { presentedFrames: 1, mediaTime: 0.1 });

      // 6회 150ms 틱 실행 (정지 프레임 유지, 빠른 템플릿 신호도 매 틱 true)
      for (let t = 0; t < 6; t++) {
        가상시각 += 150;
        예약콜백();
      }
      assert.equal(알림목록.length, 0, '동일한 정지 프레임만 반복되면 2프레임 연속 알림이 울리면 안 됩니다.');
      assert.ok(분석기.popupState.duplicateFramesSkipped >= 4, '중복 정지 프레임 스킵 수가 기록되어야 합니다.');

      // 이제 실제로 새로운 프레임이 제시됨 (rVFC 진행, 픽셀은 정적인 실제 팝업 상황)
      rVfc콜백(1000, { presentedFrames: 2, mediaTime: 1.0 });
      가상시각 += 150;
      예약콜백();
      assert.equal(알림목록.length, 1, '실제 새 프레임이 제시되면 정적인 실제 팝업도 놓치지 않고 알려야 합니다.');

      // 알림 뒤 스트림이 3초 넘게 멈춰 있어도 3초 반복 알림 타이머는 정상 동작해야 함
      가상시각 += 3000;
      예약콜백();
      assert.equal(알림목록.length, 2, '정지 프레임 중에도 3초 반복 알림은 정상 동작해야 합니다.');
      assert.equal(알림목록[1].options.repeat, true);
    } finally {
      분석기.findPopupTemplateMatch = 원래탐색;
      분석기.verifyPopupTemplateMatch = 원래검증;
      관리자.isStreaming = false;
      관리자.stopCapture();
    }
  }

  // 3) 백그라운드 탭(rVFC 중단)에서도 동일 바이트 정지 프레임은 차단하고, 1픽셀 변화한 새 프레임은 즉시 통과
  {
    알림목록 = [];
    const 관리자 = global.screenCaptureManager;
    const 분석기 = global.imageAnalyzer;
    분석기.reset();
    관리자.stopVideoFrameTracking();
    관리자.isStreaming = true;
    document.hidden = true;

    const 원래탐색 = 분석기.findPopupTemplateMatch;
    const 원래검증 = 분석기.verifyPopupTemplateMatch;
    try {
      분석기.findPopupTemplateMatch = () => ({ found: true, type: '도형 선택형 거짓말 탐지기', score: 10, normalizedScore: 0.625 });
      분석기.verifyPopupTemplateMatch = () => 도형일치만들기();

      관리자.startLoop();
      // 백그라운드라 rVFC가 전혀 호출되지 않는 상황 시뮬레이션
      const 프레임A = 빈프레임만들기([40, 50, 60]);
      가짜비디오.__frame = 프레임A;
      for (let t = 0; t < 4; t++) {
        가상시각 += 300;
        예약콜백();
      }
      assert.equal(알림목록.length, 0, '백그라운드 정지 프레임 반복으로 단일 프레임 오탐이 확정되면 안 됩니다.');
      assert.equal(분석기.popupState.duplicateFramesSkipped, 3);

      // 단 1픽셀만 달라진 새 프레임 도착 (예: 카운트다운 숫자 변화 또는 몬스터 이동)
      const 프레임B = 빈프레임만들기([40, 50, 60]);
      프레임B.data[0] = 41;
      가짜비디오.__frame = 프레임B;
      가상시각 += 300;
      예약콜백();
      assert.equal(알림목록.length, 1, '백그라운드에서 픽셀이 변한 새 프레임은 즉시 감지해야 합니다.');
    } finally {
      분석기.findPopupTemplateMatch = 원래탐색;
      분석기.verifyPopupTemplateMatch = 원래검증;
      document.hidden = false;
      관리자.isStreaming = false;
      관리자.stopCapture();
    }
  }

  // 4) reset() 시 모든 팝업 세션 잠금(popupEventActive, repeatAlertUntil 등)과 이력이 완전히 초기화됨
  {
    알림목록 = [];
    const 분석기 = new ImageAnalyzer();
    분석기.findPopupTemplateMatch = () => ({ found: true, type: '도형 선택형 거짓말 탐지기', score: 10, normalizedScore: 0.625 });
    분석기.verifyPopupTemplateMatch = () => 도형일치만들기();

    for (let i = 0; i < 2; i++) {
      가상시각 += 300;
      const frame = 빈프레임만들기([10 + i, 20, 30]);
      frame.frameMeta = { frameId: i + 1, isDuplicateFrame: false, presentedFrames: i + 1, capturedAt: 가상시각 };
      분석기.processPopupStructureFrame(frame);
    }
    assert.equal(알림목록.length, 1);
    assert.equal(분석기.popupState.popupEventActive, true, '알림 후 팝업 세션 잠금이 활성화되어야 합니다.');
    assert.ok(분석기.popupState.repeatAlertUntil > 가상시각, '반복 알림 창이 설정되어야 합니다.');

    // 공유 중지 -> reset()
    분석기.reset();
    assert.equal(분석기.popupState.popupEventActive, false, 'reset 후 popupEventActive가 해제되어야 합니다.');
    assert.equal(분석기.popupState.popupEventStartedAt, 0);
    assert.equal(분석기.popupState.popupEventLastEvidenceAt, 0);
    assert.equal(분석기.popupState.repeatAlertUntil, 0);
    assert.equal(분석기.popupState.repeatAlertCount, 0);
    assert.equal(분석기.popupState.repeatAlertType, '');
    assert.equal(분석기.popupState.lastAlertAt, 0);
    assert.equal(분석기.popupState.colorIndependentScanIndex, 0);
    assert.deepEqual(분석기.popupState.preAlertHistory, []);
    assert.equal(분석기.popupState.duplicateFramesSkipped, 0);
    assert.equal(분석기.popupState.lastPresentedFrameKey, null);

    // reset 후 3초가 지나 빈 프레임이 와도 이전 세션의 잔여 반복 알림이 울리면 안 됨
    분석기.verifyPopupTemplateMatch = () => 불일치결과;
    가상시각 += 3100;
    분석기.processPopupStructureFrame(빈프레임만들기([1, 2, 3]));
    assert.equal(알림목록.length, 1, 'reset 뒤 이전 세션의 3초 반복 알림이 새 세션에서 울리면 안 됩니다.');

    // reset 직후(15초 미만) 새 팝업이 뜨면 이전 세션 잠금에 막히지 않고 즉시 새로 알려야 함
    분석기.verifyPopupTemplateMatch = () => 도형일치만들기();
    for (let i = 0; i < 2; i++) {
      가상시각 += 300;
      const frame = 빈프레임만들기([50 + i, 60, 70]);
      frame.frameMeta = { frameId: i + 1, isDuplicateFrame: false, presentedFrames: i + 1, capturedAt: 가상시각 };
      분석기.processPopupStructureFrame(frame);
    }
    assert.equal(알림목록.length, 2, 'reset 후 새 세션에서 15초 이내 새 팝업이 정상 알림되어야 합니다.');
  }
} finally {
  Date.now = 원래시각;
}

console.log('✅ 거탐 증거·정지 프레임 중복제거·세션 reset 회귀 통과');
