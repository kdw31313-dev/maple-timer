// 저장된 후보의 시간·형태를 그대로 판정기에 재생한다. 감지 이후 녹화와 별개다.
const fs = require('node:fs');
const path = require('node:path');
global.window = global;
global.addEventListener = () => {};
global.document = { getElementById: () => ({checked:true}), createElement: () => ({getContext:()=>({})}) };
for (const file of ['거탐인식기기준','imageAnalyzer','검출정확도개선','거탐검출정확도']) {
  require('../js/' + file + '.js');
}
function replay(trail, size = {width:240,height:135}) {
  const analyzer = new imageAnalyzer.constructor();
  const original = Date.now;
  const alerts = [];
  global.audioNotifier = { notify(message, category, options) {
    if (!options?.repeat) alerts.push(message);
  }};
  analyzer.findPopupTemplateMatch = () => ({});
  try {
    for (const frame of trail) {
      Date.now = () => 100000 + frame.offsetFromAlertMs;
      analyzer.verifyPopupTemplateMatch = () => ({
        ...frame, ...frame.box, evidenceBox:frame.box, type:'거짓말 탐지기 팝업',
        found:frame.verified
      });
      analyzer.processPopupStructureFrame({...size, data:new Uint8ClampedArray(size.width*size.height*4)});
    }
  } finally { Date.now = original; }
  return alerts;
}
if (require.main === module) {
  for (const file of process.argv.slice(2)) {
    const events = JSON.parse(fs.readFileSync(path.resolve(file),'utf8')).alerts;
    console.log(events.map(item=>replay(item.triggerTrail, item.analysisSize).length).join(','));
  }
}
module.exports = replay;
