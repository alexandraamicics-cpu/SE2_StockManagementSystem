const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const path = require('path');
const { getDatabaseConfig } = require('./config/dbConfig');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const { config } = getDatabaseConfig();

const pool = mysql.createPool({
  host: config.host, ssl: config.ssl,
  user: config.user,
  password: config.password,
  database: config.database,
  port: config.port,
  waitForConnections: true,
  connectionLimit: process.env.VERCEL ? 3 : 10,
  queueLimit: 0
});

module.exports = pool;
