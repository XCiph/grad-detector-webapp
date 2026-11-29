// 用的是 Vercel Marketplace 里 "Redis"（官方 Redis，不是 Upstash）这个数据库，
// 只暴露标准 TCP 协议的 REDIS_URL，走 node-redis 连接，见 ./_lib/redis.js。
const { getRedis } = require('./_lib/redis');
const { renderCertificatePNG } = require('./_lib/certificate');
const { sydneyDateString } = require('./_lib/date');

module.exports = async (req, res) => {
  // ESP32 页面和这个 API 不同源，没有这个头浏览器会拒绝读取返回的图片。
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const type = req.query.result === 'grad' ? 'grad' : 'non_grad';
  const token = req.query.token;

  let counter;
  let date;
  try {
    const redis = await getRedis();

    // 有 token 的话（正常走网页 Certificate 按钮 -> 二维码这条路都会带）：
    // 第一次见到这个 token 才真的 +1，之后不管是本人手滑刷新、还是操作员自己点开看一眼，
    // 重复打开同一个链接都只会拿到当初生成的那个号，不会重复计数。
    // date 也一起存起来，避免 token 在接近午夜生成、重新打开时跨天导致日期对不上。
    if (token) {
      const cached = await redis.get(`cert_token:${token}`);
      if (cached) {
        [counter, date] = cached.split('|');
        counter = parseInt(counter, 10);
      } else {
        date = sydneyDateString();
        counter = await redis.incr(`cert_counter_${type}`);
        // 一天过期就够了，token 只是防止同一次点击被重复计数，不需要长期占着存储。
        await redis.set(`cert_token:${token}`, `${counter}|${date}`, { EX: 60 * 60 * 24 });
      }
    } else {
      // 没带 token（比如直接手动访问这个接口测试）——没法去重，照旧每次都 +1。
      date = sydneyDateString();
      counter = await redis.incr(`cert_counter_${type}`);
    }
  } catch (e) {
    res.status(500).send('Counter store unavailable: ' + e.message);
    return;
  }

  try {
    const png = await renderCertificatePNG({ type, counter, date });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="grad-certificate-${type}-${counter}.png"`);
    res.status(200).send(png);
  } catch (e) {
    res.status(500).send('Failed to render certificate: ' + e.message);
  }
};
