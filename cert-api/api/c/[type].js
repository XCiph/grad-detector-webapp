// 短链接，专门给 ESP32 屏幕上的二维码用——二维码编的字符越少，在 128x64 的小屏幕上
// 物理尺寸才能画大一点，手机摄像头才扫得动。/c/g 和 /c/n 转一下跳到真正的证书接口，
// t 这个一次性 token 原样转发过去，让计数器只在第一次见到这个 token 时才 +1
// （防止同一个证书链接被重复打开——不管是本人手滑刷新，还是操作员自己点开测试——反复加计数）。
module.exports = (req, res) => {
  const type = req.query.type === 'g' ? 'grad' : 'non_grad';
  const token = req.query.t ? `&token=${encodeURIComponent(req.query.t)}` : '';
  res.writeHead(302, { Location: `/api/certificate?result=${type}${token}` });
  res.end();
};
