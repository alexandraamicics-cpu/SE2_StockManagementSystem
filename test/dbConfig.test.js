const test = require('node:test');
const assert = require('node:assert/strict');

const { validateDatabaseName, quoteIdentifier } = require('../backend/config/dbConfig');

test('accepts safe database names', () => {
  assert.equal(validateDatabaseName('stock_demo_2026'), 'stock_demo_2026');
  assert.equal(quoteIdentifier('stock_demo_2026'), '`stock_demo_2026`');
});

test('rejects unsafe database names', () => {
  assert.throws(() => validateDatabaseName('stock-db'), /DB_NAME/);
  assert.throws(() => validateDatabaseName('stock;DROP'), /DB_NAME/);
  assert.throws(() => validateDatabaseName('stock name'), /DB_NAME/);
});
