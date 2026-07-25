const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadAppUtility(name) {
  const source = fs.readFileSync(path.resolve(__dirname, '../frontend/js/app.js'), 'utf8');
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`${name} not found`);

  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = bodyStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') depth -= 1;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end === -1) throw new Error(`${name} function body not closed`);

  const functionSource = source.slice(start, end);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${functionSource}; this.${name} = ${name};`, context);
  return context[name];
}

test('escapeHtml escapes dynamic text safely', () => {
  const escapeHtml = loadAppUtility('escapeHtml');
  assert.equal(
    escapeHtml('<img src=x onerror="xss()">'),
    '&lt;img src=x onerror=&quot;xss()&quot;&gt;'
  );
});

test('formatCsvField preserves commas, quotes, and line breaks', () => {
  const formatCsvField = loadAppUtility('formatCsvField');
  assert.equal(formatCsvField('Nike, "Sail"\nSize 8'), '"Nike, ""Sail""\nSize 8"');
});
