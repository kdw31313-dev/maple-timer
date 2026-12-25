#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const 입력목록 = process.argv.slice(2).map((입력) => path.resolve(입력));
if (!입력목록.length) {
  console.error('사용법: node 테스트/거탐영상전체회귀.js <영상 또는 사진> [...]');
  process.exit(2);
}

for (const 입력 of 입력목록) {
  if (!fs.existsSync(입력)) {
    console.error(`자료를 찾지 못했습니다: ${입력}`);
    process.exit(2);
  }
}

global.window = global;
global.addEventListener = () => {};
global.document = {
  getElementById() { return { checked: true }; },
  createElement() { return { getContext() { return {}; } }; }
};

let 현재알림 = [];
global.audioNotifier = {
  notify(message, category) {
    현재알림.push({ message, category, time: 현재영상시각 });
  }
};

const 프로젝트폴더 = path.resolve(__dirname, '..');
[
  'js/거탐인식기기준.js',
  'js/imageAnalyzer.js',
  'js/검출정확도개선.js',
  'js/거탐검출정확도.js'
].forEach((파일) => require(path.join(프로젝트폴더, 파일)));

const ImageAnalyzer = global.imageAnalyzer.constructor;
const 분석너비 = 240;
const 분석높이 = 135;
const 빠른너비 = 144;
const 빠른높이 = 81;
const 초당프레임 = 20 / 3;
// 운영 화면처럼 240x135, 문구 판독용 480x270, 후보 자리 확인용 960x540을 위아래로 붙여 받는다.
const 문구너비 = 분석너비 * 2;
const 문구높이 = 분석높이 * 2;
const 확인너비 = 문구너비 * 2;
const 확인높이 = 문구높이 * 2;
const 프레임크기 = 확인너비 * (분석높이 + 문구높이 + 확인높이) * 4;
const 행추출 = (raw, 첫줄, 너비, 높이) => {
  const data = new Uint8ClampedArray(너비 * 높이 * 4);
  for (let y = 0; y < 높이; y++) {
    const 시작 = (첫줄 + y) * 확인너비 * 4;
    data.set(raw.subarray(시작, 시작 + 너비 * 4), y * 너비 * 4);
  }
  return { data, width: 너비, height: 높이 };
};
// 운영 화면의 phraseZoom과 같이 192x224 조각을 준다. 화면 밖은 검다.
const 문구조각 = (전체) => (중심X, 중심Y) => {
  const width = 192;
  const height = 224;
  const data = new Uint8ClampedArray(width * height * 4);
  const 왼쪽 = Math.round(중심X * 전체.width - width / 2);
  const 위 = Math.round(중심Y * 전체.height - height / 2);
  const x0 = Math.max(0, -왼쪽);
  const x1 = Math.min(width, 전체.width - 왼쪽);
  for (let y = Math.max(0, -위); y < Math.min(height, 전체.height - 위); y++) {
    const 시작 = ((위 + y) * 전체.width + 왼쪽 + x0) * 4;
    data.set(전체.data.subarray(시작, 시작 + (x1 - x0) * 4), (y * width + x0) * 4);
  }
  return { data, width, height };
};
let 현재영상시각 = 0;

const 축소 = (화면) => {
  const data = new Uint8ClampedArray(빠른너비 * 빠른높이 * 4);
  for (let y = 0; y < 빠른높이; y++) {
    const sourceY = Math.min(분석높이 - 1, Math.floor(y * 분석높이 / 빠른높이));
    for (let x = 0; x < 빠른너비; x++) {
      const sourceX = Math.min(분석너비 - 1, Math.floor(x * 분석너비 / 빠른너비));
      const source = (sourceY * 분석너비 + sourceX) * 4;
      const target = (y * 빠른너비 + x) * 4;
      data[target] = 화면.data[source];
      data[target + 1] = 화면.data[source + 1];
      data[target + 2] = 화면.data[source + 2];
      data[target + 3] = 255;
    }
  }
  return { data, width: 빠른너비, height: 빠른높이 };
};

const 프레임처리 = (상태, raw) => {
  const 화면 = 행추출(raw, 0, 분석너비, 분석높이);
  화면.textImage = 행추출(raw, 분석높이, 문구너비, 문구높이);
  화면.phraseZoom = 문구조각(행추출(raw, 분석높이 + 문구높이, 확인너비, 확인높이));
  현재영상시각 = 상태.frame / 초당프레임;

  let 빠른후보 = null;
  let 정밀실행 = 상태.frame % 2 === 0;
  if (!정밀실행) {
    const preview = 축소(화면);
    빠른후보 = 상태.analyzer.findFloatingActivationFastEvidence(preview);
    const template = 상태.analyzer.findPopupTemplateMatch(preview);
    정밀실행 = Boolean(빠른후보?.found || template?.found);
  }

  let 증거 = null;
  if (정밀실행) {
    증거 = 상태.analyzer.findPopupUniqueStructureEvidence(화면);
    상태.analyzer.processPopupStructureFrame(화면);
  }

  const 발동안내 = 증거?.found && 증거.type === '발동 안내형 거짓말 탐지기';
  if (발동안내) {
    상태.후보수++;
    if (상태.첫후보시각 === null) 상태.첫후보시각 = 현재영상시각;
    상태.후보종류[증거.kind] = (상태.후보종류[증거.kind] || 0) + 1;
    if (상태.후보표본.length < 8) {
      상태.후보표본.push({
        time: Number(현재영상시각.toFixed(2)),
        kind: 증거.kind,
        confidence: Number((증거.confidence || 0).toFixed(3)),
        x: 증거.x,
        y: 증거.y,
        width: 증거.width,
        height: 증거.height,
        topSpan: 증거.topSpan,
        meanLowerSpan: 증거.meanLowerSpan,
        lowerBandUniformity: 증거.lowerBandUniformity,
        topToLowerCountRatio: 증거.topToLowerCountRatio,
        horizontalRatio: 증거.horizontalWarmRatio || 증거.horizontalSalientRatio
      });
    }
  }
  if (빠른후보?.found) 상태.빠른후보수++;
  상태.frame++;
};

const 자료검사 = (입력) => new Promise((resolve, reject) => {
  const analyzer = new ImageAnalyzer();
  현재알림 = [];
  const 상태 = {
    analyzer,
    frame: 0,
    후보수: 0,
    빠른후보수: 0,
    첫후보시각: null,
    후보종류: {},
    후보표본: []
  };
  const 원래시각 = Date.now;
  const 기준시각 = 100000;
  Date.now = () => 기준시각 + Math.round(현재영상시각 * 1000);

  const ffmpeg = process.env.MAPLE_FFMPEG || 'ffmpeg';
  const 사진 = /\.(?:png|jpe?g|webp|bmp)$/i.test(입력);
  const 입력인수 = 사진 ? ['-loop', '1', '-t', '0.45', '-i', 입력] : ['-i', 입력];
  const child = spawn(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', ...입력인수,
    '-filter_complex', `fps=${초당프레임},split=3[a][b][e];`
      + `[a]scale=${분석너비}:${분석높이}:flags=area,format=rgba,pad=${확인너비}:${분석높이}[c];`
      + `[b]scale=${문구너비}:${문구높이}:flags=area,format=rgba,pad=${확인너비}:${문구높이}[d];`
      + `[e]scale=${확인너비}:${확인높이}:flags=area,format=rgba[f];[c][d][f]vstack=3`,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'
  ], { windowsHide: true });
  let 남은바이트 = Buffer.alloc(0);
  let 오류 = '';

  child.stderr.on('data', (chunk) => { 오류 += chunk.toString('utf8'); });
  child.stdout.on('data', (chunk) => {
    남은바이트 = Buffer.concat([남은바이트, chunk]);
    while (남은바이트.length >= 프레임크기) {
      프레임처리(상태, 남은바이트.subarray(0, 프레임크기));
      남은바이트 = 남은바이트.subarray(프레임크기);
    }
  });
  child.on('error', (error) => {
    Date.now = 원래시각;
    reject(error);
  });
  child.on('close', (code) => {
    Date.now = 원래시각;
    if (code !== 0) {
      reject(new Error(`ffmpeg 종료 코드 ${code}: ${오류.trim()}`));
      return;
    }
    resolve({
      file: path.basename(입력),
      path: 입력,
      duration: Number((상태.frame / 초당프레임).toFixed(2)),
      frames: 상태.frame,
      activationCandidateFrames: 상태.후보수,
      fastCandidateFrames: 상태.빠른후보수,
      firstActivationCandidateAt: 상태.첫후보시각 === null
        ? null : Number(상태.첫후보시각.toFixed(2)),
      candidateKinds: 상태.후보종류,
      alerts: 현재알림.map((알림) => ({
        ...알림,
        time: Number(알림.time.toFixed(2))
      })),
      samples: 상태.후보표본
    });
  });
});

(async () => {
  const 결과 = [];
  for (const 입력 of 입력목록) {
    const 항목 = await 자료검사(입력);
    결과.push(항목);
    console.error(`검사 완료: ${항목.file} (${항목.duration}초, 알림 ${항목.alerts.length}회)`);
  }
  console.log(JSON.stringify(결과, null, 2));
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
