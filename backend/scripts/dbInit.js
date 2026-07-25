const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });
const { migrateDatabase } = require('./dbMigrate');

async function run() {
  const { dbName } = await migrateDatabase();
  console.log(`Database initialized: ${dbName}`);
}

run().catch(err => {
  console.error(`DB init failed: ${err.message}`);
  process.exit(1);
});
