import { getLanguageFromExtension } from '@/lib/toolHelpers';
import { FILE_TYPE_ICON_IDS } from '@/lib/fileTypeIconIds';
import { readBundledTextAsset } from '@/lib/runtime-fetch';
import fileTypeSpriteUrl from '../assets/icons/file-types/sprite.svg?url';

type ThemeVariant = 'light' | 'dark';

const FILE_TYPE_SPRITE_ROOT_ID = 'tr-file-type-icon-sprite-root';
const SVG_NS = 'http://www.w3.org/2000/svg';

const hasDocument = (): boolean => typeof document !== 'undefined';

type SpriteIndex = {
  symbols: Map<string, string>;
  paintServers: Map<string, string>;
};

const parseSvgElement = (markup: string): Element | null => {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg xmlns="${SVG_NS}">${markup}</svg>`;
  return holder.querySelector('svg')?.firstElementChild ?? null;
};

const buildSpriteIndex = (content: string): SpriteIndex => {
  const holder = document.createElement('div');
  holder.innerHTML = content;
  const sprite = holder.querySelector('svg');
  const symbols = new Map<string, string>();
  const paintServers = new Map<string, string>();
  for (const node of holder.querySelectorAll('symbol[id]')) symbols.set(node.id, node.outerHTML);
  const rootDefs = sprite ? Array.from(sprite.children).find((child) => child.tagName.toLowerCase() === 'defs') : null;
  const serverSelector = ':scope > linearGradient[id], :scope > radialGradient[id], :scope > clipPath[id], :scope > mask[id], :scope > pattern[id], :scope > filter[id]';
  for (const node of rootDefs?.querySelectorAll(serverSelector) ?? []) paintServers.set(node.id, node.outerHTML);
  return { symbols, paintServers };
};

let readSprite = (): Promise<string> => readBundledTextAsset(new URL(fileTypeSpriteUrl, import.meta.url).href);

let spriteIndexPromise: Promise<SpriteIndex | null> | null = null;
const mountedByRoot = new WeakMap<HTMLElement, { symbols: Set<string>; paintServers: Set<string> }>();
const requestedSymbols = new Map<string, Promise<void>>();

export const setFileTypeSpriteReader = (read: () => Promise<string>): void => {
  readSprite = read;
  spriteIndexPromise = null;
};

const mountedState = (root: HTMLElement) => {
  let state = mountedByRoot.get(root);
  if (!state) {
    state = { symbols: new Set(), paintServers: new Set() };
    mountedByRoot.set(root, state);
  }
  return state;
};

const loadSpriteIndex = (): Promise<SpriteIndex | null> => {
  if (!hasDocument()) return Promise.resolve(null);
  spriteIndexPromise ??= (async () => {
    try {
      const content = await readSprite();
      if (!hasDocument()) {
        spriteIndexPromise = null;
        return null;
      }
      const index = buildSpriteIndex(content);
      if (index.symbols.size === 0) throw new Error('the icon sprite holds no symbols');
      return index;
    } catch (error) {
      spriteIndexPromise = null;
      console.warn('[file-type-icons] failed to load the icon sprite', error);
      return null;
    }
  })();
  return spriteIndexPromise;
};

const spriteRoot = (): HTMLElement => {
  const existing = document.getElementById(FILE_TYPE_SPRITE_ROOT_ID);
  if (existing) return existing;
  const root = document.createElement('div');
  root.id = FILE_TYPE_SPRITE_ROOT_ID;
  root.setAttribute('aria-hidden', 'true');
  root.style.position = 'absolute';
  root.style.width = '0';
  root.style.height = '0';
  root.style.overflow = 'hidden';
  document.body.appendChild(root);
  return root;
};

const childSvg = (root: HTMLElement, marker: string): Element => {
  const existing = root.querySelector(`:scope > svg[${marker}]`);
  if (existing) return existing;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute(marker, '');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  root.appendChild(svg);
  return svg;
};

const mountPaintServer = (index: SpriteIndex, root: HTMLElement, id: string): void => {
  const mounted = mountedState(root);
  if (mounted.paintServers.has(id)) return;
  const markup = index.paintServers.get(id);
  if (!markup) return;
  const element = parseSvgElement(markup);
  if (!element) return;
  const svg = childSvg(root, 'data-file-type-paint');
  let defs = svg.querySelector('defs');
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);
  }
  defs.appendChild(element);
  mounted.paintServers.add(id);
};

const mountSymbol = (index: SpriteIndex, root: HTMLElement, iconId: string): void => {
  const mounted = mountedState(root);
  if (mounted.symbols.has(iconId)) return;
  const markup = index.symbols.get(iconId);
  if (!markup) return;
  mounted.symbols.add(iconId);
  for (const use of markup.matchAll(/<use[^>]*(?:xlink:)?href="#([^"]+)"/g)) mountSymbol(index, root, use[1]);
  for (const reference of markup.matchAll(/url\(#([^)]+)\)/g)) mountPaintServer(index, root, reference[1]);
  const element = parseSvgElement(markup);
  if (element) childSvg(root, 'data-file-type-symbols').appendChild(element);
};

export const ensureFileTypeSymbol = async (iconId: string): Promise<void> => {
  if (!hasDocument() || !iconId) return;
  const existing = document.getElementById(FILE_TYPE_SPRITE_ROOT_ID);
  if (existing && mountedState(existing).symbols.has(iconId)) return;
  const inFlight = requestedSymbols.get(iconId);
  if (inFlight) return inFlight;
  const task = (async () => {
    try {
      const index = await loadSpriteIndex();
      if (!index || !hasDocument()) return;
      mountSymbol(index, spriteRoot(), iconId);
    } finally {
      requestedSymbols.delete(iconId);
    }
  })();
  requestedSymbols.set(iconId, task);
  return task;
};

export const preloadFileTypeSprite = (): void => {
  if (typeof window === 'undefined') return;
  void loadSpriteIndex();
};

const fileNameIconMap: Record<string, string> = {
  dockerfile: 'docker',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  'package-lock.json': 'npm',
  'yarn.lock': 'yarn',
  'pnpm-lock.yaml': 'pnpm',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'tsconfig.json': 'tsconfig',
  'jsconfig.json': 'jsconfig',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.editorconfig': 'editorconfig',
  '.npmrc': 'npm',
  '.yarnrc': 'yarn',
  '.prettierrc': 'prettier',
  '.eslintrc': 'eslint',
  '.babelrc': 'babel',
};

const languageIconMap: Record<string, string> = {
  javascript: 'javascript',
  jsx: 'react',
  typescript: 'typescript',
  tsx: 'react_ts',
  html: 'html',
  handlebars: 'handlebars',
  twig: 'twig',
  liquid: 'liquid',
  css: 'css',
  scss: 'sass',
  sass: 'sass',
  less: 'less',
  stylus: 'stylus',
  json: 'json',
  yaml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  ini: 'settings',
  properties: 'settings',
  bash: 'console',
  powershell: 'powershell',
  batch: 'console',
  python: 'python',
  ruby: 'ruby',
  erb: 'ruby',
  php: 'php',
  java: 'java',
  kotlin: 'kotlin',
  scala: 'scala',
  groovy: 'groovy',
  c: 'c',
  cpp: 'cpp',
  objectivec: 'objective-c',
  csharp: 'csharp',
  fsharp: 'fsharp',
  go: 'go',
  rust: 'rust',
  swift: 'swift',
  dart: 'dart',
  lua: 'lua',
  perl: 'perl',
  r: 'r',
  julia: 'julia',
  haskell: 'haskell',
  elixir: 'elixir',
  erlang: 'erlang',
  clojure: 'clojure',
  lisp: 'lisp',
  scheme: 'scheme',
  ocaml: 'ocaml',
  reason: 'reason',
  nim: 'nim',
  zig: 'zig',
  v: 'vlang',
  crystal: 'crystal',
  d: 'd',
  sql: 'database',
  graphql: 'graphql',
  solidity: 'solidity',
  nasm: 'assembly',
  nix: 'nix',
  hcl: 'terraform',
  puppet: 'puppet',
  latex: 'tex',
  bibtex: 'bibliography',
  markdown: 'markdown',
  asciidoc: 'asciidoc',
  text: 'document',
  vim: 'vim',
  makefile: 'makefile',
  cmake: 'cmake',
  diff: 'diff',
  prisma: 'prisma',
  protobuf: 'proto',
  thrift: 'document',
  wasm: 'webassembly',
  glsl: 'shader',
  hlsl: 'shader',
  cg: 'shader',
  apacheconf: 'settings',
  nginx: 'nginx',
};

const extensionIconMap: Record<string, string> = {
  yml: 'yaml',
  mdx: 'mdx',
  md: 'markdown',
  lock: 'lock',
  env: 'settings',
  zip: 'zip',
  tgz: 'zip',
  gz: 'zip',
  rar: 'zip',
  '7z': 'zip',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  svg: 'svg',
  webp: 'image',
  avif: 'image',
  bmp: 'image',
  ico: 'favicon',
  mp3: 'audio',
  wav: 'audio',
  flac: 'audio',
  ogg: 'audio',
  mp4: 'video',
  mov: 'video',
  avi: 'video',
  mkv: 'video',
  webm: 'video',
  pdf: 'pdf',
  doc: 'word',
  docx: 'word',
  ppt: 'powerpoint',
  pptx: 'powerpoint',
};

const fallbackIconName = 'document';

const selectVariantIconName = (iconName: string, variant: ThemeVariant): string => {
  if (!iconName) {
    return variant === 'light' ? `${fallbackIconName}_light` : fallbackIconName;
  }

  if (variant === 'light') {
    const lightName = iconName.endsWith('_light') ? iconName : `${iconName}_light`;
    return FILE_TYPE_ICON_IDS.has(lightName) ? lightName : iconName;
  }

  return iconName;
};

const isNonEmptyString = (value: unknown): value is string => {
  return typeof value === 'string' && value.trim().length > 0;
};

const resolveIconName = (filePath: string, extension?: string): string => {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const fileName = normalizedPath.split('/').pop()?.toLowerCase() || '';

  if (fileNameIconMap[fileName]) {
    return fileNameIconMap[fileName];
  }
  if (fileName.startsWith('.env')) {
    return 'settings';
  }
  if (fileName.endsWith('.excalidraw.md')) {
    return 'excalidraw';
  }

  const language = getLanguageFromExtension(filePath);
  if (language && languageIconMap[language]) {
    return languageIconMap[language];
  }

  const normalizedExtension = isNonEmptyString(extension)
    ? extension.toLowerCase()
    : fileName.includes('.')
      ? fileName.split('.').pop()?.toLowerCase() || ''
      : '';

  if (normalizedExtension && extensionIconMap[normalizedExtension]) {
    return extensionIconMap[normalizedExtension];
  }

  if (normalizedExtension && FILE_TYPE_ICON_IDS.has(normalizedExtension)) {
    return normalizedExtension;
  }

  return fallbackIconName;
};

export const getFileTypeIconHref = (
  filePath: string,
  options?: { extension?: string; themeVariant?: ThemeVariant }
): string => {
  const resolvedBaseIconName = resolveIconName(filePath, options?.extension);
  const baseIconName = FILE_TYPE_ICON_IDS.has(resolvedBaseIconName) ? resolvedBaseIconName : fallbackIconName;
  const iconName = selectVariantIconName(baseIconName, options?.themeVariant || 'dark');
  void ensureFileTypeSymbol(iconName);
  return `#${iconName}`;
};
