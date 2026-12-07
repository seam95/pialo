import { describe, expect, test } from 'vitest';

import { validateVisualizationFragment } from './fragment-validator.js';

const rejected = [
  '<!doctype html><div>page</div>',
  '<!DOCTYPE HTML>\n<div>page</div>',
  '<html><body><div>page</div></body></html>',
  '<head><title>page</title></head><div>page</div>',
  '<body><div>page</div></body>',
  '<div>before</div><HTML lang="en"></HTML>',
  '<div>before</div></body>',
  '<script>window.x = 1</script/><body onload="alert(1)"></body>',
];

const accepted = [
  '<div class="card">page</div>',
  '<style>.card { color: red; }</style><div class="card">page</div>',
  '<!-- <!doctype html> <html> <head> <body> --><div>page</div>',
  '<script>const sample = "<body><html><head>";</script><div>page</div>',
  '<template><html><body><div>variant</div></body></html></template>',
  '<template><template><head></head></template><body></body></template><div>page</div>',
  '<div data-note="use <body> and <html> tags"></div>',
  '<script type="text/template"><!doctype html></script>',
];

describe('validateVisualizationFragment', () => {
  test.each(rejected)('rejects a document wrapper: %s', (html: string) => {
    const result = validateVisualizationFragment(html);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a rejection');
    expect(result.reason.length).toBeGreaterThan(0);
  });

  test.each(accepted)('accepts a fragment: %s', (html: string) => {
    expect(validateVisualizationFragment(html)).toEqual({ ok: true });
  });

  test('an unclosed document tag at the end of the fragment is still rejected', () => {
    expect(validateVisualizationFragment('<div></div><html').ok).toBe(false);
  });
});
