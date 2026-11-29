const { getRedis } = require('./_lib/redis');
const { sydneyDateKey } = require('./_lib/date');

// 按天记录现场测试的"判对/判错"次数，grad/non_grad 分开记。按悉尼时区的日期分桶，
// 过了午夜自动从 0 开始，不需要手动重置——这是操作员自己用的功能，没做 admin token 保护，
// 最坏情况也就是数字被手滑点多了，不是能被破坏性利用的接口。
//
// GET /api/accuracy?type=grad|non_grad&verdict=correct|wrong  -> 记一次，返回当天最新计数
// GET /api/accuracy?action=view                                -> 查看当天四个计数
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const dateKey = sydneyDateKey();
  const keyFor = (type, verdict) => `accuracy:${dateKey}:${type}:${verdict}`;

  let redis;
  try {
    redis = await getRedis();
  } catch (e) {
    res.status(500).send('Counter store unavailable: ' + e.message);
    return;
  }

  if (req.query.action === 'view') {
    try {
      const [gradCorrect, gradWrong, nonGradCorrect, nonGradWrong] = await Promise.all([
        redis.get(keyFor('grad', 'correct')),
        redis.get(keyFor('grad', 'wrong')),
        redis.get(keyFor('non_grad', 'correct')),
        redis.get(keyFor('non_grad', 'wrong')),
      ]);
      res.status(200).json({
        date: dateKey,
        grad: { correct: parseInt(gradCorrect, 10) || 0, wrong: parseInt(gradWrong, 10) || 0 },
        non_grad: { correct: parseInt(nonGradCorrect, 10) || 0, wrong: parseInt(nonGradWrong, 10) || 0 },
      });
    } catch (e) {
      res.status(500).send('Failed: ' + e.message);
    }
    return;
  }

  const type = req.query.type === 'grad' ? 'grad' : 'non_grad';
  const verdict = req.query.verdict === 'correct' ? 'correct' : 'wrong';

  try {
    const count = await redis.incr(keyFor(type, verdict));
    res.status(200).json({ ok: true, date: dateKey, type, verdict, count });
  } catch (e) {
    res.status(500).send('Failed: ' + e.message);
  }
};
