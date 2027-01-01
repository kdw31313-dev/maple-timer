const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const main = require('node:fs').readFileSync(__dirname+'/../js/monitors/main.js','utf8');

test('거탐은 프레임 없이도 1초마다 울리고 확인·감시 중지·공유 중지로 멈춘다', t => {
  t.mock.timers.enable({apis:['setInterval']});
  const button = {hidden:true, addEventListener(event, cb) { this[event] = cb; }};
  const popup = {enabled:true, telegram:true};
  const captureManager = {isStreaming:true};
  let sounds = 0, sent = 0, playing = false;
  const context = vm.createContext({
    window:{document:{getElementById:()=>button}, audioNotifier:{presentAlert(){}},
      telegramNotifier:{sendDetectionPhoto(){sent++;}}},
    setInterval, clearInterval, config:{items:{popup}}, captureManager,
    play(){ sounds++; playing=true; return ()=>{playing=false;}; }
  });
  vm.runInContext(main.slice(main.indexOf('function notify('),main.indexOf('function emit(')),context);
  const start = () => context.notify('popup','감지',popup,{});
  start();
  assert.equal(button.hidden,false);
  t.mock.timers.tick(999);
  assert.equal(sounds,1);
  t.mock.timers.tick(5001);
  assert.equal(sounds,7);
  assert.equal(sent,1);
  button.click();
  assert.equal(playing,false);
  assert.equal(button.hidden,true);
  t.mock.timers.tick(10000);
  assert.equal(sounds,7);
  start();
  t.mock.timers.tick(1000);
  assert.equal(sounds,9);
  assert.equal(sent,2);
  popup.enabled=false;
  t.mock.timers.tick(2000);
  assert.equal(button.hidden,true);
  popup.enabled=true;
  start();
  captureManager.isStreaming=false;
  t.mock.timers.tick(2000);
  assert.equal(sounds,10);
  assert.equal(playing,false);
});
