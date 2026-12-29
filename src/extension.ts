import * as vscode from 'vscode';
import { Group, placement } from './cmake';
import { SharedColors } from './sharedColors';
import { Sidebar, SidebarRow } from './sidebar';
import type { SidebarGroup } from './model';
import { Palette } from './colors';
import { icons } from './icons';
import { CMakeProjects } from './projects';

const miscellaneous: Group = { id: 'covalentTabs.miscellaneous', name: 'Miscellaneous' };

interface OpenFile {
  tab: vscode.Tab;
  uri: vscode.Uri;
  editor?: string;
}

interface FileRow extends OpenFile {
  group: Group;
  owners: Group[];
}

interface Header {
  group: Group;
  files: FileRow[];
}

function fileFromTab(tab: vscode.Tab): OpenFile | undefined {
  const { input } = tab;
  let editor: string | undefined;
  if (input instanceof vscode.TabInputText) {
    editor = undefined;
  } else if (input instanceof vscode.TabInputNotebook) {
    editor = input.notebookType;
  } else if (input instanceof vscode.TabInputCustom) {
    editor = input.viewType;
  } else {
    return undefined;
  }

  const { uri } = input;
  const isFile = uri.scheme === 'file' || uri.scheme === 'vscode-remote';
  if (!isFile && !vscode.workspace.getWorkspaceFolder(uri)) {
    return undefined;
  }
  return { tab, uri, editor };
}

function groupLabels(group: Group, mode: string) {
  const project = group.project?.name;
  return {
    label: project && mode === 'title' ? `${group.name}/${project}` : group.name,
    parent: mode === 'description' ? project : undefined
  };
}

function fileLabel(tab: vscode.Tab): string {
  return tab.isDirty ? `${icons.unsavedFile} ${tab.label}` : tab.label;
}

function fileTooltip({ uri, owners }: FileRow): string {
  return [uri.fsPath, ...owners.map(owner => owner.name)].join('\n');
}

function openFile({ tab, uri, editor }: FileRow, viewColumn = tab.group.viewColumn) {
  const options = { viewColumn };
  return editor
    ? vscode.commands.executeCommand('vscode.openWith', uri, editor, options)
    : vscode.commands.executeCommand('vscode.open', uri, options);
}

class CovalentTabs implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly palette: Palette;
  private readonly choices: Map<string, string>;
  private readonly pinnedTargets: Set<string>;
  private headers: Header[] = [];

  constructor(
    private readonly state: vscode.Memento,
    private readonly projects: CMakeProjects,
    private readonly colors: SharedColors
  ) {
    this.pinnedTargets = new Set(state.get<string[]>('pinnedTargets', []));
    this.palette = new Palette(state, colors.size);
    this.choices = new Map(state.get<[string, string][]>('owners', []));
  }

  dispose(): void {
    this.changed.dispose();
  }

  refresh(): void {
    const groups = new Map<string, Header>();
    const unmatched: Header = { group: miscellaneous, files: [] };
    const config = vscode.workspace.getConfiguration('covalentTabs');
    const showAllTargets = config.get<string>('multipleTargets', 'all') === 'all';
    const ownerIds = new Set<string>();

    const tabs = vscode.window.tabGroups.all.flatMap(pane => pane.tabs);
    for (const tab of tabs) {
      const file = fileFromTab(tab);
      if (!file) {
        continue;
      }

      const owners = this.projects.lookup(file.uri);
      if (owners.length === 0) {
        unmatched.files.push({ ...file, group: miscellaneous, owners });
        continue;
      }

      for (const owner of owners) {
        ownerIds.add(owner.id);
      }

      const choice = this.choices.get(file.uri.toString());
      for (const group of placement(owners, choice, showAllTargets)) {
        let header = groups.get(group.id);
        if (!header) {
          header = { group, files: [] };
          groups.set(group.id, header);
        }
        header.files.push({ ...file, group, owners });
      }
    }

    this.headers = Array.from(groups.values());
    this.headers.sort((left, right) => left.group.name.localeCompare(right.group.name));

    const paletteIds = new Set([...groups.keys(), ...ownerIds]);
    if (unmatched.files.length > 0) {
      this.headers.push(unmatched);
      paletteIds.add(miscellaneous.id);
    }

    for (const header of this.headers) {
      header.files.sort((left, right) => left.tab.label.localeCompare(right.tab.label));
    }
    this.palette.assign(Array.from(paletteIds));
    this.changed.fire();
  }

  async setTargetPinned(id: string, pinned: boolean): Promise<void> {
    if (pinned) {
      this.pinnedTargets.add(id);
    } else {
      this.pinnedTargets.delete(id);
    }
    this.changed.fire();
    await this.state.update('pinnedTargets', [...this.pinnedTargets]);
  }

  private accentTokens(row: FileRow, blend: boolean): string[] {
    const groups = blend && row.owners.length > 1 ? row.owners : [row.group];
    return groups.map(group => this.palette.token(group.id));
  }

  sidebarRows(): SidebarGroup<SidebarRow>[] {
    const config = vscode.workspace.getConfiguration('covalentTabs');
    const mode = config.get<string>('projectLabel', 'description');
    const blend = config.get('mixColors', true);
    const colorCache = new Map<string, string>();

    const sidebarFile = (row: FileRow): SidebarRow => {
      const { group, tab, uri, editor, owners } = row;
      const tokens = this.accentTokens(row, blend);
      const colorKey = tokens.join(',');
      let color = colorCache.get(colorKey);
      if (color === undefined) {
        color = this.colors.resolve(tokens);
        colorCache.set(colorKey, color);
      }

      return {
        key: JSON.stringify([group.id, uri.toString(), tab.group.viewColumn, editor]),
        label: fileLabel(tab),
        title: fileTooltip(row),
        tab,
        uri,
        color,
        count: owners.length,
        open: column => openFile(row, column),
        choose: () => this.choose(row)
      };
    };

    return this.headers
      .map(({ group, files }) => ({
        id: group.id,
        isTarget: !!group.project,
        pinned: this.pinnedTargets.has(group.id),
        color: this.colors.resolve([this.palette.token(group.id)]),
        ...groupLabels(group, mode),
        files: files.map(sidebarFile)
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }

  private async choose(row: FileRow): Promise<void> {
    const automatic = { label: 'Use workspace setting', id: '' };
    const items = row.owners.map(owner => ({
      label: owner.name,
      id: owner.id,
      description: owner.project?.name
    }));
    const pick = await vscode.window.showQuickPick([automatic, ...items], { title: row.tab.label });
    if (!pick) {
      return;
    }

    const key = row.uri.toString();
    if (pick.id) {
      this.choices.set(key, pick.id);
    } else {
      this.choices.delete(key);
    }

    try {
      await this.state.update('owners', Array.from(this.choices.entries()));
    } catch (error: unknown) {
      console.error('Covalent Tabs failed to save the target selection', error);
    }
    this.refresh();
  }
}

async function toggleFileBars(): Promise<void> {
  const config = vscode.workspace.getConfiguration('covalentTabs');
  const setting = config.inspect<boolean>('showFileBars');
  const target =
    setting?.workspaceValue === undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace;
  await config.update('showFileBars', !config.get('showFileBars', true), target);
}

export function activate(context: vscode.ExtensionContext): void {
  const projects = new CMakeProjects();
  const colors = new SharedColors(context);
  const tabs = new CovalentTabs(context.workspaceState, projects, colors);
  const refresh = () => tabs.refresh();
  context.subscriptions.push(
    projects,
    tabs,
    vscode.window.registerWebviewViewProvider(
      'covalentTabs.open',
      new Sidebar(
        context.extensionUri,
        () => tabs.sidebarRows(),
        tabs.onDidChange,
        (id, pinned) => tabs.setTargetPinned(id, pinned)
      )
    ),
    projects.onDidChange(refresh),
    vscode.window.onDidChangeActiveColorTheme(refresh),
    vscode.window.tabGroups.onDidChangeTabs(refresh),
    vscode.window.tabGroups.onDidChangeTabGroups(refresh),
    vscode.workspace.onDidChangeWorkspaceFolders(() => projects.configure()),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (
        event.affectsConfiguration('covalentTabs.buildDirectory') ||
        event.affectsConfiguration('covalentTabs.configuration')
      ) {
        projects.configure();
      } else if (
        event.affectsConfiguration('covalentTabs') ||
        event.affectsConfiguration('workbench.colorCustomizations')
      ) {
        refresh();
      }
    }),
    vscode.commands.registerCommand('covalentTabs.toggleFileBars', toggleFileBars),
    vscode.commands.registerCommand('covalentTabs.refresh', () => projects.reload())
  );
  projects.configure();
}
