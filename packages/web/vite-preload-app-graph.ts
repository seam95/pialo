import type { Plugin } from 'vite';

type BundleEntry =
  | { type: 'asset' }
  | { type: 'chunk'; imports: string[]; code?: string };

type Bundle = Record<string, BundleEntry>;

export interface StartupClosureBudget {
  forbiddenChunkPatterns?: readonly RegExp[];
  maxTotalBytes?: number;
}

export const staticImportClosure = (bundle: Bundle, fileName: string): string[] => {
  const seen = new Set<string>();
  const visit = (name: string): void => {
    if (seen.has(name)) return;
    const chunk = bundle[name];
    if (!chunk || chunk.type !== 'chunk') return;
    seen.add(name);
    for (const imported of chunk.imports) visit(imported);
  };
  visit(fileName);
  return [...seen];
};

export const chunkHasModule = (modules: object, moduleId: string): boolean => {
  const target = moduleId.replace(/\\/g, '/');
  return Object.keys(modules).some((id) => id.replace(/\\/g, '/') === target);
};

export const preloadScript = (hrefs: readonly string[], protocols: readonly string[]): string =>
  `if(${JSON.stringify(protocols)}.indexOf(location.protocol)!==-1){${JSON.stringify(hrefs)}.forEach(function(h){var l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.appendChild(l)})}`;

export const evaluateStartupClosureBudget = (
  bundle: Bundle,
  fileNames: readonly string[],
  budget: StartupClosureBudget,
) => {
  const unique = [...new Set(fileNames)];
  let totalBytes = 0;
  const forbidden: string[] = [];

  for (const fileName of unique) {
    const entry = bundle[fileName];
    if (!entry || entry.type !== 'chunk') continue;
    totalBytes += entry.code ? Buffer.byteLength(entry.code, 'utf8') : 0;
    if (budget.forbiddenChunkPatterns?.some((pattern) => pattern.test(fileName))) {
      forbidden.push(fileName);
    }
  }

  const errors: string[] = [];
  if (forbidden.length > 0) {
    errors.push(`Forbidden heavy chunk(s) in startup closure: ${forbidden.join(', ')}`);
  }
  if (budget.maxTotalBytes !== undefined && totalBytes > budget.maxTotalBytes) {
    errors.push(`Startup JS closure ${totalBytes} bytes exceeds budget ${budget.maxTotalBytes} bytes`);
  }
  return { totalBytes, errors };
};

export const preloadAppGraph = (options: {
  appModule: string;
  document: string;
  protocols: readonly string[];
  budget?: StartupClosureBudget;
}): Plugin => {
  let base = '/';
  return {
    name: 'pialo-preload-app-graph',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, context) {
        const bundle = context.bundle;
        if (!bundle || !context.chunk || !context.filename.endsWith(`/${options.document}`)) return;
        const app = Object.values(bundle).find((chunk) => chunk.type === 'chunk' && chunkHasModule(chunk.modules, options.appModule));
        if (!app) {
          this.error(`preloadAppGraph: no chunk for ${options.appModule}`);
        }
        const entryClosure = staticImportClosure(bundle, context.chunk.fileName);
        const already = new Set(entryClosure);
        const appClosure = staticImportClosure(bundle, app.fileName);
        if (options.budget) {
          const { errors } = evaluateStartupClosureBudget(bundle, [...entryClosure, ...appClosure], options.budget);
          if (errors.length > 0) {
            this.error(`preloadAppGraph budget failed:\n${errors.join('\n')}`);
          }
        }
        const hrefs = appClosure
          .filter((fileName) => !already.has(fileName))
          .map((fileName) => `${base}${fileName}`);
        return [{ tag: 'script', children: preloadScript(hrefs, options.protocols), injectTo: 'head' }];
      },
    },
  };
};
