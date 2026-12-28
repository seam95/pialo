import { describe, expect, test } from 'bun:test';
import { compactTheme, requireTheme, themeSchema, themeListSchema } from './definition';
import { themes, DEFAULT_DARK_THEME_ID, DEFAULT_LIGHT_THEME_ID } from './themes';
import { CSSVariableGenerator } from './cssGenerator';
import { contrastRatio, withOpacity, mixColor } from './color';
import { getMarkdownSyntaxVars } from '../../components/chat/markdown/markdownSyntaxVars';
import { buildSyntaxTokenRules } from '../shiki/textMateThemeFromAppTheme';
import { buildVSCodeThemeFromPalette } from './vscode/adapter';

const minimal = {
  metadata: { id: 'minimal', name: 'Minimal', variant: 'dark' as const },
  colors: {
    primary: { base: '#ffcc66' },
    surface: { background: '#101010', foreground: '#eeeeee', muted: '#181818', mutedForeground: '#999999', elevated: '#202020' },
    interactive: { border: '#333333' },
    status: { error: '#ff6677', warning: '#ffcc66', success: '#88cc66', info: '#66aaff' },
    syntax: { base: { comment: '#999999', keyword: '#aa88ff', string: '#88cc66', number: '#ffcc66', function: '#66aaff', variable: '#eeeeee', type: '#66dddd', operator: '#ff6677' } },
  },
};

describe('compact theme definitions', () => {
  test('resolves a complete rendering palette from the authored roles', () => {
    const theme = requireTheme(minimal);
    expect(theme.colors.syntax.base.background).toBe('#101010');
    expect(theme.colors.syntax.tokens?.method).toBe('#66aaff');
    expect(theme.colors.syntax.tokens?.className).toBe('#66dddd');
    expect(contrastRatio(theme.colors.primary.foreground!, '#ffcc66')).toBeGreaterThanOrEqual(4.5);
    expect(theme.colors.syntax.highlights?.diffAdded).toBe('#88cc66');
    expect(new CSSVariableGenerator().generate(theme)).not.toContain('undefined');
  });

  test('retains explicit syntax exceptions in chat and file highlighting', () => {
    const theme = requireTheme({ ...minimal, colors: { ...minimal.colors, syntax: { ...minimal.colors.syntax, tokens: { className: '#abcdef', variableProperty: '#fedcba' } } } });
    expect(theme.colors.syntax.tokens?.struct).toBe('#abcdef');
    expect(theme.colors.syntax.tokens?.key).toBe('#fedcba');
    expect(getMarkdownSyntaxVars(theme)['--md-token-className']).toBe('#abcdef');
    expect(buildSyntaxTokenRules(theme.colors.syntax).find((rule) => rule.name === 'classes')?.settings.foreground).toBe('#abcdef');
  });

  test('preserves all built-in resolved colors across compact JSON round trips', () => {
    for (const theme of themes) {
      const compact = compactTheme(theme);
      const comparable = (value: typeof theme) => JSON.parse(JSON.stringify(value).toLowerCase());
      expect(comparable(requireTheme(JSON.parse(JSON.stringify(compact))))).toEqual(comparable(requireTheme(theme)));
      expect(compactTheme(requireTheme(compact))).toEqual(compact);
    }
  });

  test('rejects malformed roles without dropping valid sibling themes', () => {
    const malformed = { ...minimal, colors: { ...minimal.colors, primary: { base: 42 } } };
    expect(themeSchema.safeParse(malformed).success).toBe(false);
    expect(themeListSchema.parse([malformed, minimal, null]).map((theme) => theme.metadata.id)).toEqual(['minimal']);
  });
});

describe('built-in theme registry', () => {
  test('keeps each built-in group as one light and one dark variant with unique ids', () => {
    const variantsByName = new Map<string, string[]>();
    for (const theme of themes) {
      const variants = variantsByName.get(theme.metadata.name) ?? [];
      variants.push(theme.metadata.variant);
      variantsByName.set(theme.metadata.name, variants);
    }
    const unpaired = [...variantsByName].filter(([, variants]) => variants.sort().join() !== 'dark,light');
    expect(unpaired).toEqual([]);
    expect(new Set(themes.map((theme) => theme.metadata.id)).size).toBe(themes.length);
    expect(themes.some((theme) => theme.metadata.id === DEFAULT_LIGHT_THEME_ID)).toBe(true);
    expect(themes.some((theme) => theme.metadata.id === DEFAULT_DARK_THEME_ID)).toBe(true);
  });
});

describe('rendered theme color pairs', () => {
  test('keeps high-contrast VS Code fallbacks dark and its focus indicator opaque', () => {
    const theme = buildVSCodeThemeFromPalette({ kind: 'high-contrast', colors: { focusBorder: '#ffffff', 'statusBar.background': '#ff0000' } });
    expect(theme.metadata.variant).toBe('dark');
    expect(theme.colors.surface.background).toBe(themes.find((item) => item.metadata.id === 'pialo-dark')?.colors.surface.background);
    expect(theme.colors.interactive.focusRing).toBe('#ffffff');
    expect(theme.colors.surface.overlay).not.toBe('#ff0000');
    expect(theme.colors.syntax.tokens).toEqual({});
    expect(theme.colors.syntax.highlights?.diffAddedBackground).toBe(theme.colors.tools?.edit?.addedBackground);
  });
  test('keeps tinted button labels readable across neutral surfaces and states', () => {
    const generator = new CSSVariableGenerator();
    for (const theme of themes) {
      const css = generator.generate(theme);
      const foreground = /--primary-text: ([^;]+);/.exec(css)?.[1];
      expect(foreground).toBeDefined();
      for (const background of [theme.colors.surface.background, theme.colors.surface.elevated, theme.colors.surface.muted]) {
        for (const amount of theme.metadata.variant === 'dark' ? [0.16, 0.22, 0.30] : [0.10, 0.16, 0.22]) {
          expect(contrastRatio(foreground!, mixColor(theme.colors.primary.base, background, amount, theme.colors.surface.background), theme.colors.surface.background)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  test('keeps error text readable on the terminal alert surface', () => {
    for (const theme of themes) {
      const css = new CSSVariableGenerator().generate(theme);
      const foreground = /--status-error-text: ([^;]+);/.exec(css)?.[1];
      expect(contrastRatio(foreground!, theme.colors.status.errorBackground, theme.colors.surface.background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('emits theme-scoped chart palette variables including a muted base for every built-in theme', () => {
    const generator = new CSSVariableGenerator();
    for (const theme of themes) {
      const css = generator.generate(theme);
      for (const name of ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-muted']) {
        expect(new RegExp(`${name}: [^;]+;`).test(css)).toBe(true);
      }
      expect(css).toContain(`--chart-1: ${theme.colors.primary.base};`);
    }
  });

  test('replaces existing alpha rather than appending another channel', () => {
    expect(withOpacity('#ffffff22', 0.5)).toBe('#ffffff80');
    expect(withOpacity('#abc', 0.5)).toBe('#aabbcc80');
    expect(withOpacity('rgba(255, 255, 255, 0.2)', 0.5)).toBe('#ffffff80');
  });
});

describe('theme values written into CSS', () => {
  test('accepts the colour forms themes use', () => {
    for (const value of ['#ffcc66', '#fc6', '#ffcc6680', 'rgb(255 204 102)', 'rgba(255, 204, 102, 0.5)', 'hsl(40 100% 70%)', 'oklch(0.85 0.12 80)', 'color-mix(in oklab, #ffcc66 40%, transparent)', 'transparent']) {
      expect(themeSchema.safeParse({ ...minimal, colors: { ...minimal.colors, primary: { base: value } } }).success).toBe(true);
    }
  });

  test('refuses a colour that would add rules or fetch from another server', () => {
    for (const value of ['#fff; } body { display: none', 'url(https://example.test/seen.png)', 'rgb(1 2 3)</style>', 'image-set("https://example.test/x" 1x)', '@import "https://example.test/x.css"']) {
      expect(themeSchema.safeParse({ ...minimal, colors: { ...minimal.colors, primary: { base: value } } }).success).toBe(false);
    }
  });

  test('keeps quoted font stacks and refuses ones that leave the declaration', () => {
    const withFont = (sans: string) => themeSchema.safeParse({ ...minimal, config: { fonts: { sans } } }).success;
    expect(withFont('"IBM Plex Sans", ui-sans-serif, system-ui')).toBe(true);
    expect(withFont('Inter; } * { background: url(https://example.test/x)')).toBe(false);
  });

  test('every built-in theme still parses', () => {
    for (const theme of themes) {
      expect(themeSchema.safeParse(compactTheme(theme)).success).toBe(true);
    }
  });
});

// Components draw these roles at full strength, so each one has to read on
// its own: secondary text on every surface it sits on, chat markdown on the
// canvas. A component that needs a quieter step mixes toward the muted text
// (`tr-title-rest`) rather than fading it below this floor.
describe('built-in text contrast', () => {
  test('keeps every text role at 4.5:1 or more on its surfaces', () => {
    const failures: string[] = [];
    for (const theme of themes) {
      const { surface, markdown } = theme.colors;
      const canvas = surface.background;
      const pairs: Array<[string, string | undefined, string]> = [
        ['foreground on canvas', surface.foreground, canvas],
        ['foreground on sidebar', surface.foreground, surface.muted],
        ['elevated foreground on elevated', surface.elevatedForeground ?? surface.foreground, surface.elevated],
        ['muted foreground on canvas', surface.mutedForeground, canvas],
        ['muted foreground on sidebar', surface.mutedForeground, surface.muted],
        ['muted foreground on elevated', surface.mutedForeground, surface.elevated],
        ['link on canvas', markdown?.link, canvas],
        ['link hover on canvas', markdown?.linkHover, canvas],
        ['blockquote on canvas', markdown?.blockquote, canvas],
      ];
      for (const [role, color, background] of pairs) {
        if (!color) continue;
        const ratio = contrastRatio(color, background, canvas) ?? 0;
        if (ratio < 4.5) failures.push(`${theme.metadata.id}: ${role} ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test('keeps generated --tools-detail at 4.5:1 or more for built-in and minimal themes', () => {
    const generator = new CSSVariableGenerator();
    const candidates = [...themes, requireTheme(minimal)];
    const failures: string[] = [];
    for (const theme of candidates) {
      const css = generator.generate(theme);
      const match = /--tools-detail:\s*([^;]+);/.exec(css);
      const detailColor = match?.[1]?.trim();
      const ratio = detailColor
        ? contrastRatio(detailColor, theme.colors.surface.background, theme.colors.surface.background)
        : null;
      if (ratio === null || ratio < 4.5) {
        failures.push(`${theme.metadata.id}: --tools-detail=${detailColor ?? 'missing'} (${ratio?.toFixed(2) ?? 'n/a'})`);
      }
    }
    expect(failures).toEqual([]);
  });
});
