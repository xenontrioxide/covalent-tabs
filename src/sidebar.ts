import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { FolderUpdate, FileInfo, SidebarGroup, SidebarModel } from './model';
import { icons } from './icons';
import { loadSeti, setiDirectory } from './seti';

// Only the host knows the actual tabs. Messages never supply paths or commands.
export interface SidebarRow extends FileInfo {
  uri: vscode.Uri;
  tab: vscode.Tab;
  open: (column?: vscode.ViewColumn) => Thenable<unknown>;
  choose: () => Promise<void>;
}

export type HostGroup = SidebarGroup<SidebarRow> & { directory?: vscode.Uri };

interface MenuContext {
  webviewSection?: string;
  covalentTabsFileKey?: string;
  covalentTabsGroupId?: string;
}

type Action<T> = (item: T) => void | Thenable<unknown>;

async function setTabPinned(row: SidebarRow, pinned: boolean) {
  if (row.tab.isPinned === pinned) {
    return;
  }
  const command = pinned ? 'workbench.action.pinEditor' : 'workbench.action.unpinEditor';
  // A URI alone cannot identify a particular split editor.
  const matches = vscode.window.tabGroups.all
    .flatMap(group => group.tabs)
    .filter(tab => {
      const input = tab.input;
      return (
        input &&
        typeof input === 'object' &&
        'uri' in input &&
        String(input.uri) === row.uri.toString()
      );
    });
  if (!matches.includes(row.tab)) {
    return;
  }
  if (matches.length === 1) {
    await vscode.commands.executeCommand(command, row.uri);
    return;
  }
  await row.open();
  if (row.tab.isActive && row.tab.group.isActive) {
    await vscode.commands.executeCommand(command);
  }
}

export class Sidebar implements vscode.WebviewViewProvider {
  constructor(
    private root: vscode.Uri,
    private rows: () => HostGroup[],
    private change: vscode.Event<void>,
    private setTargetPinned: (id: string, pinned: boolean) => Promise<void>
  ) {}

  resolveWebviewView(view: vscode.WebviewView) {
    const web = view.webview;
    const media = vscode.Uri.joinPath(this.root, 'media');
    const setiRoot = setiDirectory();
    web.options = {
      enableScripts: true,
      localResourceRoots: setiRoot ? [media, setiRoot] : [media]
    };
    const font =
      setiRoot && web.asWebviewUri(vscode.Uri.joinPath(setiRoot, 'seti.woff')).toString();
    let lookup: Awaited<ReturnType<typeof loadSeti>> | undefined;
    const asset = (name: string) => web.asWebviewUri(vscode.Uri.joinPath(media, name));
    const actions = new Map<string, SidebarRow>();
    let displayedGroups: HostGroup[] = [];
    const updateBadge = () => {
      const count = vscode.window.tabGroups.all.reduce((sum, pane) => sum + pane.tabs.length, 0);
      if (count === 0) {
        view.badge = undefined;
        return;
      }
      const tooltip = count === 1 ? '1 open tab' : `${count} open tabs`;
      view.badge = { value: count, tooltip };
    };

    const render = () => {
      if (!view.visible) {
        return;
      }
      actions.clear();
      const config = vscode.workspace.getConfiguration('covalentTabs');
      const languages = new Map<string, string>();
      for (const doc of vscode.workspace.textDocuments) {
        languages.set(doc.uri.toString(), doc.languageId);
      }
      displayedGroups = this.rows();
      const groups = displayedGroups.map(({ directory, ...group }) => ({
        hasDirectory: !!directory,
        ...group,
        files: group.files.map(file => {
          actions.set(file.key, file);
          const { key, label, title, color, count, tab } = file;
          return {
            key,
            label,
            title,
            color,
            count,
            icon: lookup?.(file.uri.path, languages.get(file.uri.toString())),
            pinned: tab.isPinned,
            active: tab.isActive && tab.group.isActive
          };
        })
      }));
      const model: SidebarModel = {
        groups,
        icons,
        font,
        showFileBars: config.get('showFileBars', true),
        mix: config.get('mixColors', true)
      };
      web.postMessage(model).then(undefined, (error: unknown) => {
        console.error('Covalent Tabs failed to update the sidebar', error);
      });
    };
    updateBadge();
    const menuCommand = (id: string, file?: Action<SidebarRow>, folder?: Action<HostGroup>) =>
      vscode.commands.registerCommand(id, (context?: MenuContext) => {
        if (context?.webviewSection === 'folder') {
          const group = displayedGroups.find(item => item.id === context.covalentTabsGroupId);
          return group ? folder?.(group) : undefined;
        }
        const key = context?.covalentTabsFileKey;
        const row = key && actions.get(key);
        return row ? file?.(row) : undefined;
      });

    const fileCommand = (id: string, run: Action<SidebarRow>) => menuCommand(id, run);
    const folderCommand = (id: string, run: Action<HostGroup>) => menuCommand(id, undefined, run);
    const locationCommand = (id: string, file: Action<SidebarRow>, directory: Action<vscode.Uri>) =>
      menuCommand(id, file, group => (group.directory ? directory(group.directory) : undefined));
    const openTerminal = (cwd: vscode.Uri) => vscode.window.createTerminal({ cwd }).show();

    const closeUnpinned = (tabs: vscode.Tab[]) => {
      const protectedTabs = new Set(
        displayedGroups
          .filter(group => group.pinned)
          .flatMap(group => group.files.map(file => file.tab))
      );
      const unpinned = tabs.filter(tab => !tab.isPinned && !protectedTabs.has(tab));
      return unpinned.length ? vscode.window.tabGroups.close(unpinned) : undefined;
    };

    const closeAll = () => closeUnpinned(vscode.window.tabGroups.all.flatMap(group => group.tabs));
    const closeMatching = (select: (group: HostGroup, index: number) => boolean) => {
      const selected = new Set<vscode.Tab>();
      const retained = new Set<vscode.Tab>();
      for (const group of displayedGroups) {
        group.files.forEach(({ tab }, index) => {
          if (select(group, index)) {
            selected.add(tab);
          } else {
            retained.add(tab);
          }
        });
      }
      return closeUnpinned([...selected].filter(tab => !retained.has(tab)));
    };

    const closeRelated = (row: SidebarRow, select: (index: number, current: number) => boolean) => {
      const group = displayedGroups.find(group => group.files.includes(row));
      if (!group) {
        return;
      }
      const current = group.files.indexOf(row);
      return closeMatching((candidate, index) => candidate === group && select(index, current));
    };

    const setExpanded = (groups: HostGroup[], expanded: boolean) => {
      const update: FolderUpdate = { folderIds: groups.map(group => group.id), expanded };
      return web.postMessage(update);
    };

    const listeners = [
      fileCommand('covalentTabs.pinTab', row => setTabPinned(row, true)),
      fileCommand('covalentTabs.unpinTab', row => setTabPinned(row, false)),
      folderCommand('covalentTabs.pinTarget', group =>
        group.isTarget ? this.setTargetPinned(group.id, true) : undefined
      ),
      folderCommand('covalentTabs.unpinTarget', group =>
        group.isTarget ? this.setTargetPinned(group.id, false) : undefined
      ),
      folderCommand('covalentTabs.expand', group => setExpanded([group], true)),
      folderCommand('covalentTabs.collapse', group => setExpanded([group], false)),
      folderCommand('covalentTabs.expandAll', () => setExpanded(displayedGroups, true)),
      folderCommand('covalentTabs.collapseAll', () => setExpanded(displayedGroups, false)),
      folderCommand('covalentTabs.collapseOthers', group =>
        setExpanded(
          displayedGroups.filter(other => other !== group),
          false
        )
      ),
      fileCommand('covalentTabs.openToSide', row => row.open(vscode.ViewColumn.Beside)),
      locationCommand(
        'covalentTabs.revealInExplorer',
        row => vscode.commands.executeCommand('revealInExplorer', row.uri),
        directory => vscode.commands.executeCommand('revealInExplorer', directory)
      ),
      locationCommand(
        'covalentTabs.openContainingFolder',
        row => vscode.commands.executeCommand('revealFileInOS', row.uri),
        directory =>
          vscode.commands.executeCommand(
            'revealFileInOS',
            vscode.Uri.joinPath(directory, 'CMakeLists.txt')
          )
      ),
      locationCommand(
        'covalentTabs.openTerminal',
        row => openTerminal(vscode.Uri.joinPath(row.uri, '..')),
        openTerminal
      ),
      fileCommand('covalentTabs.copyFileName', row =>
        vscode.env.clipboard.writeText(basename(row.uri.fsPath))
      ),
      fileCommand('covalentTabs.copyPath', row => vscode.env.clipboard.writeText(row.uri.fsPath)),
      fileCommand('covalentTabs.close', row => vscode.window.tabGroups.close(row.tab)),
      fileCommand('covalentTabs.closeOthers', row =>
        closeRelated(row, (i, current) => i !== current)
      ),
      fileCommand('covalentTabs.closeAbove', row => closeRelated(row, (i, current) => i < current)),
      fileCommand('covalentTabs.closeBelow', row => closeRelated(row, (i, current) => i > current)),
      folderCommand('covalentTabs.closeAllInTarget', group =>
        closeMatching(candidate => candidate === group)
      ),
      folderCommand('covalentTabs.closeOtherTargets', group =>
        closeMatching(candidate => candidate !== group)
      ),
      menuCommand('covalentTabs.closeAll', closeAll, closeAll),
      this.change(() => {
        updateBadge();
        render();
      }),
      view.onDidChangeVisibility(render),
      web.onDidReceiveMessage(async message => {
        if (message?.action === 'ready') {
          render();
          return;
        }
        try {
          if (message?.action === 'unpinTarget') {
            const group = displayedGroups.find(item => item.id === message.key);
            if (group?.isTarget && group.pinned) {
              await this.setTargetPinned(group.id, false);
            }
            return;
          }
          const row = actions.get(message?.key);
          if (!row) {
            return;
          }
          switch (message.action) {
            case 'unpinTab':
              await setTabPinned(row, false);
              break;
            case 'open':
              await row.open();
              break;
            case 'close':
              await vscode.window.tabGroups.close(row.tab);
              break;
            case 'choose':
              if (row.count > 1) {
                await row.choose();
              }
              break;
          }
        } catch (error: unknown) {
          console.error('Covalent Tabs could not perform the file action', error);
        }
      })
    ];
    let disposed = false;
    view.onDidDispose(() => {
      disposed = true;
      listeners.forEach(d => d.dispose());
    });
    if (setiRoot) {
      loadSeti(setiRoot)
        .then(resolve => {
          if (disposed) {
            return;
          }
          lookup = resolve;
          render();
        })
        .catch((error: unknown) => {
          console.error('Covalent Tabs could not load the Seti icon mapping', error);
        });
    }
    web.html = `<!doctype html><html><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${web.cspSource}; font-src ${web.cspSource}; style-src ${web.cspSource}; script-src ${web.cspSource};">
      <link rel="stylesheet" href="${asset('tabs.css')}"></head>
      <body data-vscode-context='{"preventDefaultContextMenuItems":true}'>
        <main aria-label="Covalent Tabs"></main>
        <script src="${asset('tabs.js')}"></script>
      </body></html>`;
  }
}
