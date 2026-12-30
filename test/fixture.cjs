// CMake File API reply for a root project and a nested project with shared sources.
module.exports = function fixture(root) {
  const config = {
    name: 'Debug',
    projects: [{ name: 'Hello' }, { name: 'Metrics' }],
    directories: [
      { source: '.', projectIndex: 0 },
      { source: 'metrics', projectIndex: 1 }
    ],
    targets: []
  };
  const files = {
    'index-1.json': {
      objects: [{ kind: 'codemodel', version: { major: 2 }, jsonFile: 'model.json' }]
    },
    'model.json': { paths: { source: root }, configurations: [config] }
  };

  function target(name, projectIndex, paths) {
    const jsonFile = name + '.json';
    config.targets.push({ name, projectIndex, directoryIndex: projectIndex, jsonFile });
    files[jsonFile] = { type: 'EXECUTABLE', sources: paths.map(path => ({ path })) };
  }

  const shared = ['metrics/src/version.cpp', 'metrics/include/metrics/version.hpp'];
  target('hello', 0, ['hello.cpp']);
  target('Reporting', 1, ['metrics/src/report.cpp', 'metrics/include/metrics/report.hpp']);
  target('Statistics', 1, ['metrics/src/statistics.cpp', 'metrics/include/metrics/statistics.hpp']);
  target('metrics_cli', 1, ['metrics/cli/main.cpp', ...shared]);
  target('metrics_tests', 1, ['metrics/tests/main.cpp', ...shared]);
  return files;
};
