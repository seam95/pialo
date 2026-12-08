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
  '<template></template><!doctype html><p>page</p>',
  '<!--><body><div>page</div></body>',
  '<!---><body><div>page</div></body>',
  '<!-- x --!><body><div>page</div></body>',
  '<meta http-equiv="refresh" content="0;url=https://example.com">',
  '<svg><title><meta http-equiv="refresh" content="0;url=https://example.com">',
  '<svg><script><base href="https://example.com/">',
  '<template><svg><title>',
  '<template><div>chart</div>',
  '<div>page</div><base href="https://example.com/">',
  '<script>0</script\u000c><meta http-equiv="refresh" content="0;url=https://example.com">',
  '<style>.a{}</style\u000c><body><div>page</div></body>',
];

const accepted = [
  '<div class="card">page</div>',
  '<style>.card { color: red; }</style><div class="card">page</div>',
  '<!-- <!doctype html> <html> <head> <body> --><div>page</div>',
  '<script>const sample = "<body><html><head>";</script><div>page</div>',
  '<template><html><body><div>variant</div></body></html></template>',
  '<template><template><head></head></template><body></body></template><div>page</div>',
  '<div data-note="use <body> and <html> tags"></div>',
  '<svg><title>P99 latency</title><circle r="4"></circle></svg>',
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

  test('a raw-text element inside a template does not end the template early', () => {
    expect(validateVisualizationFragment('<template><script>"</template>"</script><body></body></template><div>page</div>'))
      .toEqual({ ok: true });
  });

  test('a template that closes before a document tag does not hide it', () => {
    const result = validateVisualizationFragment('<template><div>variant</div></template><div>page</div><body></body>');
    expect(result.ok).toBe(false);
  });

  test('an unclosed document tag at the end of the fragment is still rejected', () => {
    expect(validateVisualizationFragment('<div></div><html').ok).toBe(false);
  });
});
