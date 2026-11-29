const { createClient } = require('redis');

// Serverless 函数每次调用可能复用同一个"热"实例，也可能是全新的冷启动。
// 这里把连接缓存在模块级变量里：热启动直接复用，冷启动才重新连一次，
// 避免每次调用都新开一条 TCP 连接（免费版 Redis 只给 30 个并发连接）。
let clientPromise = null;

async function getRedis() {
  if (!clientPromise) {
    const client = createClient({ url: process.env.REDIS_URL });
    client.on('error', (err) => console.error('Redis Client Error', err));
    clientPromise = client.connect().then(() => client).catch((err) => {
      clientPromise = null; // 连接失败就清空，下次调用重新尝试，而不是一直复用一个失败的 promise
      throw err;
    });
  }
  return clientPromise;
}

module.exports = { getRedis };
