import { defineConfig } from "oxlint";

// This config runs the rules that have a backlog: the vendored anti-slop plugin
// and Pialo's own ratcheted rules, through `bun run deslop` and the
// ratchet in `bun run check:changed`. The general-purpose lint is
// `oxlint.config.ts`, run by `bun run lint`.
export default defineConfig({
  categories: {
    correctness: "off",
  },
  ignorePatterns: [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/out/**",
    "**/.next/**",
    "**/ios/**",
    "**/android/**",
    ".agents/**",
    ".claude/**",
    ".conductor/**",
    ".pialo/**",
    ".tmp/**",
    // Bundles built from the TypeScript sources beside them; the sources are linted.
    "patches/**",
    "bun-patches/**",
    "tools/oxlint/**",
  ],
  plugins: ["eslint", "typescript", "react", "jsx-a11y"],
  jsPlugins: [
    { name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
    { name: "pialo", specifier: "./tools/oxlint/pialo/index.ts" },
  ],
  rules: {
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-conditional-empty-object-spread": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-runtime-typeof": "error",
    "anti-slop/no-shape-in-symbol-names": "error",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unknown-returns": "error",
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/require-safety-comment-for-type-assertion": "error",
    "pialo/no-comments": "error",
    "pialo/no-effects-in-components": "error",
    "pialo/no-module-mocks-in-tests": "error",
    "pialo/no-raw-fetch": "error",
    "pialo/no-real-waits-in-tests": "error",
    "pialo/no-source-text-in-tests": "error",
    "pialo/no-timers": "error",
  },
  overrides: [
    {
      files: ["packages/ui/src/**/*.ts", "packages/ui/src/**/*.tsx"],
      rules: {
        "pialo/no-muted-text-opacity": "error",
        "pialo/no-backdrop-blur": "error",
        "pialo/no-arbitrary-z-index": "error",
        "pialo/no-arbitrary-font-size": "error",
        "pialo/no-off-ladder-radius": "error",
        "pialo/no-direct-base-ui-popups": "error",
        "pialo/no-hardcoded-ui-color": "error",
        "pialo/no-control-size-override": "error",
        "jsx-a11y/alt-text": "error",
        "jsx-a11y/anchor-is-valid": "error",
        "jsx-a11y/click-events-have-key-events": "error",
        "jsx-a11y/control-has-associated-label": "error",
        "jsx-a11y/label-has-associated-control": "error",
        "jsx-a11y/no-autofocus": "error",
        "jsx-a11y/no-static-element-interactions": "error",
      },
    },
    {
      files: ["packages/web/server/**/*.ts", "packages/web/bin/**/*.ts"],
    rules: {
      "anti-slop/no-runtime-typeof": ["error", { allowInTypeGuards: true, allowInParsers: ["(?:^|/)packages/web/server/lib/shared/[^/]+\\.ts$"] }],
      "anti-slop/no-unknown-parameters": ["error", { allowInTypeGuards: true, allowInParsers: ["(?:^|/)packages/web/server/lib/shared/[^/]+\\.ts$"] }],
      "anti-slop/no-unsafe-dictionary-type": ["error", { allowInTypeGuards: true }],
    },
  }],
});
