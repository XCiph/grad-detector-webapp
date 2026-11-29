// 用的是 Vercel Marketplace 里 "Redis"（官方 Redis，不是 Upstash）这个数据库，
// 只暴露标准 TCP 协议的 REDIS_URL，走 node-redis 连接，见 ./_lib/redis.js。
const { getRedis } = require('./_lib/redis');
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
    const redis = await getRedis();
    counter = await redis.incr(`cert_counter_${type}`);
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
