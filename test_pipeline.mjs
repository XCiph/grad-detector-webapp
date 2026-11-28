// 端到端集成测试：人体检测 → 挑最大框 → 裁剪+居中裁切 → 两个二分类器 → grad/non_grad。
// 逻辑和 app.js 里的 processOneFrame 完全一致，用几张完整原图跑一遍，人工核对结果是否合理。
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';

const DETECT_SIZE = 320;
const CLS_SIZE = 256;
const CONF_THRESH = 0.4;
const MIN_BOX_HEIGHT_FRAC = 0.40;
const CROP_PAD = 0.10;

async function loadRGB(path) {
  const meta = await sharp(path).metadata();
  const { data } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: meta.width, height: meta.height };
}

function sliceRegion(img, x1, y1, x2, y2) {
  x1 = Math.max(0, Math.round(x1)); y1 = Math.max(0, Math.round(y1));
  x2 = Math.min(img.width, Math.round(x2)); y2 = Math.min(img.height, Math.round(y2));
  const w = Math.max(1, x2 - x1), h = Math.max(1, y2 - y1);
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const srcOff = ((y1 + y) * img.width + x1) * 3;
    const dstOff = y * w * 3;
    img.data.copy(out, dstOff, srcOff, srcOff + w * 3);
  }
  return { data: out, width: w, height: h };
}

function resizeRGB(img, newW, newH) {
  // 最近邻就够了，这里只是验证逻辑，不追求画质
  const out = Buffer.alloc(newW * newH * 3);
  for (let y = 0; y < newH; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / newH));
    for (let x = 0; x < newW; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x * img.width) / newW));
      const srcOff = (sy * img.width + sx) * 3;
      const dstOff = (y * newW + x) * 3;
      img.data.copy(out, dstOff, srcOff, srcOff + 3);
    }
  }
  return { data: out, width: newW, height: newH };
}

function toCHW(img) {
  const plane = img.width * img.height;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    out[i] = img.data[i * 3] / 255;
    out[plane + i] = img.data[i * 3 + 1] / 255;
    out[2 * plane + i] = img.data[i * 3 + 2] / 255;
  }
  return out;
}

async function runDetector(session, img) {
  const size = DETECT_SIZE;
  const scale = Math.min(size / img.width, size / img.height);
  const newW = Math.round(img.width * scale), newH = Math.round(img.height * scale);
  const padX = Math.floor((size - newW) / 2), padY = Math.floor((size - newH) / 2);
  const resized = resizeRGB(img, newW, newH);

  const canvasBuf = Buffer.alloc(size * size * 3, 114);
  for (let y = 0; y < newH; y++) {
    resized.data.copy(canvasBuf, ((y + padY) * size + padX) * 3, y * newW * 3, y * newW * 3 + newW * 3);
  }
  const chw = toCHW({ data: canvasBuf, width: size, height: size });
  const tensor = new ort.Tensor('float32', chw, [1, 3, size, size]);
  const out = await session.run({ images: tensor });
  const data = out[Object.keys(out)[0]].data;

  const boxes = [];
  for (let i = 0; i < data.length / 6; i++) {
    const o = i * 6;
    const [x1, y1, x2, y2, conf, cls] = [data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5]];
    if (cls !== 0 || conf < CONF_THRESH) continue;
    boxes.push({ x1: (x1 - padX) / scale, y1: (y1 - padY) / scale, x2: (x2 - padX) / scale, y2: (y2 - padY) / scale, conf });
  }
  return boxes;
}

function pickLargestQualifying(boxes, frameH) {
  let best = null;
  for (const b of boxes) {
    const h = b.y2 - b.y1;
    if (h / frameH < MIN_BOX_HEIGHT_FRAC) continue;
    if (!best || h > best.y2 - best.y1) best = b;
  }
  return best;
}

function cropForClassifier(img, box, size) {
  const bw = box.x2 - box.x1, bh = box.y2 - box.y1;
  const px = CROP_PAD * bw, py = CROP_PAD * bh;
  const region = sliceRegion(img, box.x1 - px, box.y1 - py, box.x2 + px, box.y2 + py);

  const scale = size / Math.min(region.width, region.height);
  const newW = Math.max(size, Math.round(region.width * scale));
  const newH = Math.max(size, Math.round(region.height * scale));
  const resized = resizeRGB(region, newW, newH);
  const left = Math.floor((newW - size) / 2), top = Math.floor((newH - size) / 2);
  return sliceRegion(resized, left, top, left + size, top + size);
}

async function runBinary(session, img) {
  const chw = toCHW(img);
  const tensor = new ort.Tensor('float32', chw, [1, 3, img.width, img.height]);
  const out = await session.run({ images: tensor });
  const logits = out[Object.keys(out)[0]].data;
  return logits[0] > logits[1];
}

async function processImage(personSession, hatSession, gownSession, path) {
  const img = await loadRGB(path);
  const boxes = await runDetector(personSession, img);
  const box = pickLargestQualifying(boxes, img.height);
  if (!box) return { result: '无近距离人员(没有>=40%画面高的人)', box: null };

  const crop = cropForClassifier(img, box, CLS_SIZE);
  const [hasHat, hasGown] = await Promise.all([runBinary(hatSession, crop), runBinary(gownSession, crop)]);
  const label = hasHat || hasGown ? 'grad' : 'non_grad';
  return { result: label, box, hasHat, hasGown };
}

const personSession = await ort.InferenceSession.create('./models/person.onnx');
const hatSession = await ort.InferenceSession.create('./models/has_hat.onnx');
const gownSession = await ort.InferenceSession.create('./models/has_gown.onnx');

// 用几张真实的、没裁过的原始照片（而不是预裁剪图）来测试完整链路
const fullPhotoTests = [
  '../raw/selfcollected/images/1f85b42d0244e81ccf23cf3b90842618.jpg',
  '../raw/selfcollected/images/09d4fdbc8ff25d83682c7a8a1438411e.jpg',
  '../raw/selfcollected/images/24dd08fa04774eefdd2a79b47ec189d6.jpg',
];

for (const path of fullPhotoTests) {
  const r = await processImage(personSession, hatSession, gownSession, path);
  console.log(`${path}\n  -> box=${r.box ? JSON.stringify(r.box) : 'none'}  hasHat=${r.hasHat}  hasGown=${r.hasGown}  result=${r.result}\n`);
}
