const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { ibisSVG } = require('./ibis');

const FONT_B64 = fs.readFileSync(path.join(__dirname, 'fonts', 'PlayfairDisplay.ttf')).toString('base64');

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
    line2: 'Happy graduation.',
  },
  non_grad: {
    line1: (n) => `You are the ${ordinal(n)} certified non-grad today!`,
    line2: 'Wish you and your grad mate have a great day.',
  },
};

// XML 转义，文案/联系方式里理论上不会有特殊字符，但保险起见还是处理一下。
function esc(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 证书本身只画 ibis + 正式文案 + 日期，不含任何联系方式——联系方式作为纯文本放在网页上，
// 不进图片（用户明确要求两者分开）。date 是调用方算好传进来的字符串，这里不处理时区。
function buildCertificateSVG({ type, counter, date }) {
  const copy = COPY[type] || COPY.non_grad;
  const line1 = esc(copy.line1(counter));
  const line2 = esc(copy.line2);
  const dateLine = esc(`— ${date} —`);

  return `
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <style>
      @font-face {
        font-family: 'Certificate Serif';
        src: url(data:font/ttf;base64,${FONT_B64}) format('truetype');
      }
      .serif { font-family: 'Certificate Serif', 'Times New Roman', serif; }
    </style>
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
  <text x="${W / 2}" y="150" text-anchor="middle" class="serif"
        font-size="40" letter-spacing="10" fill="#2f2a22">CERTIFICATE OF GRADUATION STATUS</text>
  <path d="M ${W / 2 - 240} 182 h 200 M ${W / 2 + 40} 182 h 200" stroke="#b8933f" stroke-width="2"/>
  <path d="M ${W / 2 - 28} 182 l 14 -10 l 14 10 l -14 10 Z" fill="#b8933f"/>

  <!-- 正文 -->
  <text x="${W / 2}" y="420" text-anchor="middle" class="serif" font-size="58" fill="#1f1b14">${line1}</text>
  <text x="${W / 2}" y="482" text-anchor="middle" class="serif" font-style="italic" font-size="34" fill="#4a4330">${line2}</text>
  <text x="${W / 2}" y="534" text-anchor="middle" class="serif" font-size="24" fill="#8a7d5c">${dateLine}</text>

  <!-- 签名 -->
  <line x1="${W - 420}" y1="620" x2="${W - 120}" y2="620" stroke="#2f2a22" stroke-width="1"/>
  <text x="${W - 120}" y="652" text-anchor="end" class="serif" font-size="30" fill="#2f2a22">&#8212; UNSW Bin Bird</text>

  <!-- 吉祥物，放左下角压着边框，像个盖章 -->
  <g transform="translate(80, 565) scale(1.3)">
    ${ibisSVG()}
  </g>
</svg>`;
}

async function renderCertificatePNG(opts) {
  const svg = buildCertificateSVG(opts);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { buildCertificateSVG, renderCertificatePNG, ordinal };
