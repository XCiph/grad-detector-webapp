// 验证 app.js 里的预处理逻辑（直接拉伸 resize 到 256x256，像素/255）配合导出的 ONNX 模型，
// 能不能复现 Python/ultralytics 跑出来的预测结果。用已知 ground truth 的 8 张图做比对。
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';

async function toCHWFloat(path, size) {
  // ultralytics classify 的真实预处理是 T.Resize(size)（最短边=size，保持长宽比）+ T.CenterCrop(size)，
  // 不是直接拉伸——这是实测对比 Python 结果才发现的，之前以为是直接 resize 是错的。
  const meta = await sharp(path).metadata();
  const scale = size / Math.min(meta.width, meta.height);
  const newW = Math.round(meta.width * scale);
  const newH = Math.round(meta.height * scale);
  const left = Math.floor((newW - size) / 2);
  const top = Math.floor((newH - size) / 2);
  const { data } = await sharp(path)
    .resize(newW, newH, { fit: 'fill' })
    .extract({ left, top, width: size, height: size })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // data 是 HWC, RGB, uint8
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    out[i] = data[i * 3] / 255;
    out[plane + i] = data[i * 3 + 1] / 255;
    out[2 * plane + i] = data[i * 3 + 2] / 255;
  }
  return out;
}

async function predict(session, path, size, classNames) {
  const input = await toCHWFloat(path, size);
  const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
  const out = await session.run({ images: tensor });
  const outName = Object.keys(out)[0];
  const logits = out[outName].data;
  const idx = logits[0] > logits[1] ? 0 : 1;
  return classNames[idx];
}

const hatSession = await ort.InferenceSession.create('./models/has_hat.onnx');
const gownSession = await ort.InferenceSession.create('./models/has_gown.onnx');

const cases = [
  ['hat', '../new_crops_cls_hat/val/has_hat/0881df05ffe8f9599542226b28da687d.jpg_1.jpg', 'no_hat'],
  ['hat', '../new_crops_cls_hat/val/has_hat/0881df05ffe8f9599542226b28da687d.jpg_3.jpg', 'no_hat'],
  ['hat', '../new_crops_cls_hat/val/no_hat/0170568c353b7f81a6775ab6e7ffd333.jpg_0.jpg', 'no_hat'],
  ['hat', '../new_crops_cls_hat/val/no_hat/0170568c353b7f81a6775ab6e7ffd333.jpg_1.jpg', 'no_hat'],
  ['gown', '../new_crops_cls_gown/val/has_gown/0881df05ffe8f9599542226b28da687d.jpg_1.jpg', 'has_gown'],
  ['gown', '../new_crops_cls_gown/val/has_gown/0881df05ffe8f9599542226b28da687d.jpg_3.jpg', 'has_gown'],
  ['gown', '../new_crops_cls_gown/val/no_gown/0170568c353b7f81a6775ab6e7ffd333.jpg_0.jpg', 'no_gown'],
  ['gown', '../new_crops_cls_gown/val/no_gown/0170568c353b7f81a6775ab6e7ffd333.jpg_1.jpg', 'no_gown'],
];

let allOk = true;
for (const [task, path, pyPred] of cases) {
  const session = task === 'hat' ? hatSession : gownSession;
  const names = task === 'hat' ? ['has_hat', 'no_hat'] : ['has_gown', 'no_gown'];
  const jsPred = await predict(session, path, 256, names);
  const ok = jsPred === pyPred;
  if (!ok) allOk = false;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${task} pred=${jsPred} (python=${pyPred})  ${path}`);
}
console.log(allOk ? '\n全部一致 ✓' : '\n有不一致，需要排查预处理差异 ✗');
