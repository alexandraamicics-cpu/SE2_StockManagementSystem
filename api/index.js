const required = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'SESSION_SECRET'];
module.exports = (req, res) => {
  if (required.some(name => !process.env[name])) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({error: 'Stock management database is not connected yet.'});
  }
  if (!process.env.APP_BASE_URL && process.env.VERCEL_URL) {
    process.env.APP_BASE_URL = 'https://' + process.env.VERCEL_URL;
  }
  return require('../backend/index')(req, res);
};
