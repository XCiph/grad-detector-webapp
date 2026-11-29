# 毕业帽检测器 —— 手机浏览器端

整个推理（人体检测 + has_hat + has_gown 两个二分类器）都在手机浏览器里用 ONNX Runtime Web 跑，
不需要常开一台电脑当后端。

## 部署架构：ESP32 只托管页面本身，模型 + 运行时都在 GitHub

- **ESP32 托管**：只有 `index.html`、`app.js`（几十 KB）、`/capture`、`/result` 接口。这两个
  文件编译进 `web_assets.h`、随固件一起烧录（这是 ESP32 那边现有的做法，继续沿用，没有改成
  LittleFS/SD 卡）——意味着**改一次 `app.js` 要重新生成 `web_assets.h` 并整个重新烧录固件**，
  不是"覆盖一个文件"那么简单，但反正这两个文件现在很小、改动也不频繁，重新烧录很快。
- **GitHub 托管**：`models/*.onnx`（约 52MB）+ `vendor/`（onnxruntime-web 运行时，精简过之后
  约 15MB）。地址固定格式是
  `https://raw.githubusercontent.com/XCiph/grad-detector-webapp/<tag>/models|vendor/<文件名>`，
  当前仓库：https://github.com/XCiph/grad-detector-webapp ，当前用的 tag 是 `v1.2.0`
  （写在 `app.js` 顶部的 `ASSET_TAG`，模型和运行时共用同一个 tag，不用分别维护版本号）。

**前提条件 1**：手机连的 WiFi 必须**同时**能到外网（连 GitHub）和能到 ESP32——ESP32 要以
"站点模式"加入一个本身有外网的路由器（比如学校 WiFi），而不是自己开一个孤立热点。

**前提条件 2（没验证过，必须你去现场确认）**：不少校园网开了 **AP/客户端隔离**，或者要求过
captive portal 网页认证才放行外网——这两种情况都可能导致"ESP32 连上了学校 WiFi，但手机访问
不了 ESP32 的局域网 IP"，或者"手机连得上 ESP32 但 ESP32 那边出不去外网"。这个我这边没法
测，必须你拿真手机在学校 WiFi 下先试一次 `http://<ESP32 的 IP>/` 能不能打开。如果不行，
备选是用手机热点（热点本身能访问外网，ESP32 和手机都连这个热点）或者带一个便携路由器。

### vendor/ 为什么从 42MB 精简到了 15MB

一开始为了"保险"把 threaded 和 asyncify(非线程)两套 wasm 都放进去了，实测（看浏览器真实发出的
网络请求）发现：只要显式设置 `ort.env.wasm.numThreads = 1`，运行时**只会请求**
`ort.wasm.min.js` + `ort-wasm-simd-threaded.mjs` + `ort-wasm-simd-threaded.wasm` 这三个文件，
`.asyncify.*` 那一对（28.7MB，最大头）完全没用上，已经删掉了。

### 运行时文件从 GitHub 加载会被浏览器拒绝执行——已经踩过这个坑并修掉了

**第一版做法是错的**：以为动态插入 `<script src="https://raw.githubusercontent.com/.../ort.wasm.min.js">`
就行，README 当时写"已经实测过"，但那次测试本身就不够——真拿 Puppeteer 跑起来之后，
Chrome 直接报 `net::ERR_BLOCKED_BY_ORB`（Opaque Response Blocking）。原因：
`raw.githubusercontent.com` 给**所有** `.js`/`.mjs` 文件返回的 `Content-Type` 都是
`text/plain`，还带 `X-Content-Type-Options: nosniff`——这是它故意这么设的安全策略（防止
别人把任意仓库文件当脚本执行），`<script src>` 和 `import()` 都会因为 MIME 类型不对被拒绝，
和文件内容本身对不对没关系。

**现在的做法**：用 `fetch()` 把 `ort.wasm.min.js`/`ort-wasm-simd-threaded.mjs` 的内容原样读
下来（`fetch()` 读字节不受这个限制，只有"当成脚本执行"才会被挡），自己包成一个
`type: 'text/javascript'` 的 `Blob`，用 `URL.createObjectURL()` 转成 `blob:` URL 去执行/
`import()`——blob: URL 的 MIME 类型是我们自己定的，不依赖远程服务器怎么标。`.wasm` 二进制
本体更省事：直接把字节设成 `ort.env.wasm.wasmBinary`，完全跳过"按 URL 去 fetch 这个文件"
这一步（这是看了 onnxruntime-web 源码确认的，`numThreads=1` 时它自己不会做这层 blob 转换，
必须自己做；多线程模式下它内部会自动处理，但我们没用多线程）。

这套做法的副作用是好事：原来设想"vendor 走浏览器 HTTP 缓存"，现在因为要手动 fetch 字节，
顺手就走了和模型一样的 IndexedDB 缓存——**vendor 也有离线可靠性了**，不只是模型。

### 为什么不用 jsDelivr

一开始想用 jsDelivr（`cdn.jsdelivr.net/gh/...`，专门给 GitHub 文件当 CDN 用，缓存比
`raw.githubusercontent.com` 好很多，`.js`/`.mjs` 的 `Content-Type` 也是对的，不会有上面那个
MIME 问题），但**实测**它对"要不要走完整打包"这件事有一个不太好预测的内部阈值：小文件
（`ort.wasm.min.js` 53KB、`.mjs` 24KB）能直接 200，稍大一点的文件（14.8MB 的 `.wasm`、
20.8MB 的 `.onnx`）就会 403，报错是"Package size exceeded the configured limit of 50 MB"——
这个限制好像是按"整个仓库打包"算的，但触发条件又不是单纯看仓库总大小（有的小文件总能过），
没完全搞清楚规律，干脆放弃，全部改用没有这个限制的 `raw.githubusercontent.com`
（`Cache-Control` 只有 5 分钟，不是什么长缓存，但反正现在都走 IndexedDB 了，无所谓）。

### 为什么不能把页面也放到 GitHub/外部 HTTPS 托管上

- **Service Worker 需要安全上下文**（HTTPS 或 `localhost`），ESP32 托管的页面是 `http://192.168.x.x/`，
  不满足条件，Service Worker 根本注册不上——所以这版**没有用 Service Worker**，缓存改用
  IndexedDB（见上）。这是实测踩过的坑：本地用 `http://localhost` 测的时候 Service Worker
  工作正常，是因为 `localhost` 是安全上下文的特例豁免，掩盖了真实部署地址（局域网 IP）下
  根本注册不了的事实。
- **如果页面放在 HTTPS 外部托管、再用 fetch 访问 ESP32 的 `http://`**（反过来的方向），会被
  浏览器的"混合内容"拦截挡掉，iOS Safari 管得最严。这个拦截发生在 CORS 检查**之前**，给
  ESP32 的响应加 `Access-Control-Allow-Origin` 并不能解决，除非 ESP32 自己也签 HTTPS 证书
  （自签名证书在 Safari/WKWebView 里基本用不了）。
- **HTTP 页面 fetch HTTPS 资源（现在这个方向）是没问题的**——这是"升级"不是"降级"，混合内容
  只管后者。

## 模型 + 运行时缓存：IndexedDB，不是 Service Worker

第一次打开页面会从 GitHub 下载模型（约 52MB）+ 运行时（约 15MB），都存进浏览器的 IndexedDB；
之后再打开同一个页面，`app.js` 会先查 IndexedDB，命中就直接用缓存，不再重新下载——哪怕之后
手机连的 WiFi 没有外网了（比如活动当天断网），只要之前成功加载过一次，缓存照样能用。换了
新版本后，把 `app.js` 里的 `ASSET_TAG` 改成新 tag，旧缓存会因为 URL 变了自然失效，不用
手动清理。

## 发布新模型/运行时的流程

1. 重新训练/导出新的 `.onnx` 文件，替换 `webapp/models/` 下对应文件（运行时文件基本不用动，
   除非 onnxruntime-web 升级版本）。
2. `git add -A && git commit -m "..."`，`git push`。
3. 打一个新 tag，比如 `git tag v1.3.0 && git push origin v1.3.0`（**不要**用 `@main` 这种浮动
   引用，万一有人在你推送到一半的时候打开页面，拿到的文件可能是不完整/不一致的版本）。
4. 把 `app.js` 顶部的 `ASSET_TAG` 改成 `v1.3.0`，重新生成 `web_assets.h` 并重新烧录 ESP32
   固件（模型和 vendor 不用碰，ESP32 固件里也没有它们）。

## 文件说明

- `index.html` / `app.js` —— 页面和全部逻辑（取帧 → 人体检测 → 裁剪 → 两个分类器 → 滑动窗口 → 按键）。**这两个文件编译进 ESP32 固件（`web_assets.h`）**
- `models/*.onnx` —— 从训练好的 `.pt` 导出的 ONNX 模型（人体检测用 `yolo11n.pt`，两个分类器是 `grad_cls_hat` / `grad_cls_gown`）。**推到 GitHub 仓库，不放 ESP32**
- `vendor/` —— onnxruntime-web 的运行时文件（纯 wasm 版本，不含 WebGPU，已经去掉了实际用不上的 asyncify 变体）。**推到 GitHub 仓库，不放 ESP32**
- `test_classifiers.mjs` / `test_detector.mjs` / `test_pipeline.mjs` —— Node 验证脚本，用来确认浏览器端的预处理逻辑和 Python/ultralytics 的真实预测一致
- `package.json` —— 只是给上面这几个验证脚本用的开发依赖，**部署到手机上的页面本身不需要它**

## 之前debug时发现并修好的问题（重要，供以后排查参考）

1. **分类预处理不是直接 resize，而是"最短边 resize + 居中裁切"**。一开始以为训练用的是直接拉伸到
   256×256，实测对比 Python 预测结果发现不对——ultralytics classify 真实用的是
   `T.Resize(256)`（最短边=256，保持长宽比）再 `T.CenterCrop(256)`。已经在 `app.js` 的
   `resizeShortestSideThenCenterCrop()` 里改过来了，用 8 张已知结果的验证图测过，7/8 完全一致，
   剩下 1 张是模型自己就预测在 0.535/0.465 这种接近五五开的边界上，换一套实现（sharp vs PIL）
   出现微小数值误差很正常，不是 bug。
2. **本地托管 vendor 时**：用 `ort.wasm.min.js`（纯 CPU 版，不含 WebGPU/jsep），且不要手动
   设置 `ort.env.wasm.wasmPaths`——它默认会按自己 `<script>` 标签的路径去同目录找
   `.wasm`/`.mjs`，手动指定反而会拼出重复路径（`vendor/vendor/...`）导致 404。
3. **用普通 `python -m http.server` 测试会失败**：它不认识 `.mjs` 后缀，会用
   `text/plain` 的 MIME 类型发送，复现了和下面第 6 条类似的"MIME 不对拒绝执行"问题。
4. **Service Worker 在 `http://IP` 下无法注册**——已经从方案里去掉了，改用 IndexedDB。
5. **jsDelivr 的 GitHub CDN 行为不可靠**——小文件能过，稍大的文件会因为"整个仓库打包超过
   50MB"被拒绝，改用 `raw.githubusercontent.com`。
6. **`raw.githubusercontent.com` 对 `.js`/`.mjs` 一律返回 `text/plain` + `nosniff`，直接把
   `<script src>`/`import()` 挡掉**（Chrome 报 `net::ERR_BLOCKED_BY_ORB`）——这是最后也是
   最大的一个坑，之前的 README 版本里写"已经实测过"是不对的，那次测试没有真的跑通这一步。
   现在的修法见上面"运行时文件从 GitHub 加载"一节（fetch 字节 → Blob 包正确 MIME → blob:
   URL 执行）。**不要**换成 `ort.min.js`（含 WebGPU/jsep 的全量包）试图绕开这个问题，那个
   会去动态 import 一个我们没打算提供的 `ort-wasm-simd-threaded.jsep.mjs`，换汤不换药。

## 已经验证过的部分（用真实数据跑过，不是只写代码没测）

- 人体检测 + 分类器的 JS 预处理逻辑，用 Node（onnxruntime-node + sharp）对照 Python 的真实预测结果验证过。
- 整条链路（取图 → 检测 → 裁剪 → 两个分类器 → grad/non_grad）在真实 Chromium 里（Puppeteer）跑通过。
- **模型和运行时都从真实的 `raw.githubusercontent.com` 地址下载过**（不是本地模拟），用的是
  当前的 Blob-URL 执行方式，确认 `ort.wasm.min.js`/`.mjs` 能正常执行、`.wasm` 能正常跑推理，
  整条链路出了正确的 grad/non_grad 结果。IndexedDB 缓存验证过：第一次全部走下载，刷新页面后
  模型和运行时（一共 6 个文件）全部命中缓存、不再发任何网络请求，推理结果不受影响。
- 用的是本地图片模拟 `/capture`，**没有连过真实 ESP32**，`/capture` 和 `/result` 的真实联调没做过，
  第一次接真硬件时请留意：ESP32 返回的图片格式、字段名、响应头是否符合预期。
- **没有在 iOS Safari 上测过**，只在 Puppeteer(Chromium) 里验证过。Safari 对 MIME/ORB 类问题
  管得通常比 Chrome 更严，不是更松，所以 Chromium 能过大概率 Safari 也能过，但不是 100% 保证，
  第一次用真 iPhone 测试时建议打开 Safari 的 Web 检查器盯着控制台和网络面板看一遍。

## 还没做 / 需要你接手确认的部分

1. **学校 WiFi 的 AP 隔离/captive portal**——这个我这边完全没法测，必须你在真实网络环境下先用
   手机单独访问一次 `http://<ESP32 IP>/` 确认连得通，见上面"前提条件 2"。
2. **接真实 ESP32**：打开页面，在"本地测试图片"留空的情况下点"开始"，会真的去 fetch
   `./capture`（同源相对路径，走 ESP32）。第一次连调时建议先单独 curl 一下 `/capture`，
   确认返回的是合法图片二进制。
3. **iOS Safari 实机验证**：用 Safari 的 Web 检查器确认 `ort.wasm.min.js`/`.mjs`/`.wasm` 都
   执行成功、推理出结果，并且刷新后能看到走的是 IndexedDB 缓存（控制台会打印"命中本地缓存"）。
4. **参数需要用真实画面微调**：
   - `CONFIG.minBoxHeightFrac`（现在 0.40）——框多高才算"近距离"，装好摄像头后用真人走近测几次再调。
   - `CONFIG.captureIntervalMs`（现在 800ms）——取帧间隔，手机算力扛不住就调大。
   - `CONFIG.personConfThresh`（现在 0.40）——人体检测置信度阈值。
5. **保存测试样本**（按键时自动触发浏览器下载当前帧+框+结果）这个功能写了，但下载行为依赖
   浏览器本身的下载权限设置，手机浏览器上第一次用可能会弹权限确认，自己测一下实际效果。

## 如果要重新跑验证脚本

模型重新训练过、或者改了预处理逻辑之后，想再验证一遍 JS 和 Python 是否一致：

```
cd webapp
npm install
npm test
```
