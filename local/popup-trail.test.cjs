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
