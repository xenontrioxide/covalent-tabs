import * as vscode from 'vscode';

interface Associations {
  file: string;
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  languageIds: Record<string, string>;
}

interface Language {
  id: string;
  extensions?: string[];
}

interface Theme extends Associations {
  light: Partial<Associations>;
  iconDefinitions: Record<string, { fontCharacter: string; fontColor: string }>;
}

// Read the symbols and font from the same VS Code installation. No workspace
// file or third-party theme contributes styles or assets to this webview.
export function setiDirectory(): vscode.Uri | undefined {
  const extension = vscode.extensions?.getExtension('vscode.vscode-theme-seti');
  return extension && vscode.Uri.joinPath(extension.extensionUri, 'icons');
}

// Restored background tabs may have no open TextDocument yet.
function languageExtensions(): Map<string, string> {
  const result = new Map<string, string>();
  for (const extension of vscode.extensions.all) {
    const languages: Language[] = extension.packageJSON.contributes?.languages ?? [];
    for (const language of languages) {
      for (const suffix of language.extensions ?? []) {
        result.set(suffix.toLowerCase(), language.id);
      }
    }
  }
  return result;
}

export async function loadSeti(root: vscode.Uri) {
  const bytes = await vscode.workspace.fs.readFile(
    vscode.Uri.joinPath(root, 'vs-seti-icon-theme.json')
  );
  const theme: Theme = JSON.parse(new TextDecoder().decode(bytes));
  const languages = languageExtensions();
  return (path: string, language: string | undefined) => {
    const kind = vscode.window.activeColorTheme.kind;
    const light =
      kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
    const variant = light ? theme.light : undefined;
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const ext = name.split('.').pop() ?? '';
    const lang = language ?? languages.get('.' + ext) ?? ext;
    const id =
      variant?.fileNames?.[name] ??
      theme.fileNames[name] ??
      variant?.fileExtensions?.[ext] ??
      theme.fileExtensions[ext] ??
      variant?.languageIds?.[lang] ??
      theme.languageIds[lang] ??
      variant?.file ??
      theme.file;
    const icon = theme.iconDefinitions[id];
    if (!icon || !/^\\[0-9a-f]{4,6}$/i.test(icon.fontCharacter)) {
      return undefined;
    }
    return {
      text: String.fromCodePoint(parseInt(icon.fontCharacter.slice(1), 16)),
      color: icon.fontColor
    };
  };
}
