# 毕业帽检测器 —— 手机浏览器端

整个推理（人体检测 + has_hat + has_gown 两个二分类器）都在手机浏览器里用 ONNX Runtime Web 跑，
不需要常开一台电脑当后端。

## 部署架构（重要：页面和模型必须由 ESP32 同源托管）

**`index.html`、`app.js`、`vendor/`、`models/` 这一整个 `webapp/` 目录都要放到 ESP32 能提供的
Web 服务器下（比如 SD 卡 + ESP32 的静态文件服务），不能把页面放在 GitHub Pages 之类的外部
HTTPS 托管上。** 原因：

- **Service Worker 需要安全上下文**（HTTPS 或 `localhost`），ESP32 托管的页面是 `http://192.168.x.x/`，
  不满足条件，Service Worker 根本注册不上——所以这版已经**去掉了 Service Worker**，改用
  IndexedDB 做模型缓存（见下）。这是实测踩过的坑：本地用 `http://localhost` 测的时候
  Service Worker 工作正常，是因为 `localhost` 是安全上下文的特例豁免，掩盖了真实部署地址
  （局域网 IP）下根本注册不了的事实。
- **如果页面放在 HTTPS 的外部托管、再用 fetch 访问 ESP32 的 `http://`**，会被浏览器的"混合内容"
  拦截挡掉，iOS Safari 管得最严。这个拦截发生在 CORS 检查**之前**，给 ESP32 的响应加
  `Access-Control-Allow-Origin` 并不能解决，除非 ESP32 自己也签 HTTPS 证书（自签名证书在
  Safari/WKWebView 里基本用不了，会弹警告或直接拒绝）。所以"页面外部托管 + ESP32 本地"这条路
  线基本走不通，不是"可以但要牺牲离线能力"，是**根本连不上**。

结论：ESP32 既是摄像头/屏幕的控制端，也是这个页面和模型文件的托管方，全部走同源 `http://`，
没有安全上下文、也没有跨源，两个问题一起绕开。

ESP32 需要提供：

- 静态文件服务：`index.html`、`app.js`、`vendor/*`、`models/*.onnx`（模型放 SD 卡即可，共约 50MB）
- `GET /capture` —— 返回当前摄像头画面（jpeg/png 二进制）
- `GET /result?label=grad|non_grad|none` —— 显示判定结果

## 模型缓存：IndexedDB，不是 Service Worker

第一次打开页面会从 ESP32 下载 3 个模型文件（约 50MB），存进浏览器的 IndexedDB；之后再打开同一个
页面，`app.js` 会先查 IndexedDB，命中就直接用缓存，不再重新下载——每次都是读本地，不依赖
ESP32 的 Web 服务器速度，也不依赖安全上下文。换了新模型文件后，把 `app.js` 里
`MODEL_CACHE_VERSION` 的值改一下（比如 `v1` → `v2`），旧缓存会自然失效，不用手动清理。

`index.html`/`app.js` 本身很小，每次都直接从 ESP32 读，不特意缓存。

## 文件说明

- `index.html` / `app.js` —— 页面和全部逻辑（取帧 → 人体检测 → 裁剪 → 两个分类器 → 滑动窗口 → 按键）
- `models/*.onnx` —— 从训练好的 `.pt` 导出的 ONNX 模型（人体检测用 `yolo11n.pt`，两个分类器是 `grad_cls_hat` / `grad_cls_gown`）
- `vendor/` —— onnxruntime-web 的运行时文件（纯 wasm 版本，不含 WebGPU，不需要服务器设置特殊的跨源隔离响应头）
- `test_classifiers.mjs` / `test_detector.mjs` / `test_pipeline.mjs` —— Node 验证脚本，用来确认浏览器端的预处理逻辑和 Python/ultralytics 的真实预测一致
- `package.json` —— 只是给上面这几个验证脚本用的开发依赖，**部署到手机上的页面本身不需要它**

## 之前debug时发现并修好的问题（重要，供以后排查参考）

1. **分类预处理不是直接 resize，而是"最短边 resize + 居中裁切"**。一开始以为训练用的是直接拉伸到
   256×256，实测对比 Python 预测结果发现不对——ultralytics classify 真实用的是
   `T.Resize(256)`（最短边=256，保持长宽比）再 `T.CenterCrop(256)`。已经在 `app.js` 的
   `resizeShortestSideThenCenterCrop()` 里改过来了，用 8 张已知结果的验证图测过，7/8 完全一致，
   剩下 1 张是模型自己就预测在 0.535/0.465 这种接近五五开的边界上，换一套实现（sharp vs PIL）
   出现微小数值误差很正常，不是 bug。
2. **onnxruntime-web 的 wasm 文件路径**：用 `ort.wasm.min.js`（纯 CPU 版，不含 WebGPU/jsep，
   文件更少、不用处理 WebGPU 的权限问题），而且**不要**手动设置 `ort.env.wasm.wasmPaths`——
   它默认会按自己 `<script>` 标签的路径去同目录找 `.wasm`/`.mjs`，手动指定反而会拼出重复路径
   （`vendor/vendor/...`）导致 404。
3. **用普通 `python -m http.server` 测试会失败**：它不认识 `.mjs` 后缀，会用
   `text/plain` 的 MIME 类型发送，浏览器的 ES module 动态 import 会直接拒绝加载。ESP32 的
   Web 服务器库要确认一下 `.mjs`/`.wasm` 的 MIME 类型有没有设对（`text/javascript` /
   `application/wasm`），否则会复现同样的问题。
4. **Service Worker 在 `http://IP` 下无法注册**（本次修复，见上面"部署架构"一节）——已经从
   方案里去掉了，改用 IndexedDB。

## 已经验证过的部分（用真实数据跑过，不是只写代码没测）

- 人体检测 + 分类器的 JS 预处理逻辑，用 Node（onnxruntime-node + sharp）对照 Python 的真实预测结果验证过。
- 整条链路（取图 → 检测 → 裁剪 → 两个分类器 → grad/non_grad）在真实 Chromium 里（Puppeteer）跑通过，
  模型能正常加载、处理本地测试图片、滑动窗口和按键逻辑都按预期工作。
- IndexedDB 缓存验证过：第一次加载三个模型都走下载，刷新页面后三个模型都命中缓存、不再下载，
  后续推理结果不受影响。
- 用的是本地图片模拟 `/capture`，**没有连过真实 ESP32**，`/capture` 和 `/result` 的真实联调没做过，
  第一次接真硬件时请留意：ESP32 返回的图片格式、字段名、响应头是否符合预期。

## 还没做 / 需要你接手确认的部分

1. **接真实 ESP32**：打开页面，在"本地测试图片"留空的情况下点"开始"，会真的去 fetch
   `./capture`（同源相对路径）。第一次连调时建议先单独 curl 一下 `/capture`，确认返回的是合法图片二进制。
2. **ESP32 的静态文件服务要确认**：
   - SD 卡/文件系统要放得下约 94MB（`vendor/` 约 42MB + `models/` 约 52MB），读取速度会影响
     首次加载（之后走 IndexedDB 缓存，和 ESP32 速度无关）。
   - `.mjs`/`.wasm`/`.onnx` 的 MIME 类型要设对（见上面第 3 条）。
   - 如果 ESP32 的 Web 服务器库支持设置 `Cache-Control` 响应头，给这几个静态文件加上长缓存
     头也无妨（多一层保险），但不是必需的，IndexedDB 已经兜底了。
3. **参数需要用真实画面微调**：
   - `CONFIG.minBoxHeightFrac`（现在 0.40）——框多高才算"近距离"，装好摄像头后用真人走近测几次再调。
   - `CONFIG.captureIntervalMs`（现在 800ms）——取帧间隔，手机算力扛不住就调大。
   - `CONFIG.personConfThresh`（现在 0.40）——人体检测置信度阈值。
4. **保存测试样本**（按键时自动触发浏览器下载当前帧+框+结果）这个功能写了，但下载行为依赖
   浏览器本身的下载权限设置，手机浏览器上第一次用可能会弹权限确认，自己测一下实际效果。

## 如果要重新跑验证脚本

模型重新训练过、或者改了预处理逻辑之后，想再验证一遍 JS 和 Python 是否一致：

```
cd webapp
npm install
npm test
```
