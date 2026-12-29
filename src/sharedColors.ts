import * as vscode from 'vscode';

type Scheme = 'light' | 'dark' | 'highContrast' | 'highContrastLight';
interface ColorDefinition {
  id: string;
  defaults: Record<Scheme, string>;
}

function scheme(): Scheme {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light:
      return 'light';
    case vscode.ColorThemeKind.HighContrast:
      return 'highContrast';
    case vscode.ColorThemeKind.HighContrastLight:
      return 'highContrastLight';
    default:
      return 'dark';
  }
}

const hexColor = /^#[0-9a-f]{6}$/i;
const maxChannel = 255;

// The breakpoints and exponents come from the sRGB transfer curve (CSS Color 4).
function toLinear(channel: number): number {
  const value = channel / maxChannel;
  if (value <= 0.04045) {
    return value / 12.92;
  }
  return ((value + 0.055) / 1.055) ** 2.4;
}

function toHex(linear: number): string {
  const encoded = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(encoded * maxChannel)
    .toString(16)
    .padStart(2, '0');
}

export function mix(colors: string[]): string {
  if (colors.length === 0 || colors.some(color => !hexColor.test(color))) {
    throw new Error('Expected one or more opaque RGB colors');
  }

  let result = '#';
  for (const offset of [1, 3, 5]) {
    let total = 0;
    for (const color of colors) {
      const channel = parseInt(color.slice(offset, offset + 2), 16);
      total += toLinear(channel);
    }
    result += toHex(total / colors.length);
  }
  return result;
}

export class SharedColors {
  private readonly colors: ColorDefinition[];

  constructor(context: vscode.ExtensionContext) {
    this.colors = context.extension.packageJSON.contributes.colors;
  }

  get size(): number {
    return this.colors.length;
  }

  resolve(tokens: string[]): string {
    const overrides = vscode.workspace
      .getConfiguration('workbench')
      .get<Record<string, unknown>>('colorCustomizations', {});
    const theme = scheme();
    const colors = tokens.map(token => {
      const custom = overrides[token];
      if (typeof custom === 'string' && hexColor.test(custom)) {
        return custom.toLowerCase();
      }
      const entry = this.colors.find(color => color.id === token);
      if (!entry) {
        throw new Error('Missing palette entry ' + token);
      }
      return entry.defaults[theme].toLowerCase();
    });
    const [first] = colors;
    if (first === undefined) {
      throw new Error('Missing palette color');
    }
    return colors.length === 1 ? first : mix(colors);
  }
}
