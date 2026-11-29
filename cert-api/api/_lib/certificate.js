const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

// 用户自己的毛绒博士帽 ibis 玩偶照片（抠了透明背景），取代原来手画的 SVG 版本。
// 原图裁掉空白边之后是 315x290，这里按这个比例缩小到证书上实际展示的尺寸。
const IBIS_B64 = fs.readFileSync(path.join(__dirname, 'images', 'ibis.png')).toString('base64');
const IBIS_IMG_W = 260;
const IBIS_IMG_H = Math.round(260 * (290 / 315));
const IBIS_X = 70;
const IBIS_BOTTOM_Y = 790; // 留在联系方式那条分隔线（y=800）上面一点
const IBIS_Y = IBIS_BOTTOM_Y - IBIS_IMG_H;

// 走 resvg（Rust 写的 SVG 渲染器）而不是 sharp 自带的那套——踩过两个坑才换过来的：
// 1) <text>+@font-face data URI 在 Vercel 的 Linux 环境下 librsvg 不认，文字直接消失；
// 2) 改成手动把文字转矢量路径（opentype.js）之后，这个字体文件的 GSUB 表有 opentype.js
//    不支持的 lookup，轻则崩溃重则把后半句文字/个别字母渲染没了（比如 "d" "Bird" 这种）。
// resvg 自带成熟的文字排版（rustybuzz），直接把字体文件路径交给它，用回最简单的
// <text> 元素就行，这两个坑都不在了。
const FONT_REGULAR = path.join(__dirname, 'fonts', 'PlayfairDisplay.ttf');
const FONT_ITALIC = path.join(__dirname, 'fonts', 'PlayfairDisplay-Italic.ttf');

const W = 1400;
const H = 1000;

// 1st/2nd/3rd/4th... 英文序数词后缀
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

const COPY = {
  grad: {
    line1: (n) => `You are the ${ordinal(n)} certified grad today!`,
    line2: 'Happy graduation!! Squawk!',
  },
  non_grad: {
    line1: (n) => `You are the ${ordinal(n)} certified non-grad today!`,
    line2: 'Wish you and your grad mate have a great day!! Squawk!',
  },
};

// XML 转义，文案里理论上不会有特殊字符，但保险起见还是处理一下。
function esc(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 联系方式——现在证书是扫二维码直接下载到对方手机的，网页这边没有"图片下方"这个展示位了，
// 干脆直接写死画进证书图片里，简单不容易出错（用户的真实信息，不走配置）。
const CONTACT_LINE1 = 'Love this project? Check me out on LinkedIn!';
const CONTACT_LINE2 = 'linkedin.com/in/xinyue-feng-75117b81';
const CONTACT_LINE3 = 'Xinyue (Tim) Feng · f.xinyue098@gmail.com';
const DISCLAIMER = 'No photographic information is stored in this project.';

// 证书画 ibis + 正式文案 + 日期 + 联系方式。date 是调用方算好传进来的字符串，这里不处理时区。
function buildCertificateSVG({ type, counter, date }) {
  const copy = COPY[type] || COPY.non_grad;
  const line1 = esc(copy.line1(counter));
  const line2 = esc(copy.line2);
  const dateLine = esc(`— ${date} —`);

  return `
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fdf6e8"/>
      <stop offset="1" stop-color="#f8edd8"/>
    </linearGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#bg)"/>

  <!-- 装饰边框，外深金内浅金 -->
  <rect x="28" y="28" width="${W - 56}" height="${H - 56}" fill="none" stroke="#b8933f" stroke-width="6"/>
  <rect x="46" y="46" width="${W - 92}" height="${H - 92}" fill="none" stroke="#b8933f" stroke-width="1.5"/>

  <!-- 标题 -->
  <text x="${W / 2}" y="150" text-anchor="middle" font-family="Playfair Display"
        font-size="40" letter-spacing="10" fill="#2f2a22">CERTIFICATE OF GRADUATION STATUS</text>
  <path d="M ${W / 2 - 240} 182 h 200 M ${W / 2 + 40} 182 h 200" stroke="#b8933f" stroke-width="2"/>
  <path d="M ${W / 2 - 28} 182 l 14 -10 l 14 10 l -14 10 Z" fill="#b8933f"/>

  <!-- 正文 -->
  <text x="${W / 2}" y="420" text-anchor="middle" font-family="Playfair Display" font-size="58" fill="#1f1b14">${line1}</text>
  <text x="${W / 2}" y="482" text-anchor="middle" font-family="Playfair Display" font-style="italic" font-size="34" fill="#4a4330">${line2}</text>
  <text x="${W / 2}" y="534" text-anchor="middle" font-family="Playfair Display" font-size="24" fill="#8a7d5c">${dateLine}</text>

  <!-- 签名 -->
  <line x1="${W - 420}" y1="620" x2="${W - 120}" y2="620" stroke="#2f2a22" stroke-width="1"/>
  <text x="${W - 120}" y="652" text-anchor="end" font-family="Playfair Display" font-size="30" fill="#2f2a22">&#8212; UNSW Bin Bird</text>

  <!-- 吉祥物玩偶照片，放左下角压着边框，像个盖章；阴影保留，垫在图片下面 -->
  <ellipse cx="${IBIS_X + IBIS_IMG_W / 2}" cy="${IBIS_BOTTOM_Y - 6}" rx="${IBIS_IMG_W * 0.4}" ry="9" fill="#000000" opacity="0.1"/>
  <image x="${IBIS_X}" y="${IBIS_Y}" width="${IBIS_IMG_W}" height="${IBIS_IMG_H}" href="data:image/png;base64,${IBIS_B64}"/>

  <!-- 联系方式 -->
  <line x1="360" y1="800" x2="${W - 120}" y2="800" stroke="#b8933f" stroke-width="1"/>
  <text x="${W / 2}" y="838" text-anchor="middle" font-family="Playfair Display" font-size="24" fill="#2f2a22">${esc(CONTACT_LINE1)}</text>
  <text x="${W / 2}" y="870" text-anchor="middle" font-family="Playfair Display" font-size="22" fill="#4a4330">${esc(CONTACT_LINE2)}</text>
  <text x="${W / 2}" y="900" text-anchor="middle" font-family="Playfair Display" font-size="20" fill="#4a4330">${esc(CONTACT_LINE3)}</text>
  <text x="${W / 2}" y="930" text-anchor="middle" font-family="Playfair Display" font-size="16" fill="#a79a78">${esc(DISCLAIMER)}</text>
</svg>`;
}

async function renderCertificatePNG(opts) {
  const svg = buildCertificateSVG(opts);
  const resvg = new Resvg(svg, {
    font: {
      fontFiles: [FONT_REGULAR, FONT_ITALIC],
      loadSystemFonts: false,
      defaultFontFamily: 'Playfair Display',
    },
  });
  return resvg.render().asPng();
}

module.exports = { buildCertificateSVG, renderCertificatePNG, ordinal };
