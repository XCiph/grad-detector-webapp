// Vercel 原生的 "KV" 产品已经下线，现在走 Marketplace 的 Upstash 集成，SDK 也从
// @vercel/kv 换成了 @upstash/redis。Redis.fromEnv() 默认读 UPSTASH_REDIS_REST_URL /
// UPSTASH_REDIS_REST_TOKEN 这两个环境变量——连好 Upstash 集成后 Vercel 会自动注入，不用手填。
const { Redis } = require('@upstash/redis');
const kv = Redis.fromEnv();
const { renderCertificatePNG } = require('./_lib/certificate');

// 悉尼时区的日期，不管 Vercel 的服务器实际跑在哪个地区。
function sydneyDateString() {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

module.exports = async (req, res) => {
  // ESP32 页面和这个 API 不同源，没有这个头浏览器会拒绝读取返回的图片。
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const type = req.query.result === 'grad' ? 'grad' : 'non_grad';

  let counter;
  try {
    // grad 和 non_grad 分开计数，各自独立累加。
    counter = await kv.incr(`cert_counter_${type}`);
  } catch (e) {
    res.status(500).send('Counter store unavailable: ' + e.message);
    return;
  }

  try {
    const png = await renderCertificatePNG({ type, counter, date: sydneyDateString() });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="grad-certificate-${type}-${counter}.png"`);
    res.status(200).send(png);
  } catch (e) {
    res.status(500).send('Failed to render certificate: ' + e.message);
  }
};
