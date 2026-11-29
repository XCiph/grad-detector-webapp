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

// contact = { name, email, linkedin }
function buildCertificateSVG({ type, counter, contact }) {
  const copy = COPY[type] || COPY.non_grad;
  const line1 = esc(copy.line1(counter));
  const line2 = esc(copy.line2);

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
  <text x="${W / 2}" y="430" text-anchor="middle" class="serif" font-size="58" fill="#1f1b14">${line1}</text>
  <text x="${W / 2}" y="492" text-anchor="middle" class="serif" font-style="italic" font-size="34" fill="#4a4330">${line2}</text>

  <!-- 签名 -->
  <line x1="${W - 420}" y1="580" x2="${W - 120}" y2="580" stroke="#2f2a22" stroke-width="1"/>
  <text x="${W - 120}" y="612" text-anchor="end" class="serif" font-size="30" fill="#2f2a22">&#8212; UNSW Bin Bird</text>

  <!-- 吉祥物，放左下角压着边框，像个盖章 -->
  <g transform="translate(90, 553) scale(1.15)">
    ${ibisSVG()}
  </g>

  <!-- 联系方式 footer -->
  <line x1="120" y1="864" x2="${W - 120}" y2="864" stroke="#b8933f" stroke-width="1"/>
  <text x="${W / 2}" y="898" text-anchor="middle" class="serif" font-size="24" fill="#2f2a22">Love this project? Check me out on LinkedIn!</text>
  <text x="${W / 2}" y="928" text-anchor="middle" class="serif" font-size="22" fill="#4a4330">${esc(contact.linkedin)}</text>
  <text x="${W / 2}" y="954" text-anchor="middle" class="serif" font-size="20" fill="#4a4330">${esc(contact.name)} &#183; ${esc(contact.email)}</text>
</svg>`;
}

async function renderCertificatePNG(opts) {
  const svg = buildCertificateSVG(opts);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { buildCertificateSVG, renderCertificatePNG, ordinal };
