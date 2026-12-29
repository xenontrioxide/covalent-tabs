// An optional workspace path loads real CMake replies matching the projects and paths in fixture.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const Module = require('node:module');
const root = path.resolve(process.argv[2] || __dirname);
const fixture = process.argv[2] ? undefined : require('./fixture.cjs')(root);
const out = process.argv[3] || path.resolve(__dirname, '../out');
const uri = fsPath => ({ fsPath, path: fsPath, scheme: 'file', toString: () => fsPath });
const folder = { uri: uri(root) };
const manifest = require(path.join(out, '..', 'package.json'));
const commands = new Map(),
  storage = new Map(),
  options = new Map();
const listener = () => ({ dispose() {} });
let view, selection, closed, provider, opened, receive, data;
let terminalDirectory, clipboardText;
const vscode = {
  env: {
    clipboard: {
      async writeText(text) {
        clipboardText = text;
      }
    }
  },
  ViewColumn: { Beside: -2 },
  Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
  FileSystemError: class extends Error {},
  ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
  EventEmitter: class {
    handlers = [];
    event = f => {
      this.handlers.push(f);
      return listener();
    };
    fire() {
      for (const handler of this.handlers) {
        handler();
      }
    }
    dispose() {
      this.handlers = [];
    }
  },
  extensions: {
    all: [],
    getExtension: () => undefined
  },
  RelativePattern: class {},
  TabInputText: class {
    constructor(uri) {
      this.uri = uri;
    }
  },
  workspace: {
    fs: fixture
      ? {
          readFile: async file => Buffer.from(JSON.stringify(fixture[path.basename(file.fsPath)])),
          readDirectory: async () => Object.keys(fixture).map(name => [name, 1])
        }
      : {
          readFile: file => fs.readFile(file.fsPath),
          readDirectory: async folder => (await fs.readdir(folder.fsPath)).map(name => [name, 1])
        },
    textDocuments: [],
    workspaceFolders: [folder],
    getWorkspaceFolder: () => folder,
    getConfiguration: () => ({ get: (k, d) => options.get(k) ?? d }),
    createFileSystemWatcher: () => ({
      onDidCreate: listener,
      onDidDelete: listener,
      onDidChange: listener,
      dispose() {}
    }),
    onDidChangeWorkspaceFolders: listener,
    onDidChangeConfiguration: listener
  },
  commands: {
    executeCommand: (cmd, ...args) => {
      opened = { cmd, args };
    },
    registerCommand(id, handler) {
      commands.set(id, handler);
      return listener();
    }
  },
  window: {
    createTerminal: ({ cwd }) => ({
      show() {
        terminalDirectory = cwd.fsPath;
      }
    }),
    activeColorTheme: { kind: 2 },
    onDidChangeActiveColorTheme: listener,
    registerWebviewViewProvider(id, value) {
      assert.equal(id, 'covalentTabs.open');
      provider = value;
      return listener();
    },
    showQuickPick: async items => items.find(i => i.label === selection),
    tabGroups: {
      onDidChangeTabs: listener,
      onDidChangeTabGroups: listener,
      close: t => {
        closed = t;
      }
    }
  }
};
const tabs = [
  'CMakeLists.txt',
  'metrics/CMakeLists.txt',
  'metrics/src/version.cpp',
  'metrics/include/metrics/version.hpp',
  'metrics/src/statistics.cpp',
  'metrics/src/report.cpp',
  'metrics/cli/main.cpp',
  'metrics/tests/main.cpp',
  'hello.py',
  'metrics/include/metrics/statistics.hpp'
].map(file => ({
  label: path.basename(file),
  isPinned: false,
  group: { viewColumn: 1 },
  input: new vscode.TabInputText(uri(path.join(root, file)))
}));
vscode.window.tabGroups.all = [{ tabs }];

const originalLoad = Module._load;
Module._load = function (id, ...args) {
  return id === 'vscode' ? vscode : originalLoad.call(this, id, ...args);
};
let extension;
try {
  extension = require(path.join(out, 'extension.js'));
} finally {
  Module._load = originalLoad;
}

const ctx = {
  extensionUri: uri(path.dirname(out)),
  extension: { packageJSON: manifest },
  subscriptions: [],
  workspaceState: {
    get: (key, fallback) => storage.get(key) ?? fallback,
    update: async (key, value) => storage.set(key, value)
  }
};
const groups = () => new Map(data.groups.map(group => [group.label, group]));
const colors = () => data.groups.map(group => group.color);
const run = id => commands.get('covalentTabs.' + id)();
const version = name =>
  groups()
    .get(name)
    .files.find(file => file.label === 'version.cpp');

async function activate() {
  for (const subscription of ctx.subscriptions.splice(0)) {
    subscription.dispose();
  }
  extension.activate(ctx);
  const webview = {
    cspSource: 'https://example.invalid',
    asWebviewUri: file => file,
    onDidReceiveMessage: fn => {
      receive = fn;
      return listener();
    },
    postMessage: async model => {
      data = model;
      return true;
    }
  };
  view = { webview, visible: true, onDidChangeVisibility: listener, onDidDispose: listener };
  provider.resolveWebviewView(view);
  await run('refresh');
  await receive({ action: 'ready' });
}

async function test() {
  await activate();
  const g = groups();
  const { webview } = view;
  assert.equal(view.badge.value, tabs.length);
  assert(webview.html.includes('tabs.js') && webview.html.includes('tabs.css'));
  assert(!webview.html.includes('version.cpp'));
  tabs[6].group.isActive = true;
  tabs[6].isActive = true;
  await receive({ action: 'ready' });
  const cli = data.groups.find(group => group.label === 'metrics_cli');
  assert.equal(cli.parent, 'Metrics');
  assert.equal(cli.files.length, 3);
  assert(cli.files.find(f => f.label === 'main.cpp').active);
  const copies = data.groups.flatMap(g => g.files).filter(f => f.label === 'version.hpp');
  assert.equal(copies.length, 2);
  assert(copies.every(file => file.count === 2));
  assert.equal(copies[0].color, copies[1].color);
  assert.match(copies[0].color, /^#[0-9a-f]{6}$/);
  await receive({ action: 'open', key: 'not-a-real-row' });
  assert.equal(opened, undefined);
  const openToSide = commands.get('covalentTabs.openToSide');
  await openToSide({ covalentTabsFileKey: 'stale' });
  assert.equal(opened, undefined);
  const reveal = commands.get('covalentTabs.revealInExplorer');
  await reveal({ covalentTabsFileKey: 'stale' });
  assert.equal(opened, undefined);
  const testMain = g.get('metrics_tests').files.find(file => file.label === 'main.cpp');
  await reveal({ covalentTabsFileKey: testMain.key });
  assert.equal(opened.cmd, 'revealInExplorer');
  assert.deepEqual(opened.args, [tabs[7].input.uri]);
  const openFolder = commands.get('covalentTabs.openContainingFolder');
  await openFolder({ covalentTabsFileKey: testMain.key });
  assert.equal(opened.cmd, 'revealFileInOS');
  assert.deepEqual(opened.args, [tabs[7].input.uri]);
  const openTerminal = commands.get('covalentTabs.openTerminal');
  await openTerminal({ covalentTabsFileKey: 'stale' });
  assert.equal(terminalDirectory, undefined);
  await openTerminal({ covalentTabsFileKey: testMain.key });
  assert.equal(terminalDirectory, path.join(root, 'metrics', 'tests'));
  const copyFileName = commands.get('covalentTabs.copyFileName');
  await copyFileName({ covalentTabsFileKey: 'stale' });
  assert.equal(clipboardText, undefined);
  tabs[3].isDirty = true;
  await receive({ action: 'ready' });
  await copyFileName({ covalentTabsFileKey: copies[1].key });
  assert.equal(clipboardText, 'version.hpp');
  const copyPath = commands.get('covalentTabs.copyPath');
  await copyPath({ covalentTabsFileKey: 'stale' });
  assert.equal(clipboardText, 'version.hpp');
  await copyPath({ covalentTabsFileKey: testMain.key });
  assert.equal(clipboardText, path.join(root, 'metrics', 'tests', 'main.cpp'));
  tabs[3].isDirty = false;
  await openToSide({ covalentTabsFileKey: copies[1].key });
  assert.equal(opened.cmd, 'vscode.open');
  assert.equal(opened.args[0], tabs[3].input.uri);
  assert.equal(opened.args[1].viewColumn, vscode.ViewColumn.Beside);
  await receive({ action: 'open', key: copies[0].key });
  assert.equal(opened.args[1].viewColumn, tabs[3].group.viewColumn);
  assert.equal(opened.args[0], tabs[3].input.uri);
  const closeFromMenu = (action, file) =>
    commands.get('covalentTabs.' + action)({ covalentTabsFileKey: file.key });
  await closeFromMenu('close', testMain);
  assert.equal(closed, tabs[7]);
  await closeFromMenu('closeOthers', version('metrics_tests'));
  assert.deepEqual(closed, [tabs[7]]);
  closed = undefined;
  await closeFromMenu('closeBelow', testMain);
  assert.equal(closed, undefined);
  const [source, header] = groups().get('Statistics').files;
  await closeFromMenu('closeAbove', header);
  assert.deepEqual(closed, [tabs[4]]);
  await closeFromMenu('closeBelow', source);
  assert.deepEqual(closed, [tabs[9]]);
  closed = undefined;
  tabs[9].isPinned = true;
  await closeFromMenu('closeOthers', source);
  assert.equal(closed, undefined);
  const folderAction = (action, name) =>
    commands.get('covalentTabs.' + action)({
      webviewSection: 'folder',
      covalentTabsGroupId: groups().get(name).id
    });
  const metrics = path.join(root, 'metrics');
  assert.equal(cli.hasDirectory, true);
  assert.equal(g.get('Miscellaneous').hasDirectory, false);
  await folderAction('revealInExplorer', 'Metrics');
  assert.equal(opened.cmd, 'revealInExplorer');
  assert.equal(opened.args[0].fsPath, metrics);
  await folderAction('openContainingFolder', 'metrics_tests');
  assert.equal(opened.cmd, 'revealFileInOS');
  assert.equal(opened.args[0].fsPath, path.join(metrics, 'CMakeLists.txt'));
  await folderAction('openTerminal', 'metrics_cli');
  assert.equal(terminalDirectory, metrics);
  terminalDirectory = undefined;
  await folderAction('openTerminal', 'Miscellaneous');
  assert.equal(terminalDirectory, undefined);
  await commands.get('covalentTabs.closeOtherTargets')({
    webviewSection: 'file',
    covalentTabsGroupId: cli.id
  });
  assert.equal(closed, undefined);
  await commands.get('covalentTabs.pinTab')({ covalentTabsFileKey: testMain.key });
  assert.deepEqual(opened, { cmd: 'workbench.action.pinEditor', args: [tabs[7].input.uri] });
  tabs[7].isPinned = true;
  await folderAction('pinTarget', 'metrics_tests');
  await activate();
  assert.equal(data.groups[0].label, 'metrics_tests');
  assert.equal(data.groups[0].pinned, true);
  assert.equal(data.groups.at(-1).label, 'Miscellaneous');
  assert.equal(version('metrics_tests').pinned, false);
  assert.equal(data.groups[0].files.find(file => file.key === testMain.key).pinned, true);
  await folderAction('closeAllInTarget', 'metrics_tests');
  assert.equal(closed, undefined);
  await folderAction('closeAll', 'Miscellaneous');
  assert.ok(!closed.includes(tabs[7]));
  assert.ok(!closed.includes(tabs[2]) && !closed.includes(tabs[3]));
  assert.ok(closed.includes(tabs[6]));
  await receive({ action: 'unpinTarget', key: data.groups[0].id });
  assert.equal(groups().get('metrics_tests').pinned, false);
  await folderAction('pinTarget', 'metrics_tests');
  await folderAction('unpinTarget', 'metrics_tests');
  assert.equal(groups().get('metrics_tests').pinned, false);
  await closeFromMenu('closeAll', source);
  assert.ok(closed.includes(tabs[2]) && !closed.includes(tabs[7]));
  await receive({ action: 'unpinTab', key: testMain.key });
  assert.deepEqual(opened, { cmd: 'workbench.action.unpinEditor', args: [tabs[7].input.uri] });
  opened = undefined;
  await commands.get('covalentTabs.unpinTab')({ covalentTabsFileKey: testMain.key });
  assert.deepEqual(opened, { cmd: 'workbench.action.unpinEditor', args: [tabs[7].input.uri] });
  tabs[7].isPinned = false;
  closed = undefined;
  await receive({ action: 'ready' });
  const model = data;
  const ids = model.groups.map(group => group.id);
  for (const [action, expanded, folderIds] of [
    ['expand', true, [cli.id]],
    ['collapse', false, [cli.id]],
    ['expandAll', true, ids],
    ['collapseAll', false, ids],
    ['collapseOthers', false, ids.filter(id => id !== cli.id)]
  ]) {
    await folderAction(action, 'metrics_cli');
    assert.deepEqual(data, { folderIds, expanded });
    data = model;
  }
  assert.equal(closed, undefined);
  await folderAction('closeAllInTarget', 'Statistics');
  assert.deepEqual(closed, [tabs[4]]);
  tabs[9].isPinned = false;
  tabs[4].isDirty = true;
  await folderAction('closeAllInTarget', 'metrics_tests');
  assert.deepEqual(closed, [tabs[7]]);
  tabs[5].isPinned = true;
  await folderAction('closeOtherTargets', 'metrics_tests');
  assert.deepEqual(
    new Set(closed),
    new Set([tabs[0], tabs[1], tabs[4], tabs[6], tabs[8], tabs[9]])
  );
  await folderAction('closeOtherTargets', 'Statistics');
  assert.equal(closed.filter(tab => tab === tabs[2]).length, 1);
  const extra = { label: 'Untitled' };
  vscode.window.tabGroups.all.push({ tabs: [extra] });
  await closeFromMenu('closeAll', source);
  assert.deepEqual(closed, [...tabs.filter(tab => !tab.isPinned), extra]);
  vscode.window.tabGroups.all.pop();
  tabs[5].isPinned = false;
  tabs[4].isDirty = false;
  await receive({ action: 'close', key: copies[1].key });
  assert.equal(closed, tabs[3]);
  console.log('PASS file bars sidebar, active row, shared color, open and close');
  console.log(
    [...g].map(([name, h]) => name + ' [' + h.files.map(r => r.label).join(', ') + ']').join('\n')
  );
  assert.equal(
    manifest.contributes.configuration.properties['covalentTabs.multipleTargets'].default,
    'all'
  );
  assert.equal(g.get('Metrics').files.length, 1);
  assert.equal(g.get('metrics_cli').files.length, 3);
  assert.equal(g.get('metrics_tests').files.length, 3);
  const { mix } = require(path.join(out, 'sharedColors.js'));
  assert.equal(mix(['#ff0000', '#0000ff']), '#bc00bc');
  assert.equal(mix(['#000000', '#ffffff']), '#bcbcbc');
  assert.equal(mix(['#ff0000', '#00ff00', '#0000ff']), '#9c9c9c');
  assert.throws(() => mix(['#ff00XX']));
  const targets = ['metrics_cli', 'metrics_tests'];
  const expected = () => mix(targets.map(name => groups().get(name).color));
  for (const name of targets) {
    assert.equal(g.get(name).parent, 'Metrics');
    assert.equal(version(name).color, expected());
    assert.match(version(name).title, /metrics_cli/);
  }

  const palette = manifest.contributes.colors;
  const tokens = targets.map(
    name => palette.find(entry => entry.defaults.dark.toLowerCase() === g.get(name).color).id
  );
  vscode.window.activeColorTheme.kind = vscode.ColorThemeKind.Light;
  await receive({ action: 'ready' });
  assert.equal(version('metrics_cli').color, expected());
  options.set('colorCustomizations', { [tokens[0]]: '#ff0000', [tokens[1]]: '#0000ff' });
  await receive({ action: 'ready' });
  assert.equal(version('metrics_cli').color, '#bc00bc');
  options.set('mixColors', false);
  await receive({ action: 'ready' });
  for (const name of targets) {
    assert.equal(version(name).color, groups().get(name).color);
  }
  options.clear();
  vscode.window.activeColorTheme.kind = vscode.ColorThemeKind.Dark;
  await receive({ action: 'ready' });
  assert.equal(g.get('Hello').files[0].label, 'CMakeLists.txt');
  assert.equal(g.has('Shared'), false);
  assert.equal(g.get('Reporting').parent, 'Metrics');
  assert.equal(data.groups.at(-1).label, 'Miscellaneous');
  assert.equal(new Set(colors()).size, g.size);
  const saved = colors();
  await run('refresh');
  assert.deepEqual(colors(), saved);
  selection = 'metrics_tests';
  await receive({ action: 'choose', key: version('metrics_cli').key });
  await activate();
  assert.deepEqual(colors(), saved);
  assert(version('metrics_tests'));
  assert(!version('metrics_cli'));
  selection = 'Use workspace setting';
  await receive({ action: 'choose', key: version('metrics_tests').key });
  options.set('multipleTargets', 'project');
  await run('refresh');
  assert.equal(groups().get('Metrics').files.length, 3);
  options.set('multipleTargets', 'all');
  await run('refresh');
  for (const name of targets) {
    await receive({ action: 'close', key: version(name).key });
    assert.equal(closed, tabs[2]);
  }
  const { loadSeti } = require(path.join(out, 'seti.js'));
  const { placement, readCMakeIndex } = require(path.join(out, 'cmake.js'));
  if (fixture) {
    const config = fixture['model.json'].configurations[0];
    for (const entry of [config.directories[0], config.targets[0]]) {
      const previous = entry.projectIndex;
      entry.projectIndex = 99;
      await assert.rejects(readCMakeIndex(folder.uri, 'Debug'), /Invalid CMake project/);
      entry.projectIndex = previous;
    }
    const original = fixture['metrics_tests.json'];
    for (const malformed of [{}, { type: 'EXECUTABLE' }, { ...original, sources: [{}] }]) {
      fixture['metrics_tests.json'] = malformed;
      await assert.rejects(readCMakeIndex(folder.uri, 'Debug'), /Invalid CMake/);
    }
    const warn = console.warn;
    try {
      console.warn = () => {};
      await run('refresh');
      assert(version('metrics_tests'));
    } finally {
      console.warn = warn;
      fixture['metrics_tests.json'] = original;
    }
    const readFile = vscode.workspace.fs.readFile;
    vscode.workspace.fs.readFile = async () => {
      throw Object.assign(new vscode.FileSystemError(), { code: 'FileNotFound' });
    };
    await run('refresh');
    assert(version('metrics_tests'));
    vscode.workspace.fs.readFile = readFile;
    config.targets.find(target => target.name === 'Reporting').name = 'renamed';
    await run('refresh');
    assert(groups().has('renamed'));
    console.log('PASS malformed CMake project references and interrupted refresh recovery');

    const languages = [
      { id: 'cpp', extensions: ['.cpp'] },
      { id: 'python', extensions: ['.py'] },
      { id: 'rust', extensions: ['.rs'] }
    ];
    vscode.extensions.all = [{ packageJSON: { contributes: { languages } } }];
    const theme = { fileNames: {}, fileExtensions: {}, languageIds: {}, iconDefinitions: {} };
    for (const { id } of languages) {
      theme.languageIds[id] = id;
      theme.iconDefinitions[id] = { fontCharacter: '\\E001', fontColor: id };
    }
    fixture['vs-seti-icon-theme.json'] = theme;
    const lookup = await loadSeti(folder.uri);
    for (const { id, extensions } of languages) {
      assert.equal(lookup('main' + extensions[0], undefined).color, id);
    }
    assert.equal(lookup('main.py', 'cpp').color, 'cpp');
    console.log('PASS Seti language icons for restored tabs and explicit language overrides');
  }

  const owners = [
    { id: 'a', project: { id: 'one' } },
    { id: 'b', project: { id: 'two' } }
  ];
  assert.deepEqual(placement(owners), owners);
  assert.deepEqual(placement(owners, 'b'), [owners[1]]);
  console.log(
    'PASS badge, grouping, themes, color blending, overrides, target selection and persistence'
  );
}
require('node:test')('CMake grouping and editor actions', test);

if (fixture) {
  require('node:test')(
    'workspace changes reload only the affected folder and cancel stale reads',
    { timeout: 5000 },
    async t => {
      const { CMakeProjects } = require(path.join(out, 'projects.js'));
      const projects = new CMakeProjects();
      const watchers = [];
      const workspace = vscode.workspace;
      const second = { uri: uri(path.join(root, 'other')) };
      const previous = workspace.workspaceFolders;
      t.after(() => {
        projects.dispose();
        workspace.workspaceFolders = previous;
      });
      workspace.workspaceFolders = [folder, second];
      t.mock.method(workspace, 'createFileSystemWatcher', () => ({
        onDidChange: handler => watchers.push(handler),
        onDidCreate: listener,
        onDidDelete: listener,
        dispose() {}
      }));
      const directories = t.mock.method(workspace.fs, 'readDirectory');
      const files = t.mock.method(workspace.fs, 'readFile');
      const updated = () => new Promise(resolve => projects.onDidChange(resolve));
      const initial = updated();
      projects.configure();
      await initial;
      assert.equal(directories.mock.callCount(), 2);
      const fullReadCount = files.mock.callCount();
      const refresh = updated();
      watchers[1]();
      watchers[1]();
      await refresh;
      assert.equal(directories.mock.callCount(), 3);
      assert.ok(directories.mock.calls[2].arguments[0].fsPath.startsWith(second.uri.fsPath));
      files.mock.resetCalls();
      await Promise.all([projects.reload(), projects.reload()]);
      assert.equal(files.mock.callCount(), fullReadCount);
    }
  );
}
