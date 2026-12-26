// 거탐 사진 아래쪽의 작은 전체 화면과 감지 자리 표시. 그리기 호출만 기록하며 외부로 보내지 않는다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../js/telegramNotifier.js'), 'utf8');

async function render(category, evidence, {width = 1920, height = 1080, surface = 'window'} = {}) {
  const canvases = [];
  const document = {createElement() {
    const calls = {images:[], strokes:[], fills:[], texts:[]};
    const ctx = {
      drawImage(...a) { calls.images.push(a); },
      strokeRect(...rect) { calls.strokes.push({color:this.strokeStyle, weight:this.lineWidth, rect}); },
      fillRect(...rect) { calls.fills.push({color:this.fillStyle, rect}); },
      fillText(...a) { calls.texts.push(a); },
    };
    const canvas = {calls, getContext:() => ctx, toBlob:done => done({})};
    canvases.push(canvas);
    return canvas;
  }};
  const track = {getSettings:() => ({displaySurface:surface})};
  const video = {videoWidth:width, videoHeight:height, srcObject:surface && {getVideoTracks:() => [track]}};
  const window = {};
  vm.runInNewContext(code, {window, document, Intl});
  await window.telegramNotifier.capturePhoto(category, new Date(0), {video, ...evidence});
  const photo = canvases.find(c => c.width === 1080 && c.height === 1080 && c.calls.fills.length);
  return {photo, video, calls:photo.calls, canvases};
}
const at = (x, y, w, h, W = 240) => ({analysisBox:{x, y, width:w, height:h}, analysisSize:{width:W, height:135}});

test('전체 화면과 확대 사진이 같은 한 장에서 나오고 감지 자리 바깥을 감싼다', async () => {
  for (const [width, height, W, box] of [
    [1920, 1080, 240, [98, 65, 32, 42]], [1920, 1080, 240, [0, 0, 20, 20]], [1920, 1080, 240, [208, 95, 32, 40]],
    [2560, 1080, 320, [280, 90, 40, 45]], [1024, 768, 180, [150, 5, 30, 30]],
  ]) {
    const {calls, video, canvases} = await render('popup', at(...box, W), {width, height});
    assert.equal(calls.images.length, 2);
    const [zoom, full] = calls.images;
    // 많이 줄일 때는 같은 한 장을 절반으로 줄인 판을 거친다.
    const middle = full[0] === zoom[0] ? null : full[0];
    if (middle) assert.deepEqual(middle.calls.images, [[zoom[0], 0, 0, width / 2, height / 2]]);
    assert.equal(Boolean(middle), Math.min(640 / width, 360 / height) < 0.5);
    assert.notEqual(zoom[0], video);
    assert.equal(canvases.filter(c => c.calls.images.some(a => a[0] === video)).length, 1, '영상은 한 번만 읽는다');
    assert.deepEqual(full.slice(1, 5), [0, 0, full[0].width, full[0].height]);
    const [l, t, w, h] = full.slice(5);
    assert.ok(Math.abs(w / h - width / height) < 1e-9 && (w > 639 || h > 359), '비율 유지, 충분한 크기');
    const [zx, zy, zw, zh] = zoom.slice(5);
    assert.ok(zx >= 170 && zy >= 14 && zx + zw <= 910.001 && zy + zh <= 680.001 && zy + zh < t);
    const mark = calls.strokes.at(-1);
    const [x, y, mw, mh] = mark.rect, half = mark.weight / 2;
    const k = w / width, sx = width / W, sy = height / 135;
    assert.ok(x + half <= l + box[0] * sx * k && y + half <= t + box[1] * sy * k);
    assert.ok(x + mw - half >= l + (box[0] + box[2]) * sx * k && y + mh - half >= t + (box[1] + box[3]) * sy * k);
    for (const {rect:[a, b, c, d], weight} of calls.strokes) {
      assert.ok(a - weight / 2 >= 0 && b - weight / 2 >= 0 && a + c + weight / 2 <= 1080 && b + d + weight / 2 <= 1080);
    }
  }
});

test('새 배치는 구분선으로 알아볼 수 있다', async () => {
  const {calls} = await render('popup', at(98, 65, 32, 42));
  assert.ok(calls.fills.some(f => f.color === '#3aa0ff' && f.rect.join() === '0,687,1080,8'));
});

test('룬 등 다른 알림과 창이 아닌 공유는 예전 배치 그대로다', async () => {
  const roi = {roi:{x:0, y:0, w:20, h:20}};
  for (const [category, evidence, options] of [
    ['rune', roi], ['exp', roi], ['popup', at(98, 65, 32, 42), {surface:'monitor'}],
    ['popup', at(98, 65, 32, 42), {surface:'browser'}], ['popup', at(98, 65, 32, 42), {surface:null}],
  ]) {
    const {calls, video} = await render(category, evidence, options);
    assert.equal(calls.images.length, 1);
    assert.equal(calls.images[0][0], video);
    assert.equal(calls.strokes.length, 1);
    assert.deepEqual(calls.fills.map(f => f.rect.join()), ['0,0,1080,1080']);
    const [x, y, w, h] = calls.images[0].slice(5);
    assert.ok(Math.abs(x + w / 2 - 540) < 1e-6 && Math.abs(y + h / 2 - 560) < 1e-6);
    assert.ok(Math.abs(w - 1000) < 1e-6 || Math.abs(h - 900) < 1e-6);
  }
});
