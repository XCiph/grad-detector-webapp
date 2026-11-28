// 验证 app.js 里人体检测的 letterbox 预处理 + 坐标反变换，能不能复现 Python 的检测框坐标。
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';

const SIZE = 320;
const CONF_THRESH = 0.4;

async function letterboxToCHW(path, size) {
  const meta = await sharp(path).metadata();
  const w = meta.width, h = meta.height;
  const scale = Math.min(size / w, size / h);
  const newW = Math.round(w * scale);
  const newH = Math.round(h * scale);
  const padX = Math.floor((size - newW) / 2);
  const padY = Math.floor((size - newH) / 2);

  const resized = await sharp(path).resize(newW, newH, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  // 画到 size x size 的灰色(114)画布上
  const canvasBuf = Buffer.alloc(size * size * 3, 114);
  for (let y = 0; y < newH; y++) {
    const srcOff = y * newW * 3;
    const dstOff = ((y + padY) * size + padX) * 3;
    resized.copy(canvasBuf, dstOff, srcOff, srcOff + newW * 3);
  }

  const plane = size * size;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    out[i] = canvasBuf[i * 3] / 255;
    out[plane + i] = canvasBuf[i * 3 + 1] / 255;
    out[2 * plane + i] = canvasBuf[i * 3 + 2] / 255;
  }
  return { tensorData: out, scale, padX, padY, w, h };
}

const session = await ort.InferenceSession.create('./models/person.onnx');
const path = '../raw/selfcollected/images/1f85b42d0244e81ccf23cf3b90842618.jpg';
const { tensorData, scale, padX, padY } = await letterboxToCHW(path, SIZE);
const tensor = new ort.Tensor('float32', tensorData, [1, 3, SIZE, SIZE]);
const out = await session.run({ images: tensor });
const outName = Object.keys(out)[0];
const data = out[outName].data;

const boxes = [];
const n = data.length / 6;
for (let i = 0; i < n; i++) {
  const o = i * 6;
  const x1 = data[o], y1 = data[o + 1], x2 = data[o + 2], y2 = data[o + 3], conf = data[o + 4], cls = data[o + 5];
  if (cls !== 0 || conf < CONF_THRESH) continue;
  boxes.push({
    x1: (x1 - padX) / scale, y1: (y1 - padY) / scale,
    x2: (x2 - padX) / scale, y2: (y2 - padY) / scale, conf,
  });
}
boxes.sort((a, b) => b.conf - a.conf);
console.log('JS/ONNX 检测到的框（原图坐标）：');
for (const b of boxes) {
  console.log(`  [${b.x1.toFixed(1)}, ${b.y1.toFixed(1)}, ${b.x2.toFixed(1)}, ${b.y2.toFixed(1)}]  conf=${b.conf.toFixed(3)}`);
}
console.log('\nPython 的框（已知 ground truth）：');
console.log('  [223.9, 262.9, 449.6, 677.4]  conf=0.885');
console.log('  [53.1, 300.6, 246.4, 677.3]  conf=0.831');
console.log('  [145.8, 108.6, 322.4, 398.0]  conf=0.656');
console.log('  [0.9, 203.3, 163.9, 674.5]  conf=0.431');
console.log('  [299.4, 186.9, 452.0, 603.5]  conf=0.428');
