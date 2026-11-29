# Certificate API — 部署到 filledfortress.top

生成"毕业证书"图片的两个 Vercel Serverless Function，连带可爱 ibis 吉祥物 SVG 和证书模板。
`preview_sample_grad.png` / `preview_sample_non_grad.png` 是示例效果图，部署前可以先看一眼。

## 这是什么

- `api/certificate.js` — `GET /api/certificate?result=grad|non_grad`，返回一张 PNG 证书图片（计数器自动 +1）
- `api/certificate-admin.js` — `POST /api/certificate-admin`，重置或手动设置计数器
- `api/_lib/` — 共享代码（证书模板、ibis 矢量图、内嵌字体）。文件夹名带下划线，Vercel 不会把它当成路由

## 第一步：把文件加到你的 Hexo 仓库里

把整个 `api/` 文件夹复制到你 Hexo 项目的**仓库根目录**（和 `_config.yml`、`package.json` 同级）。
Vercel 会自动识别仓库根目录下的 `api/*.js` 作为 Serverless Function，和 Hexo 生成的静态站点共存，不需要额外配置。

然后在仓库根目录的 `package.json` 的 `dependencies` 里加上这两行：

```json
"sharp": "^0.33.0",
"redis": "^4.7.0"
```

（版本号写新一点的就行，不用非得跟这个一致）

## 第二步：加一个 Redis 数据库（用来存计数器）

Serverless Function 每次调用都是全新的，本地变量/文件存不住计数器，得找个外部存储。

Vercel 原生的 "KV" 产品已经下线了，Storage 页面的 Marketplace 里有好几个数据库选项——注意区分 **"Upstash"**（HTTP REST API，有免费额度但在 Marketplace 流程里容易被导向付费的 HA 套餐）和 **"Redis"**（官方 Redis，标准 TCP 协议，免费版给 30MB + 30 个连接）。这个项目用的是后者（**"Redis — Official Redis for Vercel"**）：

1. Vercel Dashboard → 你的项目 → **Storage** 标签
2. **Marketplace Database Providers** 里选 **Redis**
3. Storage Type 选 **RAM only**，High Availability 选 **None**（这样才会出现免费的 30MB 档）
4. 创建完之后 **Connect to Project**，选这个项目

连好之后 Vercel 会自动往项目里注入一个 `REDIS_URL` 环境变量（标准 `redis://...` 连接串），`api/_lib/redis.js` 里直接读这个变量来连接，不用手填。

> 如果你之前已经手动加过 `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`，这两个现在用不上了，删不删都行，代码不会读它们。

## 第三步：设置环境变量

Vercel Dashboard → 项目 → **Settings → Environment Variables**，加上：

| 变量名 | 说明 | 例子 |
|---|---|---|
| `CERT_ADMIN_TOKEN` | 重置计数器用的密码，自己随便挑一个随机字符串 | 比如用密码生成器生成一串 |

没设的话 admin 接口会直接拒绝所有请求（不会出现"谁都能重置"的情况）。

联系方式（名字/邮箱/LinkedIn）**不在证书图片里**，是网页端（`index.html` 的 `.contact-footer`）里的纯文字，跟这个 API 没关系，改那边的占位符就行。

## 第四步：部署

正常推一次 git 就行，Vercel 会自动重新构建。部署完之后试一下：

```
https://filledfortress.top/api/certificate?result=grad
```

应该直接下载一张 PNG。如果等了很久 / 500 错误，大概率是 Redis 没连上（检查 `REDIS_URL` 是不是真的注入了、连接数有没有超）或者 sharp 在 Vercel 的 Linux 环境下没装对 —— 看 Vercel 的 Function Logs 里具体报什么错，这个我这边本地测不出来，需要你把报错贴给我再一起看。

## 关于计数器

- grad 和 non-grad **各自独立计数**（Redis 里是两个 key：`cert_counter_grad` / `cert_counter_non_grad`）
- 都是**一直累加**的（不是每天自动清零），可以在网页端的 Settings 面板里分别重置/设成某个数字
- admin 接口现在要求请求体里带 `type: 'grad' | 'non_grad'`，见 `api/certificate-admin.js`

## 证书上的日期

用 `Intl.DateTimeFormat` 按 `Australia/Sydney` 时区算的，不受 Vercel 服务器实际在哪个地区部署的影响。

## 还没做的部分 / 你可能要自己调整的地方

- **Admin token**：这个必须你自己定，不能让我帮你定一个密码然后告诉你
- 联系方式占位符在 `index.html` 的 `.contact-footer` 里，部署前记得把 LinkedIn 链接/名字/邮箱改成真实的
- 如果想加 UNSW 校徽配色之类的装饰，这个故意没加（没在原始需求里），想要的话说一声我再加
