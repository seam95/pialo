import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  launchChrome,
  reservePort,
  resolveChrome,
  resolveProfileDir,
  wait,
} from '../../../scripts/perf/cdp.mjs';
import { openPreview, waitFor } from './design-system/browser-harness.mjs';
import { startDesignSystemServer } from './design-system/server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baselineDir = path.join(here, 'design-system/baselines');
const resultsDir = path.join(here, '../../../test-results/design-system');
const candidatesDir = path.join(resultsDir, 'candidates');
const failuresDir = path.join(resultsDir, 'failures');
const manifestName = 'environment.json';
const viewport = { width: 1280, height: 900, deviceScaleFactor: 1 };

const SPECS = [
  { name: 'light-form', theme: 'pialo-light', target: 'form' },
  { name: 'light-menu', theme: 'pialo-light', target: 'menu' },
  { name: 'dark-form', theme: 'pialo-dark', target: 'form' },
  { name: 'dark-menu', theme: 'pialo-dark', target: 'menu' },
];

const settle = async (page) => {
  await page.evaluate(`document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))`);
  await waitFor(
    () => page.evaluate('document.getAnimations().every((animation) => animation.playState === "finished" || animation.playState === "idle")'),
    'animations to finish',
    8_000,
  );
  await page.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
};

const reloadPreview = async (page) => {
  await page.evaluate("document.documentElement.dataset.visualReload = 'pending'");
  await page.client.send('Page.reload');
  await waitFor(
    () => page.evaluate("document.readyState === 'complete' && !document.documentElement.hasAttribute('data-visual-reload') && Boolean(document.querySelector('[data-design-system-preview]'))"),
    'preview to reload',
    30_000,
  );
  await page.evaluate('document.fonts.ready');
};

const clipFromRect = (rect) => {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const right = Math.min(viewport.width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(viewport.height, Math.ceil(rect.y + rect.height));
  return { x, y, width: right - x, height: bottom - y, scale: 1 };
};

const captureForm = async (page) => {
  await page.evaluate("document.querySelector('[data-visual=\"form-controls\"]').scrollIntoView({ block: 'center', inline: 'center' })");
  await page.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await settle(page);
  const rect = await page.evaluate(`(() => {
    const bounds = document.querySelector('[data-visual="form-controls"]').getBoundingClientRect();
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  })()`);
  return clipFromRect(rect);
};

const captureMenu = async (page) => {
  await page.click('#example-menu-trigger');
  const openMenu = '[data-slot="dropdown-menu-content"]:not([data-closed])';
  await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(openMenu)}))`), 'menu to open for capture');
  await page.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await settle(page);
  const rect = await page.evaluate(`(() => {
    const trigger = document.querySelector('#example-menu-trigger').getBoundingClientRect();
    const menu = document.querySelector('[data-slot="dropdown-menu-content"]:not([data-closed])').getBoundingClientRect();
    const padding = 24;
    return {
      x: Math.min(trigger.left, menu.left) - padding,
      y: Math.min(trigger.top, menu.top) - padding,
      width: Math.max(trigger.right, menu.right) - Math.min(trigger.left, menu.left) + padding * 2,
      height: Math.max(trigger.bottom, menu.bottom) - Math.min(trigger.top, menu.top) + padding * 2,
    };
  })()`);
  return clipFromRect(rect);
};

const capturePng = async (page, clip) => {
  const { data } = await page.client.send('Page.captureScreenshot', {
    format: 'png',
    clip,
    captureBeyondViewport: false,
    fromSurface: true,
  });
  return data;
};

const environmentOf = async (page) => {
  const browser = await page.evaluate(`(() => {
    const families = new Set();
    for (const element of document.querySelectorAll('[data-visual="form-controls"], [data-visual="form-controls"] *, #example-menu-trigger')) {
      families.add(getComputedStyle(element).fontFamily);
    }
    const metric = (selector) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).fontFamily : '';
    };
    return {
      chrome: (/Chrome\\/[\\d.]+/.exec(navigator.userAgent) ?? [navigator.userAgent])[0],
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
      fonts: {
        body: getComputedStyle(document.body).fontFamily,
        mono: metric('.font-mono'),
        families: [...families].sort(),
      },
      locale: document.documentElement.lang,
      dir: document.documentElement.dir,
      rootFontSize: getComputedStyle(document.documentElement).fontSize,
      fontScale: getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim() || '1',
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  })()`);
  return {
    platform: process.platform,
    arch: process.arch,
    ...browser,
  };
};

const comparePng = (page, expectedBase64, actualBase64) => page.evaluate(`(async () => {
  const load = async (source) => {
    const response = await fetch(source);
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height) };
  };
  const expected = await load(${JSON.stringify(`data:image/png;base64,${expectedBase64}`)});
  const actual = await load(${JSON.stringify(`data:image/png;base64,${actualBase64}`)});
  if (expected.width !== actual.width || expected.height !== actual.height) {
    return {
      dimensionsDiffer: true,
      expected: { width: expected.width, height: expected.height },
      actual: { width: actual.width, height: actual.height },
      diffPixels: expected.width * expected.height,
      diffDataUrl: null,
    };
  }
  const total = expected.width * expected.height;
  const diff = new Uint8ClampedArray(expected.data.data.length);
  let diffPixels = 0;
  for (let index = 0; index < expected.data.data.length; index += 4) {
    const changed = expected.data.data[index] !== actual.data.data[index]
      || expected.data.data[index + 1] !== actual.data.data[index + 1]
      || expected.data.data[index + 2] !== actual.data.data[index + 2]
      || expected.data.data[index + 3] !== actual.data.data[index + 3];
    if (changed) {
      diffPixels += 1;
      diff[index] = 255;
      diff[index + 3] = 255;
    } else {
      diff[index] = 255;
      diff[index + 1] = 255;
      diff[index + 2] = 255;
      diff[index + 3] = 255;
    }
  }
  let diffDataUrl = null;
  if (diffPixels > 0) {
    const canvas = document.createElement('canvas');
    canvas.width = expected.width;
    canvas.height = expected.height;
    const context = canvas.getContext('2d');
    context.putImageData(new ImageData(diff, expected.width, expected.height), 0, 0);
    diffDataUrl = canvas.toDataURL('image/png');
  }
  return {
    dimensionsDiffer: false,
    expected: { width: expected.width, height: expected.height },
    actual: { width: actual.width, height: actual.height },
    diffPixels,
    totalPixels: total,
    diffDataUrl,
  };
})()`);

const decodeDataUrl = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

test('desktop preview screenshots match the reviewed baselines', { timeout: 240_000 }, async (t) => {
  const server = await startDesignSystemServer();
  const chrome = resolveChrome(process.env.PIALO_TEST_CHROME);
  const profile = resolveProfileDir(undefined, 'pialo-design-system-visual');
  const debugPort = await reservePort();
  const recording = process.env.PIALO_DESIGN_BASELINES === 'record';
  let browser;
  let page;
  let skipMessage = null;
  try {
    browser = launchChrome({ chrome, port: debugPort, profileDir: profile.dir, headless: true });
    page = await openPreview({
      port: debugPort,
      url: server.url,
      viewport,
      reducedMotion: true,
    });

    if (recording) {
      rmSync(candidatesDir, { recursive: true, force: true });
      mkdirSync(candidatesDir, { recursive: true });
    }

    let environment = null;
    const captures = [];
    for (const spec of SPECS) {
      await reloadPreview(page);
      await page.choose('locale', 'en');
      if (spec.theme !== 'pialo-light') await page.choose('theme', spec.theme);
      await settle(page);
      if (!environment) environment = await environmentOf(page);
      const clip = spec.target === 'form' ? await captureForm(page) : await captureMenu(page);
      const base64 = await capturePng(page, clip);
      captures.push({ ...spec, base64, clip });
      if (recording) {
        writeFileSync(path.join(candidatesDir, `${spec.name}.png`), Buffer.from(base64, 'base64'));
      }
    }

    const manifest = { ...environment, captures: SPECS.map((spec) => ({ name: spec.name, theme: spec.theme, target: spec.target })) };
    if (recording) {
      writeFileSync(path.join(candidatesDir, manifestName), `${JSON.stringify(manifest, null, 2)}\n`);
      skipMessage = `Candidates written to ${candidatesDir}; review the images and copy them into ${baselineDir} before running the comparison`;
    } else {
      const baselineManifestPath = path.join(baselineDir, manifestName);
      assert.ok(existsSync(baselineManifestPath), `Missing visual baseline manifest: ${baselineManifestPath}`);
      const baselineEnvironment = JSON.parse(readFileSync(baselineManifestPath, 'utf8'));
      const mismatched = Object.keys(environment).filter((key) => JSON.stringify(baselineEnvironment[key]) !== JSON.stringify(environment[key]));
      if (mismatched.length > 0) {
        skipMessage = `Visual baselines not verified: environment differs from baseline (${mismatched.join(', ')}). Run bun run test:design-system for structural checks.`;
      } else {
        rmSync(failuresDir, { recursive: true, force: true });
        mkdirSync(failuresDir, { recursive: true });
        const failures = [];
        for (const capture of captures) {
          const baselinePath = path.join(baselineDir, `${capture.name}.png`);
          assert.ok(existsSync(baselinePath), `Missing visual baseline image: ${baselinePath}`);
          const expectedBase64 = readFileSync(baselinePath).toString('base64');
          const result = await comparePng(page, expectedBase64, capture.base64);
          if (result.diffPixels > 0) {
            const prefix = path.join(failuresDir, capture.name);
            writeFileSync(`${prefix}.expected.png`, decodeDataUrl(`data:image/png;base64,${expectedBase64}`));
            writeFileSync(`${prefix}.actual.png`, Buffer.from(capture.base64, 'base64'));
            if (result.diffDataUrl) writeFileSync(`${prefix}.diff.png`, decodeDataUrl(result.diffDataUrl));
            failures.push({
              name: capture.name,
              theme: capture.theme,
              diffPixels: result.diffPixels,
              dimensionsDiffer: result.dimensionsDiffer,
              expected: result.expected,
              actual: result.actual,
              files: prefix,
            });
          }
        }
        assert.deepEqual(failures, [], `Visual regression detected: ${JSON.stringify(failures, null, 2)}`);
      }
    }
  } finally {
    page?.client.close();
    if (browser && browser.exitCode === null) {
      const exited = once(browser, 'exit');
      browser.kill('SIGTERM');
      await Promise.race([exited, wait(3_000)]);
      if (browser.exitCode === null) browser.kill('SIGKILL');
    }
    profile.removeAfter(browser);
    await server.close();
  }
  if (skipMessage) t.skip(skipMessage);
});
