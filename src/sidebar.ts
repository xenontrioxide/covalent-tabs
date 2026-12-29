import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { FileInfo, SidebarGroup, SidebarModel } from './model';
import { icons } from './icons';
import { loadSeti, setiDirectory } from './seti';

// Only the host knows the actual tabs. Messages never supply paths or commands.
export interface SidebarRow extends FileInfo {
  uri: vscode.Uri;
  tab: vscode.Tab;
  open: (column?: vscode.ViewColumn) => Thenable<unknown>;
  choose: () => Promise<void>;
}

export class Sidebar implements vscode.WebviewViewProvider {
  constructor(
    private root: vscode.Uri,
    private rows: () => SidebarGroup<SidebarRow>[],
    private change: vscode.Event<void>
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
    let displayedGroups: SidebarGroup<SidebarRow>[] = [];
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
      const groups = displayedGroups.map(group => ({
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
    const fileCommand = (id: string, run: (row: SidebarRow) => void | Thenable<unknown>) =>
      vscode.commands.registerCommand(id, (context?: { covalentTabsFileKey?: string }) => {
        const key = context?.covalentTabsFileKey;
        const row = key && actions.get(key);
        return row ? run(row) : undefined;
      });

    const closeRelated = (row: SidebarRow, select: (index: number, current: number) => boolean) => {
      const group = displayedGroups.find(group => group.files.includes(row));
      if (!group) {
        return;
      }
      const current = group.files.indexOf(row);
      const retained = new Set(
        displayedGroups
          .filter(other => other !== group)
          .flatMap(other => other.files.map(file => file.tab))
      );
      const tabs = group.files
        .filter(({ tab }, index) => select(index, current) && !tab.isPinned && !retained.has(tab))
        .map(file => file.tab);
      return tabs.length ? vscode.window.tabGroups.close(tabs) : undefined;
    };

    const listeners = [
      fileCommand('covalentTabs.openToSide', row => row.open(vscode.ViewColumn.Beside)),
      fileCommand('covalentTabs.revealInExplorer', row =>
        vscode.commands.executeCommand('revealInExplorer', row.uri)
      ),
      fileCommand('covalentTabs.openContainingFolder', row =>
        vscode.commands.executeCommand('revealFileInOS', row.uri)
      ),
      fileCommand('covalentTabs.openTerminal', row => {
        const cwd = vscode.Uri.joinPath(row.uri, '..');
        vscode.window.createTerminal({ cwd }).show();
      }),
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
        const row = actions.get(message?.key);
        if (!row) {
          return;
        }
        try {
          switch (message.action) {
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
