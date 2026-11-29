// 可爱悉尼垃圾桶鸟 (Australian white ibis / "bin chicken") 的手绘 SVG，side-profile 站姿。
// 导出一个函数，返回可以嵌进更大 SVG 里的 <g>...</g> 片段，默认画在 (0,0)~(220,260) 的框里，
// 用外层 <g transform="translate(...) scale(...)"> 摆放到证书上就行。
function ibisSVG() {
  return `
  <g id="ibis">
    <!-- 阴影 -->
    <ellipse cx="110" cy="248" rx="58" ry="10" fill="#000000" opacity="0.08"/>

    <!-- 腿 -->
    <path d="M 95 200 L 88 240" stroke="#4a4a4a" stroke-width="5" stroke-linecap="round"/>
    <path d="M 128 200 L 135 240" stroke="#4a4a4a" stroke-width="5" stroke-linecap="round"/>
    <path d="M 80 242 L 88 240 L 98 243" stroke="#4a4a4a" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M 126 243 L 135 240 L 145 242" stroke="#4a4a4a" stroke-width="4" stroke-linecap="round" fill="none"/>

    <!-- 身体 -->
    <ellipse cx="112" cy="165" rx="62" ry="50" fill="#ffffff" stroke="#e3dfd4" stroke-width="2"/>

    <!-- 折起的翅膀，翼尖一小撮黑色，是白鹮辨识度很高的特征 -->
    <path d="M 95 128 C 60 135, 52 175, 78 205 C 95 200, 108 175, 100 140 Z"
          fill="#f1efe8" stroke="#dcd7c8" stroke-width="2"/>
    <path d="M 68 188 C 64 198, 66 206, 76 210 C 82 206, 82 196, 78 188 C 74 185, 71 185, 68 188 Z"
          fill="#1a1a1a"/>

    <!-- 脖子，弯成 S 形 -->
    <path d="M 78 135 C 60 110, 58 85, 78 65 C 92 52, 98 48, 96 40"
          fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round"/>
    <path d="M 78 135 C 60 110, 58 85, 78 65 C 92 52, 98 48, 96 40"
          fill="none" stroke="#e3dfd4" stroke-width="26" stroke-linecap="round" opacity="0.35"
          stroke-dasharray="1 999"/>

    <!-- 头和光头部分（白鹮脖子以上是黑皮肤，没有羽毛） -->
    <ellipse cx="96" cy="36" rx="17" ry="15" fill="#1a1a1a"/>
    <path d="M 82 48 C 76 60, 78 72, 86 78" fill="none" stroke="#1a1a1a" stroke-width="12" stroke-linecap="round"/>

    <!-- 长长的向下弯的喙，这是最标志性的部分 -->
    <path d="M 108 34 C 128 32, 150 40, 162 62 C 166 70, 164 76, 158 76
             C 150 62, 134 48, 114 44 Z" fill="#2b2b2b"/>
    <path d="M 108 34 C 128 32, 150 40, 162 62" fill="none" stroke="#111111" stroke-width="1.5" opacity="0.4"/>

    <!-- 大眼睛，卖萌关键 -->
    <circle cx="100" cy="32" r="6.5" fill="#ffffff"/>
    <circle cx="101.5" cy="32" r="4" fill="#1a1a1a"/>
    <circle cx="103" cy="30" r="1.4" fill="#ffffff"/>

    <!-- 腮红 -->
    <ellipse cx="88" cy="40" rx="4" ry="2.6" fill="#ff9a8b" opacity="0.5"/>
  </g>`;
}

module.exports = { ibisSVG };
