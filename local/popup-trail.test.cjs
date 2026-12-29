const test = require('node:test');
const assert = require('node:assert/strict');
const replay = require('./popup-trail.cjs');

function candidate(x, gap, t, n = 8) {
  return { verified:true, offsetFromAlertMs:t, detectedType:'발동 안내형 거짓말 탐지기',
    structuralEvidence:'floating-activation-text', box:{x, y:30, width:38, height:36},
    structure:{meanLineGap:gap, meanLowerSpan:26, bandCounts:[n,30,34,36,30]} };
}
test('전투 윤곽의 좁은 행간은 움직이는 세 장에서도 제외한다', () => {
  assert.equal(replay([candidate(40,1,-900),candidate(43,2,-600),candidate(46,2.75,0)]).length,0);
});
test('정지 물체가 반복된 뒤 다른 윤곽 하나가 겹쳐도 세 번으로 세지 않는다', () => {
  assert.equal(replay([candidate(40,4,-1200),candidate(40,4,-900),candidate(50,4,0)]).length,0);
});
test('가림이 끝나고 분리된 글자가 보인 이동 안내는 세 번째에 확정한다', () => {
  assert.equal(replay([candidate(40,1,-900),candidate(43,2,-600),candidate(46,4,0)]).length,1);
});

function phrase(check, t, x = 40) {
  return { verified:true, offsetFromAlertMs:t, detectedType:'발동 안내형 거짓말 탐지기',
    structuralEvidence:'activation-banner', confidence:0.9, box:{x, y:85, width:32, height:42},
    structure:{structuralStrength:check} };
}
test('제자리에 멈춘 채 문턱만 겨우 넘은 안내로는 알리지 않는다', () => {
  assert.equal(replay([phrase(0.6,-900),phrase(0.62,0)]).length,0);
  assert.equal(replay([phrase(0.6,-1500),phrase(0.55,-800),phrase(0.62,-300),phrase(0.6,0)]).length,0);
});
test('둘 중 한 번이라도 뚜렷하게 읽힌 안내는 두 번째에 바로 알린다', () => {
  assert.equal(replay([phrase(0.55,-900),phrase(0.78,0)]).length,1);
  assert.equal(replay([phrase(0.78,-900),phrase(0.55,0)]).length,1);
});
test('흐려도 자리가 움직인 안내는 두 번째에 바로 알린다', () => {
  assert.equal(replay([phrase(0.6,-900,40),phrase(0.62,0,44)]).length,1);
});
test('흐리게 두 번 읽힌 뒤 뚜렷해지면 그때 알린다', () => {
  assert.equal(replay([phrase(0.6,-1500),phrase(0.6,-700),phrase(0.85,0)]).length,1);
});
test('확인 점수가 없는 옛 색 규칙 후보는 예전처럼 두 번에 알린다', () => {
  const old = t => ({ ...phrase(0.65,t), structure:{structuralStrength:0.65,darkRatio:0.7} });
  assert.equal(replay([old(-900),old(0)]).length,1);
});
test('잇달아 읽힌 흐린 안내는 멈췄는지 알 수 없으므로 늦추지 않는다', () => {
  assert.equal(replay([phrase(0.6,-300),phrase(0.62,0)]).length,1);
});
