const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = name => fs.readFileSync(path.join(__dirname, '..', 'js', name), 'utf8');

async function render(category, width, height, runeBoxes) {
  const strokes = [], canvases = [];
  const imageData = {width, height, data:new Uint8ClampedArray(width*height*4).fill(123)};
  const original = imageData.data.slice();
  const document = {createElement(){
    const ctx = {
      putImageData(data){assert.equal(data,imageData)},
      fillRect(){},fillText(){},drawImage(){},
      strokeRect(...coords){strokes.push({color:this.strokeStyle,weight:this.lineWidth,coords})}
    };
    const canvas = {getContext:()=>ctx,toBlob:callback=>callback({})};
    canvases.push(canvas);
    return canvas;
  }};
  const window = {};
  vm.runInNewContext(script('telegramNotifier.js'),{window,document});
  await window.telegramNotifier.capturePhoto(category,new Date(),{imageData,runeBoxes});
  assert.deepEqual(imageData.data,original);
  assert.deepEqual(canvases.map(c=>[c.width,c.height]),[[width,height],[1080,1080]]);
  return strokes.filter(s=>s.color==='#ff2020');
}

test('룬 테두리는 정사각형 사진 안에서 실제 미니맵 후보의 바깥만 감싼다',async()=>{
  for(const [width,height,box] of [
    [186,94,{x:113,y:45,width:9,height:9}],
    [200,100,{x:-3,y:-2,width:10,height:10}],
    [200,100,{x:192,y:92,width:11,height:11}],
    [100,200,{x:0,y:191,width:9,height:9}],
    [100,200,{x:90,y:0,width:10,height:10}],
  ]){
    const strokes=await render('rune',width,height,[box]);
    assert.equal(strokes.length,1);
    const {weight,coords:[x,y,w,h]}=strokes[0];
    assert.equal(weight,9);
    assert.ok(x>=7 && y>=7 && x+w<=1073 && y+h<=1073);
    const s=Math.min(1000/width,900/height), ox=540-width*s/2, oy=560-height*s/2;
    const l=ox+s*Math.max(0,box.x), r=ox+s*Math.min(width,box.x+box.width);
    const t=oy+s*Math.max(0,box.y), b=oy+s*Math.min(height,box.y+box.height);
    assert.ok(x+7<l && y+7<t && x+w-7>r && y+h-7>b);
    assert.ok(Math.abs(x+w/2-(l+r)/2)<1e-6 && Math.abs(y+h/2-(t+b)/2)<1e-6);
  }
});
test('거탐·위치 없는 알림과 영역 밖 후보는 표시하지 않는다',async()=>{
  const hit={x:1,y:1,width:9,height:9};
  assert.equal((await render('popup',100,100,[hit])).length,0);
  assert.equal((await render('rune',100,100,[null,{}, {...hit,x:110},{...hit,y:NaN}])).length,0);
  assert.equal((await render('rune',100,100)).length,0);
});
test('정밀 모드는 원본 화면 좌표 대신 잘라낸 미니맵의 감지 좌표를 사진에 전달한다',async()=>{
  const main=script('monitors/main.js');
  const source=main.slice(main.indexOf('async function analyze('),main.indexOf('async function tick('));
  const capture={imageData:{width:170,height:120},roi:{x:57,y:80,width:170,height:120}};
  const roiBox={x:12,y:14,width:8,height:9};
  let evidence;
  const scope={config:{items:{rune:{enabled:true,mode:'precision'}}},window:{screenCaptureManager:{isStreaming:true}},
    cropVideo:()=>capture,pool:{call:async()=>({result:{objects:[{roiBox,box:{x:69,y:94}}]}})},
    generation:1,lastRune:0,setRuneSource(){},stable:()=>true,emit:(k,t,i,e)=>{evidence=e}};
  vm.runInNewContext(source,scope);
  await scope.analyze('rune',{},1);
  assert.equal(evidence.imageData,capture.imageData);
  assert.equal(evidence.runeBoxes[0],roiBox);
});
