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
"@vercel/kv": "^1.0.1"
```

（版本号写新一点的就行，不用非得跟这个一致）

## 第二步：加一个 Vercel KV 数据库（用来存计数器）

Serverless Function 每次调用都是全新的，本地变量/文件存不住计数器，所以用 Vercel 的 KV（背后是 Upstash Redis）存。免费额度对这种低流量项目绰绰有余。

1. 打开 Vercel Dashboard → 你的项目 → **Storage** 标签
2. **Create Database** → 选 **KV**
3. 创建完之后点 **Connect to Project**，选你这个项目 → 它会自动把 `KV_REST_API_URL` / `KV_REST_API_TOKEN` 这些环境变量写进项目里，不用你手动填

`@vercel/kv` 的代码默认就读这几个自动注入的环境变量，我这边代码不用改。

## 第三步：设置这几个环境变量

Vercel Dashboard → 项目 → **Settings → Environment Variables**，加上：

| 变量名 | 说明 | 例子 |
|---|---|---|
| `CERT_CONTACT_NAME` | 显示在证书底部的名字 | `Cindy` |
| `CERT_CONTACT_EMAIL` | 显示在证书底部的邮箱 | `xxx@gmail.com` |
| `CERT_CONTACT_LINKEDIN` | 显示在证书底部的 LinkedIn（文本，不是链接，图片点不了） | `linkedin.com/in/xxx` |
| `CERT_ADMIN_TOKEN` | 重置计数器用的密码，自己随便挑一个随机字符串 | 比如用密码生成器生成一串 |

这四个都没设的话：联系方式会显示占位符文字，`CERT_ADMIN_TOKEN` 没设的话 admin 接口会直接拒绝所有请求（不会出现"谁都能重置"的情况）。

## 第四步：部署

正常推一次 git 就行，Vercel 会自动重新构建。部署完之后试一下：

```
https://filledfortress.top/api/certificate?result=grad
```

应该直接下载一张 PNG。如果等了很久 / 500 错误，大概率是 KV 没连上或者 sharp 在 Vercel 的 Linux 环境下没装对 —— 看 Vercel 的 Function Logs 里具体报什么错，这个我这边本地测不出来，需要你把报错贴给我再一起看。

## 关于计数器

- 是**一直累加**的（不是每天自动清零），可以在网页端的 Settings 面板里手动重置或设成某个数字（下一节会说）
- grad 和 non-grad 共用一个计数器，没有分开计数 —— 如果你想要分开，告诉我，改起来很快

## 还没做的部分 / 你可能要自己调整的地方

- **联系方式三个环境变量**：我没有你真实的名字/邮箱/LinkedIn，先放的占位符，你部署的时候自己填真实值
- **Admin token**：这个必须你自己定，不能让我帮你定一个密码然后告诉你
- 如果证书上想加日期戳、UNSW 校徽配色、或者把计数器拆成 grad/non-grad 各自独立，这些都是现在故意没加的（没在你原始需求里），想要的话说一声我再加
