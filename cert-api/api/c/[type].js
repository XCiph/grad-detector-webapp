// 短链接，专门给 ESP32 屏幕上的二维码用——二维码编的字符越少，在 128x64 的小屏幕上
// 物理尺寸才能画大一点，手机摄像头才扫得动。/c/g 和 /c/n 转一下跳到真正的证书接口。
module.exports = (req, res) => {
  const type = req.query.type === 'g' ? 'grad' : 'non_grad';
  res.writeHead(302, { Location: `/api/certificate?result=${type}` });
  res.end();
};
