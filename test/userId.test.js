const test = require('node:test');
const assert = require('node:assert/strict');
const { generateUserId } = require('../backend/utils/userId');

test('first registration starts at 0001 when there are no matching users', async () => {
  assert.equal(await generateUserId({ query: async () => [[]] }), new Date().getFullYear() + '0001');
});

test('existing users advance the annual sequence', async () => {
  const year = new Date().getFullYear();
  assert.equal(await generateUserId({ query: async () => [[{maxId: year + '0009'}]] }), year + '0010');
});
