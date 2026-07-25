const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });

const { getDatabaseConfig, quoteIdentifier } = require('../config/dbConfig');

function formatDbError(err) {
  const code = err && (err.code || err.errno);
  if (code === 'ECONNREFUSED') {
    return 'ECONNREFUSED: MySQL is not running or is not accepting connections on the configured DB_HOST/DB_PORT.';
  }
  const nestedMessage = Array.isArray(err?.errors)
    ? err.errors.map((entry) => entry.message).filter(Boolean).join('; ')
    : '';
  const message = err && err.message ? err.message : (nestedMessage || 'Unknown database error');
  return code ? `${code}: ${message}` : message;
}

async function migrateDatabase() {
  const { config, dbName } = getDatabaseConfig({ includeDatabase: false });
  const conn = await mysql.createConnection(config);

  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS ${quoteIdentifier(dbName)}`);
    await conn.changeUser({ database: dbName });

    const schema = fs.readFileSync(path.resolve(process.cwd(), 'database', 'schema.sql'), 'utf8');
    await conn.query(schema);
    return { dbName };
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  migrateDatabase()
    .then(({ dbName }) => {
      console.log(`Database migrated: ${dbName}`);
    })
    .catch((err) => {
      console.error(`DB migration failed: ${formatDbError(err)}`);
      process.exit(1);
    });
}

module.exports = { migrateDatabase, formatDbError };
