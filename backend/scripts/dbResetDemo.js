const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });

const { getDatabaseConfig } = require('../config/dbConfig');
const { migrateDatabase, formatDbError } = require('./dbMigrate');
const { seedDemoData } = require('./dbSeedDemo');

function assertDemoDatabase(dbName) {
  const safeName = String(dbName || '').toLowerCase();
  if (!/(demo|test|sample|sandbox)/.test(safeName)) {
    throw new Error(`Refusing destructive reset for "${dbName}". Use a DB_NAME containing demo, test, sample, or sandbox.`);
  }
  if (process.env.DEMO_RESET_CONFIRM !== 'RESET_DEMO') {
    throw new Error('Set DEMO_RESET_CONFIRM=RESET_DEMO to run the destructive demo reset.');
  }
}

async function resetDemoDatabase() {
  const { config, dbName } = getDatabaseConfig();
  assertDemoDatabase(dbName);

  console.log(`Destructive demo reset target: ${dbName}`);
  const conn = await mysql.createConnection(config);
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query('DELETE FROM activity_log');
    await conn.query('DELETE FROM password_resets');
    await conn.query('DELETE FROM pairs');
    await conn.query('DELETE FROM items');
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    await conn.end();
  }

  await migrateDatabase();
  await seedDemoData();
  return { dbName };
}

if (require.main === module) {
  resetDemoDatabase()
    .then(({ dbName }) => {
      console.log(`Demo database reset complete: ${dbName}`);
    })
    .catch((err) => {
      console.error(`Demo reset failed: ${formatDbError(err)}`);
      process.exit(1);
    });
}

module.exports = { resetDemoDatabase };
