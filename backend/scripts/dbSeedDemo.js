const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });

const { getDatabaseConfig } = require('../config/dbConfig');
const { formatDbError } = require('./dbMigrate');

async function seedDemoData() {
  const { config, dbName } = getDatabaseConfig();
  const conn = await mysql.createConnection(config);

  try {
    const seed = fs.readFileSync(path.resolve(process.cwd(), 'database', 'seed.sql'), 'utf8');
    await conn.query(seed);
    return { dbName };
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  seedDemoData()
    .then(({ dbName }) => {
      console.log(`Demo seed applied without deleting existing records: ${dbName}`);
    })
    .catch((err) => {
      console.error(`Demo seed failed: ${formatDbError(err)}`);
      process.exit(1);
    });
}

module.exports = { seedDemoData };
