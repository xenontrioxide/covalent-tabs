import * as vscode from 'vscode';
import { Group, CMakeIndex, ownersFor, readCMakeIndex, resolveFile } from './cmake';

const reloadDelayMs = 200;

interface Build {
  directory: vscode.Uri;
  configuration: string;
  watcher: vscode.FileSystemWatcher;
  timer?: ReturnType<typeof setTimeout>;
  request?: AbortController;
  index?: CMakeIndex;
}

export class CMakeProjects implements vscode.Disposable {
  private readonly builds = new Map<string, Build>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  lookup(uri: vscode.Uri): Group[] {
    if (uri.scheme !== 'file') {
      return [];
    }
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const index = folder && this.builds.get(folder.uri.fsPath)?.index;
    return index ? ownersFor(index, uri) : [];
  }

  configure(): void {
    this.reset();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const settings = vscode.workspace.getConfiguration('covalentTabs', folder.uri);
      const directory = settings.get<string>('buildDirectory', 'build');
      if (!directory || folder.uri.scheme !== 'file') {
        continue;
      }
      const path = resolveFile(folder.uri, directory);
      const pattern = new vscode.RelativePattern(path, '.cmake/api/v1/reply/index-*.json');
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      const build: Build = {
        directory: path,
        configuration: settings.get<string>('configuration', ''),
        watcher
      };
      this.builds.set(folder.uri.fsPath, build);
      const schedule = () => {
        clearTimeout(build.timer);
        build.timer = setTimeout(() => this.requestReload([build]), reloadDelayMs);
      };
      watcher.onDidCreate(schedule);
      watcher.onDidChange(schedule);
      watcher.onDidDelete(schedule);
    }
    this.requestReload();
  }

  private requestReload(builds?: Build[]): void {
    this.reload(builds).catch((error: unknown) => {
      console.error('Covalent Tabs failed to refresh the sidebar', error);
    });
  }

  async reload(builds = [...this.builds.values()]): Promise<void> {
    const completed = await Promise.all(builds.map(build => this.load(build)));
    if (builds.length === 0 || completed.includes(true)) {
      this.changed.fire();
    }
  }

  private async load(build: Build): Promise<boolean> {
    clearTimeout(build.timer);
    build.request?.abort();
    const request = new AbortController();
    build.request = request;
    try {
      const index = await readCMakeIndex(build.directory, build.configuration, request.signal);
      if (!request.signal.aborted) {
        build.index = index;
      }
    } catch (error) {
      const missing = error instanceof vscode.FileSystemError && error.code === 'FileNotFound';
      if (!request.signal.aborted && !missing) {
        console.warn('Covalent Tabs: cannot read CMake metadata', build.directory.fsPath, error);
      }
    }
    return !request.signal.aborted;
  }

  private reset(): void {
    for (const build of this.builds.values()) {
      clearTimeout(build.timer);
      build.request?.abort();
      build.watcher.dispose();
    }
    this.builds.clear();
  }

  dispose(): void {
    this.reset();
    this.changed.dispose();
  }
}
