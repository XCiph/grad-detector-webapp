# 毕业帽检测器 —— 手机浏览器端

整个推理（人体检测 + has_hat + has_gown 两个二分类器）都在手机浏览器里用 ONNX Runtime Web 跑，
不需要常开一台电脑当后端。

## 部署架构：ESP32 只托管页面本身，模型 + 运行时都在 GitHub

- **ESP32 托管**：只有 `index.html`、`app.js`（几十 KB）、`/capture`、`/result` 接口——不需要
  SD 卡，放 ESP32 自己的内部文件系统（SPIFFS/LittleFS）就够，省了 SD 卡的引脚。
- **GitHub 托管**：`models/*.onnx`（约 52MB）+ `vendor/`（onnxruntime-web 运行时，精简过之后
  约 15MB）。地址固定格式是
  `https://raw.githubusercontent.com/XCiph/grad-detector-webapp/<tag>/models|vendor/<文件名>`，
  当前仓库：https://github.com/XCiph/grad-detector-webapp ，当前用的 tag 是 `v1.1.0`
  （写在 `app.js` 顶部的 `ASSET_TAG`，模型和运行时共用同一个 tag，不用分别维护版本号）。

**前提条件**：手机连的 WiFi 必须**同时**能到外网（连 GitHub）和能到 ESP32——ESP32 要以
"站点模式"加入一个本身有外网的路由器（比如学校 WiFi），而不是自己开一个孤立热点。这一条
从最早只有模型在 GitHub 的方案开始就是前提了，现在运行时也搬过去并没有新增这个要求。

### vendor/ 为什么从 42MB 精简到了 15MB

一开始为了"保险"把 threaded 和 asyncify(非线程)两套 wasm 都放进去了，实测（看浏览器真实发出的
网络请求）发现：只要显式设置 `ort.env.wasm.numThreads = 1`，运行时**只会请求**
`ort.wasm.min.js` + `ort-wasm-simd-threaded.mjs` + `ort-wasm-simd-threaded.wasm` 这三个文件，
`.asyncify.*` 那一对（28.7MB，最大头）完全没用上，已经删掉了。

### 运行时文件怎么从动态 URL 加载，还能让 onnxruntime-web 自动找到同目录的 .wasm

`app.js` 里新增了 `loadScript()`，用 `document.createElement('script')` 动态插入
`<script src="https://raw.../vendor/ort.wasm.min.js">`，而不是写死在 `index.html` 里——
这样 `vendor/` 的版本号可以和 `models/` 共用同一个 `ASSET_TAG` 常量，不用在两个地方分别改。
onnxruntime-web 内部是按**这个 script 标签自己的 src** 去同目录找 `.mjs`/`.wasm` 的，
不管这个 src 是本地相对路径还是像这样的远程绝对 URL，原理一样，不需要手动设置
`wasmPaths`——已经实测过动态插入的 script 标签这套机制一样生效。

### 为什么不用 jsDelivr

一开始想用 jsDelivr（`cdn.jsdelivr.net/gh/...`，专门给 GitHub 文件当 CDN 用，缓存比
`raw.githubusercontent.com` 好很多），但**实测**它对 GitHub 仓库有"整个仓库打包不超过 50MB"
的限制——这个项目 `vendor/`+`models/` 加起来 94MB，直接超限，请求模型文件会返回 403。
所以改用没有这个限制的 `raw.githubusercontent.com`（缓存只有 5 分钟，但反正有 IndexedDB
本地缓存兜底，缓存命中率不重要）。

### 为什么不能把页面也放到 GitHub/外部 HTTPS 托管上

- **Service Worker 需要安全上下文**（HTTPS 或 `localhost`），ESP32 托管的页面是 `http://192.168.x.x/`，
  不满足条件，Service Worker 根本注册不上——所以这版**没有用 Service Worker**，模型缓存改用
  IndexedDB（见下）。这是实测踩过的坑：本地用 `http://localhost` 测的时候 Service Worker
  工作正常，是因为 `localhost` 是安全上下文的特例豁免，掩盖了真实部署地址（局域网 IP）下
  根本注册不了的事实。
- **如果页面放在 HTTPS 外部托管、再用 fetch 访问 ESP32 的 `http://`**（反过来的方向），会被
  浏览器的"混合内容"拦截挡掉，iOS Safari 管得最严。这个拦截发生在 CORS 检查**之前**，给
  ESP32 的响应加 `Access-Control-Allow-Origin` 并不能解决，除非 ESP32 自己也签 HTTPS 证书
  （自签名证书在 Safari/WKWebView 里基本用不了）。
- **HTTP 页面 fetch HTTPS 资源（现在这个方向）是没问题的**——这是"升级"不是"降级"，混合内容
  只管后者，所以"ESP32(http) 托管页面 + GitHub(https) 托管模型"这个组合是安全的，实测过
  CORS 头也没问题（`raw.githubusercontent.com` 本身就带 `Access-Control-Allow-Origin: *`）。

## 模型缓存：IndexedDB，不是 Service Worker

第一次打开页面会从 GitHub 下载 3 个模型文件（约 52MB）存进浏览器的 IndexedDB；之后再打开
同一个页面，`app.js` 会先查 IndexedDB，命中就直接用缓存，不再重新下载——哪怕之后手机连的
WiFi 没有外网了（比如活动当天 ESP32 WiFi 恰好断网），只要之前成功加载过一次，缓存的模型
照样能用。换了新版本后，把 `app.js` 里的 `ASSET_TAG` 改成新 tag，旧缓存会因为 URL 变了
自然失效，不用手动清理。

`vendor/` 的运行时文件（`ort.wasm.min.js` 及其 `.wasm`/`.mjs`）**没有**走 IndexedDB，只走
浏览器自己的 HTTP 缓存——`raw.githubusercontent.com` 的 `Cache-Control` 只有 5 分钟
（不是什么"正常的长缓存"，这点和一开始设想的不一样），所以第二次打开主要快在"不用重新下载
52MB 模型"，运行时这 15MB 大概率还是会重新发请求（只是走 304 协商缓存，不是完全重新下载，
只要网络在就还好）。如果以后发现这部分也需要离线可靠性，可以照搬模型那套 `loadModelBytes`
的 IndexedDB 缓存逻辑，只是 onnxruntime-web 内部还会再找 `.mjs`/`.wasm` 这两层 companion
文件，照搬之前要再花点时间处理路径解析，这次先不做，优先级不如模型缓存高。

## 发布新模型/运行时的流程

1. 重新训练/导出新的 `.onnx` 文件，替换 `webapp/models/` 下对应文件（运行时文件基本不用动，
   除非 onnxruntime-web 升级版本）。
2. `git add -A && git commit -m "..."`，`git push`。
3. 打一个新 tag，比如 `git tag v1.2.0 && git push origin v1.2.0`（**不要**用 `@main` 这种浮动
   引用，万一有人在你推送到一半的时候打开页面，拿到的文件可能是不完整/不一致的版本）。
4. 把 `app.js` 顶部的 `ASSET_TAG` 改成 `v1.2.0`，更新 ESP32 上的 `app.js`（这个文件本身很小，
   直接覆盖烧录就行，模型和 vendor 都不用碰 ESP32）。

## 文件说明

- `index.html` / `app.js` —— 页面和全部逻辑（取帧 → 人体检测 → 裁剪 → 两个分类器 → 滑动窗口 → 按键）。**这两个文件放 ESP32**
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
2. **onnxruntime-web 的 wasm 文件路径**：用 `ort.wasm.min.js`（纯 CPU 版，不含 WebGPU/jsep，
   文件更少、不用处理 WebGPU 的权限问题），而且**不要**手动设置 `ort.env.wasm.wasmPaths`——
   它默认会按自己 `<script>` 标签的路径去同目录找 `.wasm`/`.mjs`，手动指定反而会拼出重复路径
   （`vendor/vendor/...`）导致 404。
3. **用普通 `python -m http.server` 测试会失败**：它不认识 `.mjs` 后缀，会用
   `text/plain` 的 MIME 类型发送，浏览器的 ES module 动态 import 会直接拒绝加载。ESP32 的
   Web 服务器库要确认一下 `.mjs`/`.wasm` 的 MIME 类型有没有设对（`text/javascript` /
   `application/wasm`），否则会复现同样的问题。
4. **Service Worker 在 `http://IP` 下无法注册**——已经从方案里去掉了，改用 IndexedDB。
5. **jsDelivr 的 GitHub CDN 对整个仓库有 50MB 打包上限**——这个项目超限，改用
   `raw.githubusercontent.com`。
6. **不要把 `ort.min.js` 换成远程 URL**——那是含 WebGPU/jsep 的全量包，会去动态 import
   `ort-wasm-simd-threaded.jsep.mjs`，这个文件没必要存在（纯 wasm 场景用不上），加载就会 404。
   要用 `ort.wasm.min.js`（纯 CPU 版），和本地托管时用的是同一个文件，只是换成远程 URL。

## 已经验证过的部分（用真实数据跑过，不是只写代码没测）

- 人体检测 + 分类器的 JS 预处理逻辑，用 Node（onnxruntime-node + sharp）对照 Python 的真实预测结果验证过。
- 整条链路（取图 → 检测 → 裁剪 → 两个分类器 → grad/non_grad）在真实 Chromium 里（Puppeteer）跑通过。
- **模型从真实的 `raw.githubusercontent.com` 地址下载过**（不是本地模拟），3 个文件约 52MB，
  实测耗时几秒；IndexedDB 缓存验证过：第一次走下载，刷新页面后三个模型都命中缓存、不再联网，
  推理结果不受影响。
- 用的是本地图片模拟 `/capture`，**没有连过真实 ESP32**，`/capture` 和 `/result` 的真实联调没做过，
  第一次接真硬件时请留意：ESP32 返回的图片格式、字段名、响应头是否符合预期。

## 还没做 / 需要你接手确认的部分

1. **接真实 ESP32**：打开页面，在"本地测试图片"留空的情况下点"开始"，会真的去 fetch
   `./capture`（同源相对路径，走 ESP32）。第一次连调时建议先单独 curl 一下 `/capture`，
   确认返回的是合法图片二进制。
2. **ESP32 现在只需要放 `index.html`/`app.js` 这两个小文件**，`vendor/`/`models/` 都不用放了，
   SPIFFS/LittleFS 够用，不需要 SD 卡。ESP32 要能连到学校 WiFi 的外网（站点模式，不是孤立
   热点），不然模型/运行时下载这步会失败。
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
