import * as vscode from 'vscode';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objects(value: unknown, field: string): JsonObject[] {
  if (!Array.isArray(value) || !value.every(isObject)) {
    throw new Error(`Invalid CMake ${field}`);
  }
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value) {
    throw new Error(`Invalid CMake ${field}`);
  }
  return value;
}

export interface Group {
  id: string;
  name: string;
  project?: Group;
  directory?: vscode.Uri;
}

export type CMakeIndex = Map<string, Group[]>;

const windows = vscode.Uri.file('/').fsPath === '\\';

export function resolveFile(base: vscode.Uri, path: string): vscode.Uri {
  const absolute = path.startsWith('/') || (windows && /^(?:[a-z]:[\\/]|\\\\)/i.test(path));
  if (absolute) {
    return vscode.Uri.file(path);
  }
  return vscode.Uri.joinPath(base, windows ? path.replaceAll('\\', '/') : path);
}

function fileKey(file: vscode.Uri): string {
  return windows ? file.fsPath.toLowerCase() : file.fsPath;
}

// CMake publishes the index last. Only follow filenames from that generation.
export async function readCMakeIndex(
  buildDir: vscode.Uri,
  configuration: string,
  signal?: AbortSignal
): Promise<CMakeIndex> {
  const reply = vscode.Uri.joinPath(buildDir, '.cmake', 'api', 'v1', 'reply');
  async function read(filename: unknown): Promise<JsonObject> {
    signal?.throwIfAborted();
    const file = text(filename, 'reply filename');
    if (!file.endsWith('.json') || /[\\/:]/.test(file)) {
      throw new Error('Invalid CMake reply filename');
    }
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(reply, file));
    signal?.throwIfAborted();
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isObject(data)) {
      throw new Error(`Invalid CMake reply: ${file}`);
    }
    return data;
  }

  const entries = await vscode.workspace.fs.readDirectory(reply);
  const latest = entries
    .map(([name]) => name)
    .filter(name => /^index-.*\.json$/.test(name))
    .sort()
    .pop();
  if (!latest) {
    throw vscode.FileSystemError.FileNotFound(reply);
  }

  const index = await read(latest);
  const ref = objects(index.objects, 'index objects').find(
    o => o.kind === 'codemodel' && isObject(o.version) && o.version.major === 2
  );
  if (!ref) {
    throw new Error('Missing CMake codemodel v2');
  }

  const model = await read(ref.jsonFile);
  const configurations = objects(model.configurations, 'configurations');
  const config = configuration
    ? configurations.find(c => c.name === configuration)
    : configurations[0];
  if (!config) {
    throw new Error(`Unknown CMake configuration: ${configuration}`);
  }

  // A subdirectory can inherit its parent project. Prefer the directory's owner
  // even when a target explicitly includes CMakeLists.txt among its sources.
  const files: CMakeIndex = new Map();
  const root = text(isObject(model.paths) && model.paths.source, 'source root');
  const directories = objects(config.directories, 'directories');
  const sourceRoot = vscode.Uri.file(root);
  const projects = objects(config.projects, 'projects').map(({ name }, i) => {
    const directory = directories.find(d => d.projectIndex === i)?.source;
    return {
      id: JSON.stringify([root, 'project', directory, name]),
      directory: typeof directory === 'string' ? resolveFile(sourceRoot, directory) : undefined,
      name: text(name, 'project name')
    };
  });
  function projectAt(index: unknown): Group {
    const project = typeof index === 'number' && projects[index];
    if (!Number.isInteger(index) || !project) {
      throw new Error(`Invalid CMake project index: ${index}`);
    }
    return project;
  }

  for (const dir of directories) {
    const key = fileKey(
      vscode.Uri.joinPath(
        resolveFile(sourceRoot, text(dir.source, 'directory source')),
        'CMakeLists.txt'
      )
    );
    files.set(key, [projectAt(dir.projectIndex)]);
  }

  for (const entry of objects(config.targets, 'targets')) {
    const target = await read(entry.jsonFile);
    if (text(target.type, 'target type') === 'UTILITY') {
      continue;
    }
    const project = projectAt(entry.projectIndex);
    const directory =
      typeof entry.directoryIndex === 'number'
        ? directories[entry.directoryIndex]?.source
        : undefined;
    const group = {
      directory: typeof directory === 'string' ? resolveFile(sourceRoot, directory) : undefined,
      id: JSON.stringify([project.id, 'target', entry.name]),
      name: text(entry.name, 'target name'),
      project
    };
    for (const source of objects(target.sources, 'target sources')) {
      const key = fileKey(resolveFile(sourceRoot, text(source.path, 'source path')));
      const owners = files.get(key);
      if (!owners) {
        files.set(key, [group]);
      } else if (owners[0]?.project && !owners.includes(group)) {
        owners.push(group);
      }
    }
  }
  return files;
}

export function ownersFor(index: CMakeIndex, file: vscode.Uri): Group[] {
  return index.get(fileKey(file)) ?? [];
}

export function placement(owners: Group[], choice?: string, repeat = true): Group[] {
  if (owners.length < 2) {
    return owners;
  }
  const selected = owners.find(owner => owner.id === choice);
  if (selected) {
    return [selected];
  }
  const parent = owners[0]?.project;
  if (!repeat && parent && owners.every(owner => owner.project?.id === parent.id)) {
    return [parent];
  }
  // No common project: show all legitimate locations instead of guessing.
  return owners;
}
