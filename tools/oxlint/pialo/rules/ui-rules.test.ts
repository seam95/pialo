import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "../../../..");
const CONFIG = path.join(REPO_ROOT, "oxlint.anti-slop.config.ts");
const OXLINT_BIN = path.join(REPO_ROOT, "node_modules/.bin/oxlint");

function lintFixture(relativePath: string, code: string): string[] {
  const relDir = path.posix.join(path.posix.dirname(relativePath), `.lint-fixture-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const relFile = path.posix.join(relDir, path.posix.basename(relativePath));
  const absDir = path.join(REPO_ROOT, relDir);
  const absFile = path.join(REPO_ROOT, relFile);
  fs.mkdirSync(absDir, { recursive: true });
  fs.writeFileSync(absFile, code, "utf8");
  try {
    let stdout = "";
    try {
      stdout = execFileSync(OXLINT_BIN, ["-c", CONFIG, "-f", "json", relFile], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
    } catch (error) {
      const execErr = error as { stdout?: string };
      stdout = execErr.stdout ?? "";
    }
    const parsed = JSON.parse(stdout) as { diagnostics?: Array<{ code: string }> };
    return (parsed.diagnostics ?? []).map((diag) => diag.code);
  } finally {
    fs.rmSync(absDir, { recursive: true, force: true });
  }
}

const featureFile = "packages/ui/src/components/sample/Demo.tsx";
const primitiveFile = "packages/ui/src/components/ui/Demo.tsx";

describe("pialo UI lint rules", () => {
  test("no-muted-text-opacity catches className and cn(), allows plain muted text", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="text-muted-foreground/50" />;`)).toContain("pialo(no-muted-text-opacity)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("text-muted-foreground opacity-60")} />;`)).toContain("pialo(no-muted-text-opacity)");
    expect(lintFixture(featureFile, `export const A = () => <div className="text-muted-foreground opacity-100" />;`)).not.toContain("pialo(no-muted-text-opacity)");
  });

  test("no-backdrop-blur catches blur classes, cn(), and inline styles, allows none", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="backdrop-blur-md" />;`)).toContain("pialo(no-backdrop-blur)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("p-2", "backdrop-blur")} />;`)).toContain("pialo(no-backdrop-blur)");
    expect(lintFixture(featureFile, `export const A = () => <div style={{ backdropFilter: "blur(4px)" }} />;`)).toContain("pialo(no-backdrop-blur)");
    expect(lintFixture(featureFile, `export const A = () => <div className="backdrop-blur-none" style={{ backdropFilter: "none" }} />;`)).not.toContain("pialo(no-backdrop-blur)");
  });

  test("no-arbitrary-z-index catches z-[N], cn(), and numeric zIndex, allows semantic tokens", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="z-[120]" />;`)).toContain("pialo(no-arbitrary-z-index)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("fixed", "z-[70]")} />;`)).toContain("pialo(no-arbitrary-z-index)");
    expect(lintFixture(featureFile, `export const A = () => <div style={{ zIndex: 999 }} />;`)).toContain("pialo(no-arbitrary-z-index)");
    expect(lintFixture(featureFile, `export const A = () => <div className="z-popover" />;`)).not.toContain("pialo(no-arbitrary-z-index)");
  });

  test("no-arbitrary-font-size catches px/rem literals and cn(), allows scale utilities", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="text-[11px]" />;`)).toContain("pialo(no-arbitrary-font-size)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("text-[0.72rem]")} />;`)).toContain("pialo(no-arbitrary-font-size)");
    expect(lintFixture(featureFile, `export const A = () => <div className="typography-micro text-sm" />;`)).not.toContain("pialo(no-arbitrary-font-size)");
  });

  test("no-off-ladder-radius catches 2xl/3xl/px literals and cn(), allows ladder values", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="rounded-2xl" />;`)).toContain("pialo(no-off-ladder-radius)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("border", "rounded-[3px]")} />;`)).toContain("pialo(no-off-ladder-radius)");
    expect(lintFixture(featureFile, `export const A = () => <div className="rounded-sm rounded-md rounded-lg rounded-xl rounded-[var(--radius-composer)] rounded-full" />;`)).not.toContain("pialo(no-off-ladder-radius)");
  });

  test("no-direct-base-ui-popups flags feature imports and allows components/ui", () => {
    expect(lintFixture(featureFile, `import { Popover } from "@base-ui/react/popover";\nexport const A = Popover;`)).toContain("pialo(no-direct-base-ui-popups)");
    expect(lintFixture(primitiveFile, `import { Popover } from "@base-ui/react/popover";\nexport const A = Popover;`)).not.toContain("pialo(no-direct-base-ui-popups)");
  });
});
