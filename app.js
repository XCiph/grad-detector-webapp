// 毕业帽检测器 —— 浏览器端推理（人体检测 + has_hat / has_gown 两个二分类器）。
// 所有计算都在手机浏览器里跑，ESP32 只提供 /capture（取一帧）和 /result?label=...（显示结果）两个接口。

// Settings 里"Capture speed"下拉框的两个选项对应的 captureIntervalMs——
// 现场如果 5fps 误判太多，不用叫我改代码，直接切成 Slow 就行。
const CAPTURE_SPEED_MS = { fast: 200, slow: 800 };

const CONFIG = {
  // 页面现在由 ESP32 自己托管（同源），默认就用当前页面的地址，不用再填一个跨源地址——
  // 跨源会撞上 HTTPS 页面访问 HTTP 接口的混合内容拦截（iOS Safari 尤其严格，加 CORS 头也没用，
  // 混合内容拦截在 CORS 检查之前就把请求挡掉了）。这个输入框留着只是方便你本地开发时测试。
  esp32Base: localStorage.getItem('esp32Base') || window.location.origin,
  // 目标 fps（实际能到多少取决于手机跑三个模型的速度，见下面 tick() 里的计时日志）。
  captureIntervalMs: CAPTURE_SPEED_MS[localStorage.getItem('captureSpeed')] ?? CAPTURE_SPEED_MS.fast,
  windowSize: 5,              // 滑动窗口帧数
  minQualifyingFrames: 3,     // 窗口里至少要有几帧"有合格的人"才给出 grad/non_grad，否则算"无近距离人员"
  minBoxHeightFrac: 0.40,     // 人体框高 / 画面高，至少要达到这个比例才算"近距离"
  personConfThresh: 0.40,     // 人体检测置信度阈值
  cropPad: 0.10,              // 裁剪时四周留白比例，和 07_crop_persons.py 的 PAD 保持一致
  detectSize: 320,            // 人体检测器输入边长
  clsSize: 256,               // 两个分类器的输入边长，和训练时 imgsz 保持一致
  displayHoldMs: 5000,        // 按键后结果显示多久
};

// 证书生成 API，部署在自己的域名上（见 cert-api/README.md），和 ESP32 完全是两码事。
// ESP32 页面是 http，这里是 https——这个方向（http 页面 fetch https 接口）不会被混合内容拦截，
// 拦截只发生在反过来的时候。
const CERT_API_BASE = 'https://filledfortress.top';

// 模型文件 + onnxruntime-web 运行时都从 GitHub 加载，ESP32 只需要托管 index.html/app.js 这两个
// 小文件（不用 SD 卡）。好处是快、换模型/运行时只用推新 commit+打新 tag。
// 要求：手机连的 WiFi 要能同时到外网和到 ESP32（比如学校 WiFi，ESP32 站点模式接进去）。
// 用 raw.githubusercontent.com，不用 jsDelivr——实测过 jsDelivr 的 GitHub CDN 有「整个仓库打包
// 不能超过 50MB」的限制，这个项目模型+运行时加起来快 70MB 会直接被拒绝（403），raw 没有这个限制。
// 每次发布新模型/运行时：提交 + 打一个新 tag，把下面这个版本号改过来，旧版本不受影响。
const ASSET_TAG = 'v1.3.2';
const ASSET_BASE_URL = `https://raw.githubusercontent.com/XCiph/grad-detector-webapp/${ASSET_TAG}`;
const MODEL_BASE_URL = `${ASSET_BASE_URL}/models`;
const VENDOR_BASE_URL = `${ASSET_BASE_URL}/vendor`;
const AUDIO_BASE_URL = `${ASSET_BASE_URL}/audio`;

// 把文本包成一个带正确 MIME 类型的 blob: URL，再当 <script src> / import() 用。
// 为什么要绕这一圈：raw.githubusercontent.com 给所有 .js/.mjs 文件返回的 Content-Type
// 都是 text/plain，还带 X-Content-Type-Options: nosniff——实测过，浏览器会因为这个直接
// 拒绝执行（Chrome 报 net::ERR_BLOCKED_BY_ORB，import() 同理会被当成"不是合法的模块脚本"
// 拒绝），不管文件内容本身对不对。plain fetch() 读字节不受这个限制（只有"当成脚本/模块
// 执行"才会被挡），所以用 fetch 把内容原样拿到手，自己用 Blob 声明一个正确的 MIME 类型，
// 这样 blob: URL 的类型是我们自己定的，不依赖远程服务器怎么标。
function textToBlobURL(text, mimeType) {
  return URL.createObjectURL(new Blob([text], { type: mimeType }));
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load script: ${src}`));
    document.head.appendChild(s);
  });
}

const state = {
  sessions: { person: null, hat: null, gown: null },
  windowBuf: [],              // 每项: {hasPerson:bool, label:'grad'|'non_grad'|null}
  running: false,
  loopTimer: null,
  lastFrame: null,            // 最近一次抓到的 ImageBitmap，供 debug 模式保存样本用
  lastBox: null,
  modelsReady: false,
  debugMode: localStorage.getItem('debugMode') === '1',
  lastSentLabel: null,        // 上一次发给 ESP32 的 label，变了才发，不用按键触发
  screen: 'start',            // 'start' | 'watching' | 'result'
  finalResult: null,          // 锁定结果后是 'grad' 或 'non_grad'，用来给 body 上背景色
  certToken: null,            // 这次结果的一次性 token，防止证书链接被重复打开导致计数器多算
  audioCtx: null,              // iOS Safari 必须在用户手势里创建/解锁，见 unlockAudio()
  sounds: { grad: null, non_grad: null }, // 解码好的 AudioBuffer
};

function log(msg) {
  const el = document.getElementById('log');
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.prepend(line);
  while (el.childNodes.length > 50) el.removeChild(el.lastChild);
  console.log(msg);
}

// ---------- 模型缓存（IndexedDB，不依赖 Service Worker / 安全上下文） ----------
//
// Service Worker 需要"安全上下文"（HTTPS 或 localhost）才能注册，ESP32 托管的页面是
// 普通 http://，Service Worker 根本注册不上——这是实测踩过的坑，不是猜的。IndexedDB
// 没有这个限制，http 下一样能用，所以模型文件的本地缓存改成手写 IndexedDB 读写。

const MODEL_CACHE_DB = 'grad-detector-cache';
const MODEL_CACHE_STORE = 'models';

function openCacheDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MODEL_CACHE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(MODEL_CACHE_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const db = await openCacheDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MODEL_CACHE_STORE, 'readonly');
    const req = tx.objectStore(MODEL_CACHE_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openCacheDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MODEL_CACHE_STORE, 'readwrite');
    tx.objectStore(MODEL_CACHE_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// 下载一个文件的字节内容，优先用 IndexedDB 里缓存的版本，没有的话下载并存起来。
// 缓存 key 带 ASSET_TAG：换了 tag 之后 URL 自然不同，旧缓存不会被误用，也不用手动清理。
async function loadAssetBytes(url) {
  const key = `${ASSET_TAG}:${url}`;
  try {
    const cached = await idbGet(key);
    if (cached) {
      log(`${url} cache hit (IndexedDB), skipping download`);
      return cached;
    }
  } catch (e) {
    console.warn('读取 IndexedDB 缓存失败，改为直接下载：', e);
  }

  log(`${url} not cached, downloading…`);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Download failed for ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  try {
    await idbSet(key, buf);
  } catch (e) {
    console.warn('写入 IndexedDB 缓存失败（可能是存储空间不足，不影响本次使用）：', e);
  }
  return buf;
}

// ---------- onnxruntime-web 运行时加载 ----------

async function loadOrtRuntime() {
  log('Loading onnxruntime-web runtime…');
  const [jsBuf, mjsBuf, wasmBuf] = await Promise.all([
    loadAssetBytes(`${VENDOR_BASE_URL}/ort.wasm.min.js`),
    loadAssetBytes(`${VENDOR_BASE_URL}/ort-wasm-simd-threaded.mjs`),
    loadAssetBytes(`${VENDOR_BASE_URL}/ort-wasm-simd-threaded.wasm`),
  ]);

  const decoder = new TextDecoder();
  // 顶层脚本：执行后全局多出 `ort` 对象。
  await loadScript(textToBlobURL(decoder.decode(jsBuf), 'text/javascript'));
  // .mjs companion 也要走 blob: URL——numThreads=1 时 onnxruntime-web 自己不会帮这个文件
  // 做 blob 转换（它只在多线程模式下才会这样做），直接把远程 URL 交给它 import() 一样会被挡。
  const mjsBlobUrl = textToBlobURL(decoder.decode(mjsBuf), 'text/javascript');
  ort.env.wasm.wasmPaths = { mjs: mjsBlobUrl };
  // .wasm 本体直接给字节（wasmBinary），完全跳过"按 URL 去 fetch 这个文件"这一步，
  // 二进制数据本来就不受刚才那个"当脚本执行"的限制，但干脆不用再找路径最省心。
  ort.env.wasm.wasmBinary = new Uint8Array(wasmBuf);
  ort.env.wasm.numThreads = 1; // 单线程，不依赖 SharedArrayBuffer / 跨源隔离响应头
}

// ---------- 模型加载 ----------

async function loadModels() {
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {}); // 尽量申请持久化存储，减少缓存被系统清掉的概率
  }

  await loadOrtRuntime();

  log('Loading models…');
  const opts = { executionProviders: ['wasm'] };
  const [personBuf, hatBuf, gownBuf] = await Promise.all([
    loadAssetBytes(`${MODEL_BASE_URL}/person.onnx`),
    loadAssetBytes(`${MODEL_BASE_URL}/has_hat.onnx`),
    loadAssetBytes(`${MODEL_BASE_URL}/has_gown.onnx`),
  ]);
  const [person, hat, gown] = await Promise.all([
    ort.InferenceSession.create(new Uint8Array(personBuf), opts),
    ort.InferenceSession.create(new Uint8Array(hatBuf), opts),
    ort.InferenceSession.create(new Uint8Array(gownBuf), opts),
  ]);
  state.sessions = { person, hat, gown };
  state.modelsReady = true;
  log('Models loaded');
}

// ---------- 音效加载 ----------
// 解码本身不需要用户手势，只有"真的发声"才需要——所以跟模型一起并行加载，
// AudioContext 在 DOMContentLoaded 里就建好了（见下面），这里直接拿来解码。
// 加载失败不影响检测功能，没声音就没声音，不耽误正常使用。
async function loadSounds() {
  if (!state.audioCtx) return;
  try {
    const [gradBuf, nonGradBuf] = await Promise.all([
      loadAssetBytes(`${AUDIO_BASE_URL}/grad.wav`),
      loadAssetBytes(`${AUDIO_BASE_URL}/non_grad.wav`),
    ]);
    [state.sounds.grad, state.sounds.non_grad] = await Promise.all([
      state.audioCtx.decodeAudioData(gradBuf.slice(0)),
      state.audioCtx.decodeAudioData(nonGradBuf.slice(0)),
    ]);
    log('Sounds loaded');
  } catch (e) {
    log(`Sound loading failed: ${e.message}`);
  }
}

// iOS Safari 不让网页未经用户交互就放声音——必须在真实的点击事件里同步调用
// resume()/播放一段静音，之后才能在别处（比如检测循环判定出结果时）正常异步发声。
// Start / Try Again 按钮本身就是真实点击，顺手在这里解锁。
function unlockAudio() {
  if (!state.audioCtx) return;
  state.audioCtx.resume().catch(() => {});
  const buf = state.audioCtx.createBuffer(1, 1, 22050);
  const src = state.audioCtx.createBufferSource();
  src.buffer = buf;
  src.connect(state.audioCtx.destination);
  src.start(0);
}

function playSound(type) {
  const buffer = state.sounds[type];
  if (!state.audioCtx || !buffer) return;
  const src = state.audioCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(state.audioCtx.destination);
  src.start(0);
}

// ---------- 图像预处理工具 ----------

// 把 bitmap 以保持长宽比的方式缩放+填充到 size×size（YOLO 检测标准做法），
// 返回画好的 canvas 以及用于把检测框坐标换算回原图的 scale/padX/padY。
function letterbox(bitmap, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, size, size);

  const scale = Math.min(size / bitmap.width, size / bitmap.height);
  const newW = Math.round(bitmap.width * scale);
  const newH = Math.round(bitmap.height * scale);
  const padX = Math.floor((size - newW) / 2);
  const padY = Math.floor((size - newH) / 2);
  ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, padX, padY, newW, newH);
  return { canvas, scale, padX, padY };
}

// canvas(size×size, RGBA) -> Float32Array，CHW 排列，像素值归一化到 [0,1]。
// 这是分类/检测模型唯一需要的预处理（训练时 DEFAULT_MEAN=0/STD=1，没有额外的均值方差归一化）。
function canvasToCHWFloat(canvas, size) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, size, size);
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    out[i] = data[i * 4] / 255;              // R
    out[plane + i] = data[i * 4 + 1] / 255;   // G
    out[2 * plane + i] = data[i * 4 + 2] / 255; // B
  }
  return out;
}

// 四周留白地裁出一个框（保持这块区域本身的长宽比，还不要动 size）。
function cropBoxRegion(bitmap, box) {
  const w = bitmap.width, h = bitmap.height;
  const bw = box.x2 - box.x1, bh = box.y2 - box.y1;
  const px = CONFIG.cropPad * bw, py = CONFIG.cropPad * bh;
  const cx1 = Math.max(0, box.x1 - px);
  const cy1 = Math.max(0, box.y1 - py);
  const cx2 = Math.min(w, box.x2 + px);
  const cy2 = Math.min(h, box.y2 + py);
  const cw = Math.max(1, Math.round(cx2 - cx1));
  const ch = Math.max(1, Math.round(cy2 - cy1));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  canvas.getContext('2d').drawImage(bitmap, cx1, cy1, cx2 - cx1, cy2 - cy1, 0, 0, cw, ch);
  return canvas;
}

// ultralytics classify 的真实预处理是"最短边 resize 到 size，再居中裁成 size×size"（torchvision
// T.Resize(size)+T.CenterCrop(size)），不是直接拉伸——这是对照 Python 预测结果实测出来的，
// 两者在非方形裁剪图上给出的结果会不一样，必须和训练/评估时保持一致。
function resizeShortestSideThenCenterCrop(srcCanvas, size) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const scale = size / Math.min(w, h);
  const newW = Math.max(size, Math.round(w * scale));
  const newH = Math.max(size, Math.round(h * scale));

  const tmp = document.createElement('canvas');
  tmp.width = newW;
  tmp.height = newH;
  tmp.getContext('2d').drawImage(srcCanvas, 0, 0, w, h, 0, 0, newW, newH);

  const left = Math.floor((newW - size) / 2);
  const top = Math.floor((newH - size) / 2);
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  out.getContext('2d', { willReadFrequently: true }).drawImage(tmp, left, top, size, size, 0, 0, size, size);
  return out;
}

function cropForClassifier(bitmap, box, size) {
  return resizeShortestSideThenCenterCrop(cropBoxRegion(bitmap, box), size);
}

// ---------- 人体检测 ----------

// person.onnx 是带 NMS 导出的检测模型，输出 [1,300,6]，每行 [x1,y1,x2,y2,conf,cls]（像素坐标，相对 320×320 letterbox 画布）。
async function runPersonDetector(bitmap) {
  const size = CONFIG.detectSize;
  const { canvas, scale, padX, padY } = letterbox(bitmap, size);
  const input = canvasToCHWFloat(canvas, size);
  const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
  const out = await state.sessions.person.run({ images: tensor });
  const outName = Object.keys(out)[0];
  const data = out[outName].data;

  const boxes = [];
  const n = data.length / 6;
  for (let i = 0; i < n; i++) {
    const o = i * 6;
    const x1 = data[o], y1 = data[o + 1], x2 = data[o + 2], y2 = data[o + 3];
    const conf = data[o + 4], cls = data[o + 5];
    if (cls !== 0 || conf < CONFIG.personConfThresh) continue;
    // 把 letterbox 画布坐标换算回原图坐标
    boxes.push({
      x1: (x1 - padX) / scale,
      y1: (y1 - padY) / scale,
      x2: (x2 - padX) / scale,
      y2: (y2 - padY) / scale,
      conf,
    });
  }
  return boxes;
}

function pickLargestQualifying(boxes, frameH) {
  let best = null;
  for (const b of boxes) {
    const h = b.y2 - b.y1;
    if (h / frameH < CONFIG.minBoxHeightFrac) continue;
    if (!best || h > (best.y2 - best.y1)) best = b;
  }
  return best;
}

// ---------- 二分类器 ----------

// 两个分类器的 class 0 都是正例（has_hat / has_gown），class 1 是负例，训练时确认过。
async function runBinaryClassifier(session, canvas) {
  const size = CONFIG.clsSize;
  const input = canvasToCHWFloat(canvas, size);
  const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
  const out = await session.run({ images: tensor });
  const outName = Object.keys(out)[0];
  const logits = out[outName].data;
  return logits[0] > logits[1]; // true = 正例
}

// ---------- 取帧 ----------

async function captureFrame() {
  const res = await fetch(CONFIG.esp32Base + '/capture', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/capture returned ${res.status}`);
  const blob = await res.blob();
  return await createImageBitmap(blob);
}

// ---------- 滑动窗口 / 稳定结果 ----------

function pushWindow(entry) {
  state.windowBuf.push(entry);
  if (state.windowBuf.length > CONFIG.windowSize) state.windowBuf.shift();
}

function computeStable() {
  const withPerson = state.windowBuf.filter((e) => e.hasPerson);
  if (withPerson.length < CONFIG.minQualifyingFrames) {
    return { state: 'nobody' };
  }
  const gradCount = withPerson.filter((e) => e.label === 'grad').length;
  return { state: gradCount > withPerson.length / 2 ? 'grad' : 'non_grad' };
}

// ---------- 主循环：单帧处理 ----------

async function processOneFrame() {
  let bitmap;
  try {
    bitmap = await captureFrame();
  } catch (e) {
    log(`Capture failed: ${e.message}`);
    pushWindow({ hasPerson: false, label: null });
    updateUI();
    return;
  }

  state.lastFrame = bitmap;

  let boxes;
  try {
    boxes = await runPersonDetector(bitmap);
  } catch (e) {
    log(`Person detection error: ${e.message}`);
    return;
  }

  const box = pickLargestQualifying(boxes, bitmap.height);
  state.lastBox = box;

  if (!box) {
    pushWindow({ hasPerson: false, label: null });
    updateUI();
    if (state.debugMode) drawPreview(bitmap, null, null);
    return;
  }

  const crop = cropForClassifier(bitmap, box, CONFIG.clsSize);
  let hasHat, hasGown;
  try {
    [hasHat, hasGown] = await Promise.all([
      runBinaryClassifier(state.sessions.hat, crop),
      runBinaryClassifier(state.sessions.gown, crop),
    ]);
  } catch (e) {
    log(`Classification error: ${e.message}`);
    return;
  }

  const label = (hasHat || hasGown) ? 'grad' : 'non_grad';
  pushWindow({ hasPerson: true, label });
  updateUI();
  if (state.debugMode) drawPreview(bitmap, box, label);
}

// ---------- UI ----------

function drawPreview(bitmap, box, label) {
  const canvas = document.getElementById('preview');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  if (box) {
    ctx.strokeStyle = label === 'grad' ? '#2ecc71' : '#e74c3c';
    ctx.lineWidth = Math.max(2, bitmap.width * 0.01);
    ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
    ctx.font = `${Math.round(bitmap.width * 0.04)}px sans-serif`;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillText(label, box.x1, Math.max(0, box.y1 - 6));
  }
}

// ---------- 三个画面：start(没点开始) → watching(正在找人/检测) → result(定格在结果上) ----------
const SCREEN = { START: 'start', WATCHING: 'watching', RESULT: 'result' };

const RESULT_CONTENT = {
  grad: { emoji: '🎓', title: 'You are a grad! 🎉', message: 'Hey there! Happy graduation day! 🎉' },
  non_grad: { emoji: '😊', title: 'You are not a grad', message: 'Welcome to UNSW! Hope you have a great time 😊' },
};

function showScreen(screen) {
  state.screen = screen;
  document.getElementById('screenStart').classList.toggle('hidden', screen !== SCREEN.START);
  document.getElementById('screenWatching').classList.toggle('hidden', screen !== SCREEN.WATCHING);
  document.getElementById('screenResult').classList.toggle('hidden', screen !== SCREEN.RESULT);
  document.body.className = screen === SCREEN.RESULT ? `state-${state.finalResult}` : '';
}

// 给 ESP32 发一个 label，/result?label=ready|watching|grad|non_grad|none|idle，对应它屏幕上的各个画面。
async function sendLabel(label) {
  try {
    await fetch(`${CONFIG.esp32Base}/result?label=${encodeURIComponent(label)}`);
    log(`Sent label to ESP32: ${label}`);
  } catch (e) {
    log(`Failed to send label ${label}: ${e.message}`);
  }
}

// 真的拿到 grad/non_grad 之后：停止轮询（"关掉摄像头"）、切到结果画面，停在那不动，
// 直到用户按 Try Again。中途的 none（没人靠近）不触发这个，继续等人过来。
function lockInResult(finalState) {
  stopLoop();
  state.finalResult = finalState;
  // 每次新的判定结果生成一个新 token；同一个结果不管点几次 Certificate 都用这个 token，
  // 证书接口那边认出是同一个 token 就不会重复 +1（见 cert-api 的 token 去重逻辑）。
  state.certToken = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const c = RESULT_CONTENT[finalState];
  document.getElementById('resultEmoji').textContent = c.emoji;
  document.getElementById('resultTitle').textContent = c.title;
  document.getElementById('resultMessage').textContent = c.message;
  document.getElementById('markRightBtn').disabled = false;
  document.getElementById('markWrongBtn').disabled = false;
  showScreen(SCREEN.RESULT);
  playSound(finalState);
}

// 每帧算出来的稳定结果，变了才发给 ESP32（不用按键，自动同步）；
// 一旦是确定的 grad/non_grad，顺便锁定网页这边的结果画面。
function autoSendResult(stateName) {
  const label = stateName === 'nobody' ? 'none' : stateName;
  if (label !== state.lastSentLabel) {
    state.lastSentLabel = label;
    sendLabel(label);
  }
  if (stateName === 'grad' || stateName === 'non_grad') {
    lockInResult(stateName);
  }
}

function updateUI() {
  const stable = computeStable();
  autoSendResult(stable.state);

  if (state.debugMode) {
    document.getElementById('windowInfo').textContent =
      `Window: [${state.windowBuf.map((e) => (e.hasPerson ? e.label : '·')).join(', ')}]`;
  }
}

// ---------- debug 模式：保存测试样本 ----------

// 把当前帧 + 检测框 + 稳定结果存成一张图，文件名带时间戳和结果，方便之后人工标注建测试集。
function saveSample(stableState) {
  if (!state.lastFrame) return;
  const canvas = document.createElement('canvas');
  canvas.width = state.lastFrame.width;
  canvas.height = state.lastFrame.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(state.lastFrame, 0, 0);
  if (state.lastBox) {
    ctx.strokeStyle = '#f1c40f';
    ctx.lineWidth = 3;
    ctx.strokeRect(state.lastBox.x1, state.lastBox.y1,
      state.lastBox.x2 - state.lastBox.x1, state.lastBox.y2 - state.lastBox.y1);
  }
  canvas.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    a.download = `sample_${stableState}_${ts}.jpg`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, 'image/jpeg', 0.92);
}

// ---------- 启动/停止循环 ----------
// 按 Start / Try Again 才开始；拿到稳定的 grad/non_grad 后 lockInResult() 会调用 stopLoop() 关掉摄像头轮询。

function startLoop() {
  if (state.running) return;
  if (!state.modelsReady) {
    log('Models not ready yet');
    return;
  }
  state.running = true;
  const tick = async () => {
    if (!state.running) return;
    const t0 = performance.now();
    await processOneFrame();
    if (state.debugMode) {
      // 实际跑一帧（抓图+检测+分类）花的时间，加上 captureIntervalMs 才是真实帧间隔——
      // 手机跑模型比 captureIntervalMs 慢的话，调小 captureIntervalMs 也到不了对应的 fps，
      // 这个日志能看出真实瓶颈在哪，不用瞎猜。
      const ms = performance.now() - t0;
      log(`Frame: ${ms.toFixed(0)}ms processing, ~${(1000 / (ms + CONFIG.captureIntervalMs)).toFixed(1)} fps actual`);
    }
    // lockInResult() 可能在 processOneFrame 里调用了 stopLoop()，这里要再检查一次，
    // 不然会排一个没人要的 setTimeout，等 Try Again 重新开始后变成一个多余的野循环。
    if (state.running) {
      state.loopTimer = setTimeout(tick, CONFIG.captureIntervalMs);
    }
  };
  tick();
}

function stopLoop() {
  state.running = false;
  clearTimeout(state.loopTimer);
}

// ---------- debug 模式开关 / 设置面板 ----------

function applyDebugMode(enabled) {
  state.debugMode = enabled;
  document.getElementById('debugSection').classList.toggle('hidden', !enabled);
  localStorage.setItem('debugMode', enabled ? '1' : '0');
}

// 点 Start：清空上一轮的窗口/已发标签，切到 watching 画面，告诉 ESP32 "watching"，开始轮询。
function startDetection() {
  unlockAudio(); // 必须在点击事件的同步部分里调用，iOS Safari 才认这是"用户交互"
  state.windowBuf = [];
  state.lastSentLabel = null;
  state.finalResult = null;
  showScreen(SCREEN.WATCHING);
  sendLabel('watching');
  startLoop();
}

// 点 Try Again：不直接重新开始检测，回到最开始那个"按 Start"的画面，
// ESP32 也回到"手机连上了但还没开始"的状态（二维码换成 THIS BIN CHICKEN... 那个画面）。
function backToStart() {
  state.finalResult = null;
  showScreen(SCREEN.START);
  sendLabel('ready');
}

// 显示一个短暂的提示条，文字内容每次调用都传进来（不是只有一句固定的"敬请期待"了）。
function showToast(message, durationMs = 2500) {
  const toast = document.getElementById('certToast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.remove('show'), durationMs);
}

// 证书不再由操作员的手机下载——点 Certificate 之后让 ESP32 屏幕显示一个二维码，
// 本人自己拿手机扫，直接从 CERT_API_BASE 下载到自己手机上（联系方式已经画进证书图片里了，
// 网页这边不用再管）。短链接是为了二维码在小屏幕上能画得够大，手机摄像头扫得动。
const CERT_SHORT_PATH = { grad: '/c/g', non_grad: '/c/n' };

async function showCertificateQR() {
  if (!state.finalResult) return;
  const btn = document.getElementById('certificateBtn');
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Sending...';
  try {
    const url = `${CERT_API_BASE}${CERT_SHORT_PATH[state.finalResult]}?t=${state.certToken}`;
    const res = await fetch(`${CONFIG.esp32Base}/certqr?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    showToast('Shown on screen — ask them to scan it! 📱');
  } catch (e) {
    log(`Failed to show certificate QR: ${e.message}`);
    showToast('Could not show QR on screen 😢');
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

// ---------- 现场测试用：记录这次判断是对是错，grad/non_grad 分开按天计数 ----------

async function markAccuracy(verdict) {
  if (!state.finalResult) return;
  const rightBtn = document.getElementById('markRightBtn');
  const wrongBtn = document.getElementById('markWrongBtn');
  rightBtn.disabled = true;
  wrongBtn.disabled = true;
  try {
    const res = await fetch(`${CERT_API_BASE}/api/accuracy?type=${state.finalResult}&verdict=${verdict}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    showToast(`Recorded! ${data.type} ${data.verdict}: ${data.count}`);
  } catch (e) {
    log(`Failed to record accuracy: ${e.message}`);
    showToast('Could not record 😢');
    rightBtn.disabled = false;
    wrongBtn.disabled = false;
  }
}

// ---------- Settings 里的证书计数器管理（重置 / 设成指定值） ----------

async function callCertAdmin(body) {
  const token = localStorage.getItem('certAdminToken') || '';
  const statusEl = document.getElementById('certAdminStatus');
  if (!token) {
    statusEl.textContent = 'Set an admin token first.';
    return;
  }
  statusEl.textContent = 'Working...';
  try {
    const res = await fetch(`${CERT_API_BASE}/api/certificate-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
    const data = JSON.parse(text);
    statusEl.textContent = `${data.type} counter is now ${data.counter}.`;
  } catch (e) {
    statusEl.textContent = `Failed: ${e.message}`;
  }
}

// ---------- 初始化 ----------

window.addEventListener('DOMContentLoaded', async () => {
  // 创建 AudioContext 不需要用户手势，只有真正发声才需要——先建好，之后 loadSounds()
  // 直接用它解码；Start 按钮点击时再 unlockAudio() 真正解锁播放权限。
  const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
  if (AudioCtxClass) state.audioCtx = new AudioCtxClass();

  document.getElementById('esp32Base').value = CONFIG.esp32Base;
  document.getElementById('esp32Base').addEventListener('change', (e) => {
    CONFIG.esp32Base = e.target.value;
    localStorage.setItem('esp32Base', CONFIG.esp32Base);
  });

  document.getElementById('debugToggle').checked = state.debugMode;
  applyDebugMode(state.debugMode);
  document.getElementById('debugToggle').addEventListener('change', (e) => applyDebugMode(e.target.checked));

  document.getElementById('captureSpeedSelect').value = localStorage.getItem('captureSpeed') || 'fast';
  document.getElementById('captureSpeedSelect').addEventListener('change', (e) => {
    localStorage.setItem('captureSpeed', e.target.value);
    CONFIG.captureIntervalMs = CAPTURE_SPEED_MS[e.target.value];
    log(`Capture speed set to ${e.target.value} (${CONFIG.captureIntervalMs}ms)`);
  });

  document.getElementById('settingsBtn').addEventListener('click', () => {
    document.getElementById('settingsOverlay').classList.remove('hidden');
  });
  document.getElementById('closeSettingsBtn').addEventListener('click', () => {
    document.getElementById('settingsOverlay').classList.add('hidden');
  });

  document.getElementById('saveSampleBtn').addEventListener('click', () => {
    saveSample(computeStable().state);
  });

  document.getElementById('startBtn').addEventListener('click', startDetection);
  document.getElementById('tryAgainBtn').addEventListener('click', backToStart);

  document.getElementById('certificateBtn').addEventListener('click', showCertificateQR);
  document.getElementById('markRightBtn').addEventListener('click', () => markAccuracy('correct'));
  document.getElementById('markWrongBtn').addEventListener('click', () => markAccuracy('wrong'));

  document.getElementById('certAdminToken').value = localStorage.getItem('certAdminToken') || '';
  document.getElementById('certAdminToken').addEventListener('change', (e) => {
    localStorage.setItem('certAdminToken', e.target.value);
  });
  document.getElementById('certResetGradBtn').addEventListener('click', () => callCertAdmin({ action: 'reset', type: 'grad' }));
  document.getElementById('certSetGradBtn').addEventListener('click', () => {
    const value = Number(document.getElementById('certSetGradValue').value);
    if (!Number.isFinite(value)) return;
    callCertAdmin({ action: 'set', type: 'grad', value });
  });
  document.getElementById('certResetNonGradBtn').addEventListener('click', () => callCertAdmin({ action: 'reset', type: 'non_grad' }));
  document.getElementById('certSetNonGradBtn').addEventListener('click', () => {
    const value = Number(document.getElementById('certSetNonGradValue').value);
    if (!Number.isFinite(value)) return;
    callCertAdmin({ action: 'set', type: 'non_grad', value });
  });

  showScreen(SCREEN.START);

  // 页面加载成功说明手机已经连上了，ESP32 从二维码切到 "THIS BIN CHICKEN..." 画面，但还没开始检测。
  sendLabel('ready');

  loadSounds(); // 不 await——没声音不耽误检测功能，失败了只是 log 一下

  try {
    await loadModels();
    const btn = document.getElementById('startBtn');
    btn.disabled = false;
    btn.textContent = 'Start! 🚀';
  } catch (e) {
    log(`Model loading failed: ${e.message}`);
  }
});

// 页面要关掉/离开了，尽量通知 ESP32 回到二维码待机画面（keepalive 让请求能在页面消失前发出去）。
window.addEventListener('pagehide', () => {
  try {
    fetch(`${CONFIG.esp32Base}/result?label=idle`, { keepalive: true }).catch(() => {});
  } catch (e) {
    // 忽略——页面都要关了，发不出去就算了
  }
});
