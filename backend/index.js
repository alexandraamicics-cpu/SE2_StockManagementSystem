const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const cors = require('cors');
const cookieParser = require('cookie-parser');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const authRoutes = require('./routes/auth');
const itemRoutes = require('./routes/items');
const pairRoutes = require('./routes/pairs');
const activityRoutes = require('./routes/activity');
const analyticsRoutes = require('./routes/analytics');
const settingsRoutes = require('./routes/settings');
const overviewRoutes = require('./routes/overview');
const { getDatabaseConfig } = require('./config/dbConfig');
const { migrateDatabase } = require('./scripts/dbMigrate');

const app = express();
const PORT = process.env.PORT || 4000;
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction) {
  app.set('trust proxy', 1);
}

const allowedOrigin = process.env.FRONTEND_ORIGIN || process.env.APP_BASE_URL || `http://127.0.0.1:${PORT}`;
app.use(cors({
  origin(origin, callback) {
    if (!origin || origin === allowedOrigin || (process.env.VERCEL_BRANCH_URL && origin === 'https://' + process.env.VERCEL_BRANCH_URL)) return callback(null, true);
    return callback(new Error('CORS origin not allowed'));
  },
  credentials: true
}));
app.use(express.json());
app.use(cookieParser());

app.use(express.static(path.join(process.cwd(), 'frontend')));
app.use('/images', express.static(path.join(process.cwd(), 'images')));

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

function configure() {
  let dbConfig;
  try {
    if (!process.env.SESSION_SECRET) {
      throw new Error('SESSION_SECRET is required. Check your .env file.');
    }

    dbConfig = getDatabaseConfig().config;

  } catch (err) {
    console.error(`Startup failed: ${err.message}`);
    throw err;
  }

  const sessionStore = new MySQLStore({ ...dbConfig, multipleStatements: false, createDatabaseTable: false, clearExpired: !process.env.VERCEL, connectionLimit: 2 });
  const cookieMaxAge = Number(process.env.SESSION_COOKIE_MAX_AGE_MS || 1000 * 60 * 60 * 8);

  app.use(session({
    name: 'sessid',
    secret: process.env.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      maxAge: cookieMaxAge,
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'strict' : 'lax'
    }
  }));

  app.use('/api/auth', authRoutes);
  app.use('/api/items', itemRoutes);
  app.use('/api/pairs', pairRoutes);
  app.use('/api/activity', activityRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/overview', overviewRoutes);
  app.use('/api/settings', settingsRoutes);

  app.get('/', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'frontend', 'index.html'));
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}

if (require.main === module) {
  migrateDatabase().then(() => {
    configure().listen(PORT, '127.0.0.1', () => console.log('Listening on http://127.0.0.1:' + PORT));
  }).catch(err => { console.error(err.message); process.exitCode = 1; });
} else {
  module.exports = configure();
}
