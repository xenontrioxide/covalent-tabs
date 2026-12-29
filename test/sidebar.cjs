// Exercise the packaged webview script without a running desktop workbench.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const dir = process.argv[2] || path.resolve(__dirname, '..');
const { icons } = require(path.join(dir, 'out', 'icons.js'));
const events = {},
  sent = [];
let state;
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.style = { setProperty: (key, value) => (this.style[key] = value) };
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  appendChild(child) {
    this.children.push(child);
  }
  replaceChildren(fragment) {
    this.children = fragment.children;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => {
      const matches =
        selector === child.tag || child.className.split(' ').includes(selector.slice(1));
      return [...(matches ? [child] : []), ...child.querySelectorAll(selector)];
    });
  }
}

const root = new Element('main');
const document = {
  activeElement: root,
  querySelector: () => root,
  createElement: tag => new Element(tag),
  createDocumentFragment: () => new Element('fragment'),
  addEventListener: (key, fn) => {
    events[key] = fn;
  }
};
const window = { addEventListener: document.addEventListener, scrollTo() {} };
const api = {
  getState: () => state,
  setState: data => {
    state = data;
  },
  postMessage: message => sent.push(message)
};
vm.runInNewContext(fs.readFileSync(path.join(dir, 'media/tabs.js'), 'utf8'), {
  document,
  window,
  HTMLElement: Element,
  acquireVsCodeApi: () => api
});
assert.equal(sent.pop().action, 'ready');

const group = {
  id: 'example',
  hasDirectory: true,
  isTarget: true,
  pinned: true,
  label: 'metrics_tests',
  parent: 'Metrics',
  files: ['a.cpp', 'version.hpp', '<b>.cpp'].map((label, i) => ({
    key: String(i),
    label,
    active: i === 1,
    pinned: i === 0,
    color: '#b558c1',
    count: i === 1 ? 2 : 1,
    icon: { text: String(i), color: '#88ccff' }
  }))
};
const render = showFileBars =>
  events.message({ data: { groups: [group], icons, showFileBars, mix: true } });
render(false);
assert.equal(root.className, '');
const heading = root.querySelectorAll('.heading')[0];
assert.equal(heading.children[0].className, 'folder');
const header = root.querySelectorAll('.header')[0];
assert.equal(heading.querySelectorAll('.pin').length, 0);
assert.equal(root.querySelectorAll('.open')[0].querySelectorAll('.pin').length, 0);
header.querySelectorAll('.pin')[0].onclick();
root.querySelectorAll('.file')[0].querySelectorAll('.pin')[0].onclick();
assert.deepEqual(
  sent.splice(0).map(item => [item.action, item.key]),
  [
    ['unpinTarget', group.id],
    ['unpinTab', group.files[0].key]
  ]
);
assert.equal(heading.attributes['aria-expanded'], 'true');
assert.equal(root.querySelectorAll('.file')[0].querySelectorAll('.pin').length, 1);
assert.equal(root.querySelectorAll('.file')[1].querySelectorAll('.pin').length, 0);
assert.deepEqual(JSON.parse(header.dataset.vscodeContext), {
  webviewSection: 'folder',
  covalentTabsGroupId: group.id,
  covalentTabsHasDirectory: true,
  covalentTabsIsTarget: true,
  covalentTabsPinned: true,
  covalentTabsExpanded: true
});
for (const [i, row] of root.querySelectorAll('.file').entries()) {
  assert.deepEqual(JSON.parse(row.dataset.vscodeContext), {
    webviewSection: 'file',
    covalentTabsGroupId: group.id,
    covalentTabsPinned: i === 0,
    covalentTabsFileKey: group.files[i].key
  });
  assert.equal(row.oncontextmenu, undefined);
}
assert.deepEqual(
  heading.children.slice(1, 4).map(c => c.textContent),
  ['metrics_tests', '(3)', 'Metrics']
);
assert.equal(root.querySelectorAll('.active')[0].style['--accent'], '#b558c1');
assert.equal(root.querySelectorAll('.name').at(-1).textContent, '<b>.cpp');
assert.deepEqual(
  root.querySelectorAll('.symbol').map(icon => icon.textContent),
  ['0', '1', '2']
);
root.querySelectorAll('.open')[1].onclick();
root.querySelectorAll('.owners')[0].onclick();
root.querySelectorAll('.close')[1].onclick();
assert.deepEqual(
  sent.map(x => x.action),
  ['open', 'choose', 'close']
);
root.querySelectorAll('.heading')[0].onclick();
render(true);
assert.equal(root.className, 'with-bars');
assert.equal(root.querySelectorAll('.files')[0].hidden, true);
assert.deepEqual(
  root.querySelectorAll('.symbol').map(icon => icon.textContent),
  ['0', '1', '2']
);
const other = { ...group, id: 'other' };
const renderBoth = () => events.message({ data: { groups: [group, other], icons, mix: true } });
renderBoth();
const expanded = () =>
  root.querySelectorAll('.header').map(item => {
    const context = JSON.parse(item.dataset.vscodeContext);
    assert.equal(
      item.querySelectorAll('.heading')[0].attributes['aria-expanded'],
      String(context.covalentTabsExpanded)
    );
    return context.covalentTabsExpanded;
  });
assert.deepEqual(expanded(), [false, true]);
events.message({ data: { folderIds: [group.id, other.id], expanded: true } });
assert.deepEqual(expanded(), [true, true]);
events.message({ data: { folderIds: [other.id], expanded: false } });
assert.deepEqual(expanded(), [true, false]);
assert.deepEqual([...state.collapsed], [other.id]);
renderBoth();
assert.deepEqual(expanded(), [true, false]);
console.log('PASS sidebar DOM order, active accent, collapse state, file icons and actions');
