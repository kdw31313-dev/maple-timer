const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { execFileSync } = require('node:child_process');

const replay = path.resolve(__dirname, '../테스트/거탐영상전체회귀.js');
const corpus = process.env.MAPLE_POPUP_CORPUS || path.resolve(__dirname, '../local-cache/popup-regression');
const recordings = [
  '메이플-거탐-2026-12-09T05-00-12-401Z-21b2632f.webm',
  '메이플-거탐-2026-12-09T06-10-12-707Z-56ac0def.webm',
];

for (const filename of recordings) {
  test(`도형 선택형 실영상 · ${filename}`, t => {
    const video = path.join(corpus, filename);
    assert.ok(existsSync(video), `원본 영상이 필요합니다. MAPLE_POPUP_CORPUS 또는 기본 폴더를 확인하세요: ${video}`);
    const output = execFileSync(process.execPath, [replay, video], { encoding: 'utf8' });
    const [result] = JSON.parse(output);
    assert.ok(result.duration >= 19, '미니게임이 이어지는 영상 후반까지 재생해야 합니다.');
    // 녹화 첫 화면에 이미 안내창이 있다. 150ms 샘플링의 위상 차이는 허용한다.
    const [first, repeat] = result.alerts;
    assert.equal(result.alerts.length, 2, '영상 전체에서 최초 알림과 재알림이 한 번씩 발생해야 합니다.');
    for (const alert of result.alerts) {
      assert.equal(alert.category, 'popup');
      assert.match(alert.message, /도형 선택형 거짓말 탐지기/);
    }
    assert.ok(first.time <= 1, `최초 감지가 늦습니다: ${first.time}초`);
    const interval = repeat.time - first.time;
    assert.ok(Math.abs(interval - 3) <= 0.3, `재알림 간격이 예상 범위를 벗어났습니다: ${interval}초`);
    t.diagnostic(`최초 ${first.time}초, 재알림 ${repeat.time}초`);
  });
}
