const assert = require('node:assert/strict');
const path = require('node:path');
const out = process.argv[2] || path.resolve(__dirname, '../out');
const { Palette } = require(path.join(out, 'colors.js'));
const size = require(path.join(out, '../package.json')).contributes.colors.length;
let saved = [];
let writes = 0;
const state = {
  get: () => saved,
  async update(key, entries) {
    assert.equal(key, 'palette');
    saved = entries;
    writes++;
  }
};

const ids = Array.from({ length: size + 1 }, (_, index) => String(index));
const palette = new Palette(state, size);
const colors = () => ids.map(id => palette.token(id));
palette.assign(ids);
const first = colors();
assert.equal(new Set(first).size, size);
palette.assign(ids);
palette.assign([...ids].reverse());
assert.deepEqual(colors(), first);
assert.equal(writes, 1);

const restored = new Palette(state, size);
restored.assign(ids);
assert.deepEqual(
  ids.map(id => restored.token(id)),
  first
);
assert.equal(writes, 1);

// Remove a uniquely colored group so the duplicate color stays in use.
const removed = ids.find(
  id => first.indexOf(palette.token(id)) === first.lastIndexOf(palette.token(id))
);
assert.ok(removed);
const remaining = ids.filter(id => id !== removed);
palette.assign(remaining);
assert.deepEqual(colors(), first);
palette.assign(ids);
assert.deepEqual(colors(), first);
assert.equal(writes, 1);
console.log('PASS stable colors across capacity changes, reordering and restores');
