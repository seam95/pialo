import { createHash } from 'node:crypto';
import { registerPwaManifestRoute } from '../appearance/pwa-manifest-routes.js';
import type { PwaManifestDependencies } from '../appearance/pwa-manifest-routes.js';
import type { Application, ExpressFactory, Request, Response } from '../shared/http-contracts.js';
import { isString } from '../shared/object-guards.js';
import { webPackagePaths } from '../web-package-paths.js';

export interface StaticRoutesDependencies extends PwaManifestDependencies {
  fs: Pick<typeof import('node:fs'), 'existsSync' | 'readFileSync'>;
  path: Pick<typeof import('node:path'), 'resolve' | 'join' | 'sep'>;
  process: Pick<NodeJS.Process, 'platform' | 'env'>;
  express: Pick<ExpressFactory, 'static'>;
}

export const createStaticRoutesRuntime = (dependencies: StaticRoutesDependencies) => {
  const {
    fs,
    path,
    process,
    express,
    resolveProjectDirectory,
    listRecentSessions,
    readSettingsFromDiskMigrated,
    normalizePwaAppName,
    normalizePwaOrientation,
    isRequestAuthorized,
  } = dependencies;

  const resolveDistPath = () => {
    const env = isString(process.env.PIALO_DIST_DIR) ? process.env.PIALO_DIST_DIR.trim() : '';
    if (env) {
      return path.resolve(env);
    }
    return webPackagePaths.dist;
  };

  const registerStaticRoutes = (app: Application) => {
    const distPath = resolveDistPath();

    if (fs.existsSync(distPath)) {
      console.log(`Serving static files from ${distPath}`);
      const sendHtmlWithContentEtag = (req: Request, res: Response, entry: string): boolean => {
        let bytes;
        try {
          bytes = fs.readFileSync(path.join(distPath, entry));
        } catch {
          return false;
        }
        const etag = `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 32)}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'no-cache');
        const inm = req.headers['if-none-match'];
        if (isString(inm) && inm.split(',').map((value) => value.trim()).some((token) => token === '*' || token.replace(/^W\//, '') === etag)) {
          res.status(304).end();
          return true;
        }
        res.type('text/html').send(bytes);
        return true;
      };
      const htmlEntries = new Map([
        ['/', 'index.html'],
        ['/index.html', 'index.html'],
        ['/mobile.html', 'mobile.html'],
      ]);
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const entry = htmlEntries.get(String(req.path || ''));
        if (!entry || !sendHtmlWithContentEtag(req, res, entry)) return next();
      });
      const hashedAssetsPrefix = path.join(distPath, 'assets') + path.sep;
      app.use(express.static(distPath, {
        setHeaders(res, filePath) {
          if (filePath.endsWith(`${path.sep}sw.js`)) {
            res.setHeader('Cache-Control', 'no-store');
            return;
          }
          if (filePath.startsWith(hashedAssetsPrefix)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }));

      registerPwaManifestRoute(app, {
        resolveProjectDirectory,
        listRecentSessions,
        readSettingsFromDiskMigrated,
        normalizePwaAppName,
        normalizePwaOrientation,
        isRequestAuthorized,
      });

      app.get(/^(?!\/api|\/linear|.*\.(js|css|svg|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|map)).*$/, (req, res) => {
        if (sendHtmlWithContentEtag(req, res, 'index.html')) return;
        res.status(404).send('Static files not found. Please build the application first.');
      });
      return;
    }

    console.warn(`Warning: ${distPath} not found, static files will not be served`);
    app.get(/^(?!\/api|\/linear|.*\.(js|css|svg|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|map)).*$/, (_req, res) => {
      res.status(404).send('Static files not found. Please build the application first.');
    });
  };

  const registerApiOnlyFallbackRoutes = (app: Application) => {
    app.get(/^(?!\/api|\/auth|\/health|\/linear|.*\.(js|css|svg|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|map)).*$/, (req, res) => {
      const command = 'pialo connect-url --help';
      res.status(200).format({
        html: () => {
          res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pialo API-only mode</title>
  <style>
    :root {
      color-scheme: dark;
      --surface-background: #120f0e;
      --surface-elevated: #1b1918;
      --surface-foreground: #ebe7dc;
      --surface-muted-foreground: #9a978d;
      --interactive-border: rgba(36,35,35,.75);
      --primary-base: #da7c47;
      --splash-accent: var(--primary-base);
    }
    @media (prefers-color-scheme: light) {
      :root {
        color-scheme: light;
        --surface-background: #fdfcfa;
        --surface-elevated: #f3f2f0;
        --surface-foreground: #262521;
        --surface-muted-foreground: #696960;
        --interactive-border: rgba(229,225,222,.75);
        --primary-base: #b35017;
        --splash-accent: var(--primary-base);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, ui-sans-serif, system-ui, sans-serif;
      background: var(--surface-background);
      color: var(--surface-foreground);
      padding: 32px;
    }
    main {
      width: min(448px, 100%);
      text-align: center;
    }
    .logo {
      width: 86px;
      height: 86px;
      margin: 0 auto 28px;
      display: block;
      color: var(--surface-foreground);
      opacity: .88;
    }
    h1 {
      margin: 0;
      font-size: 24px;
      line-height: 1.2;
      font-weight: 600;
      letter-spacing: -.025em;
    }
    p {
      margin: 10px auto 0;
      max-width: 400px;
      color: var(--surface-muted-foreground);
      font-size: 14px;
      line-height: 1.6;
    }
    .command {
      margin: 24px auto 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      max-width: 100%;
      padding: 12px 16px;
      border: 1px solid var(--interactive-border);
      border-radius: 10px;
      background: color-mix(in srgb, var(--surface-background) 60%, transparent);
      backdrop-filter: blur(8px);
    }
    code {
      color: var(--surface-foreground);
      font: 13px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      white-space: nowrap;
      overflow-x: auto;
      text-align: left;
    }
    button {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--surface-muted-foreground);
      cursor: pointer;
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px;
      transition: color .15s ease;
    }
    button:hover { color: var(--surface-foreground); }
    button svg { width: 16px; height: 16px; display: block; }
    .check-icon { display: none; }
    button[data-copied="true"] .copy-icon { display: none; }
    button[data-copied="true"] .check-icon { display: block; color: var(--primary-base); }
  </style>
</head>
<body>
  <main>
    <svg class="logo" viewBox="-50 -50 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Pialo logo">
      <!-- brand:flat-logo:start --><g transform="translate(-50 -50) scale(4.166667)"><g transform="translate(-3.017 -3.01) scale(0.014665)"><path d="M309 358 L1202.5 358 A537.5 537.5 0 0 1 1202.5 1433 L1076 1433 L1253 1228 L1166 1126 A231 231 0 1 0 1191 665 L575 665 Z" fill="currentColor"/><path d="M308 767 L710 767 L1113 1230 L710 1689 L308 1689 L709 1226 Z" fill="var(--splash-accent, #b35017)"/></g></g><!-- brand:flat-logo:end -->
    </svg>
    <h1>Pialo is running in headless mode</h1>
    <p>This server is ready. Open it from the Pialo desktop or mobile app to use it.</p>
    <div class="command">
      <code id="connect-command">${command}</code>
      <button type="button" id="copy-command" aria-label="Copy command" title="Copy command">
        <svg class="copy-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
          <path d="M8 7.2C8 6.08 8 5.52 8.218 5.092a2 2 0 0 1 .874-.874C9.52 4 10.08 4 11.2 4h5.6c1.12 0 1.68 0 2.108.218a2 2 0 0 1 .874.874C20 5.52 20 6.08 20 7.2v5.6c0 1.12 0 1.68-.218 2.108a2 2 0 0 1-.874.874C18.48 16 17.92 16 16.8 16h-5.6c-1.12 0-1.68 0-2.108-.218a2 2 0 0 1-.874-.874C8 14.48 8 13.92 8 12.8V7.2Z" stroke="currentColor" stroke-width="1.8"/>
          <path d="M4 8v8.8C4 17.92 4 18.48 4.218 18.908a2 2 0 0 0 .874.874C5.52 20 6.08 20 7.2 20H16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <svg class="check-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
          <path d="M5 12.5 9.5 17 19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </div>
  </main>
  <script>
    const button = document.getElementById('copy-command');
    const command = document.getElementById('connect-command');
    let copyTimer;
    button?.addEventListener('click', async () => {
      const text = command?.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        button.dataset.copied = 'true';
        window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(() => {
          button.dataset.copied = 'false';
        }, 1400);
      } catch {
        button.dataset.copied = 'false';
      }
    });
  </script>
</body>
</html>`);
        },
        json: () => {
          res.json({ ok: true, mode: 'api-only', message: 'Pialo is running in API-only mode' });
        },
        default: () => {
          res.type('text/plain').send('Pialo is running in API-only mode');
        },
      });
    });
  };

  return {
    registerApiOnlyFallbackRoutes,
    registerStaticRoutes,
  };
};
