const { kv } = require('@vercel/kv');
const { renderCertificatePNG } = require('./_lib/certificate');

// 联系方式从环境变量读，部署时在 Vercel 项目的 Settings -> Environment Variables 里设置：
// CERT_CONTACT_NAME / CERT_CONTACT_EMAIL / CERT_CONTACT_LINKEDIN
const CONTACT = {
  name: process.env.CERT_CONTACT_NAME || 'YOUR NAME',
  email: process.env.CERT_CONTACT_EMAIL || 'you@example.com',
  linkedin: process.env.CERT_CONTACT_LINKEDIN || 'linkedin.com/in/yourprofile',
};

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
    counter = await kv.incr('cert_counter');
  } catch (e) {
    res.status(500).send('Counter store unavailable: ' + e.message);
    return;
  }

  try {
    const png = await renderCertificatePNG({ type, counter, contact: CONTACT });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="grad-certificate-${counter}.png"`);
    res.status(200).send(png);
  } catch (e) {
    res.status(500).send('Failed to render certificate: ' + e.message);
  }
};
