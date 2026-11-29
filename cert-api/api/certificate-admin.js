const { getRedis } = require('./_lib/redis');

// 重置/设置计数器的管理接口，grad 和 non_grad 是分开的两个计数器，每次调用必须指定 type。
// 需要在 Vercel 项目的环境变量里设 CERT_ADMIN_TOKEN（自己挑一个随机字符串），
// 调用方在 Authorization 头里带 "Bearer <token>"。网页端的 Settings 面板会调用这个接口。
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed');
    return;
  }

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!process.env.CERT_ADMIN_TOKEN || token !== process.env.CERT_ADMIN_TOKEN) {
    res.status(401).send('Unauthorized');
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body || {};

  if (body.type !== 'grad' && body.type !== 'non_grad') {
    res.status(400).send('Bad request: type must be "grad" or "non_grad"');
    return;
  }
  const key = `cert_counter_${body.type}`;

  try {
    const redis = await getRedis();
    if (body.action === 'reset') {
      await redis.set(key, '0');
    } else if (body.action === 'set' && Number.isFinite(body.value)) {
      await redis.set(key, String(Math.max(0, Math.floor(body.value))));
    } else {
      res.status(400).send('Bad request: action must be "reset", or "set" with a numeric value');
      return;
    }
    const current = await redis.get(key);
    res.status(200).json({ ok: true, type: body.type, counter: parseInt(current, 10) });
  } catch (e) {
    res.status(500).send('Failed: ' + e.message);
  }
};
