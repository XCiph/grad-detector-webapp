// 悉尼时区的"今天"，不管 Vercel 的服务器实际跑在哪个地区——证书上显示的日期、
// 以及 accuracy 统计按天分桶用的 key，都从这里来，保证是同一个"今天"。
function sydneyDateString() {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

// YYYY-MM-DD，给 Redis key 用。en-CA 理论上就是这个格式，但实测这台环境的 ICU 数据
// 给出来的是 MM/DD/YYYY，不同 Node/ICU 版本结果不一致，干脆自己拼年月日，不赌格式。
function sydneyDateKey() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Australia/Sydney',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

module.exports = { sydneyDateString, sydneyDateKey };
