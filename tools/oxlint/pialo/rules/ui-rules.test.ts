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

  test("no-hardcoded-ui-color flags palette classes and literal inline colors, allows semantic tokens", () => {
    expect(lintFixture(featureFile, `export const A = () => <div className="bg-blue-500" />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div className="bg-blue-500/[0.5]" />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div className={cn("p-2", "hover:text-red-600")} />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div className="border-[#abc]" />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div style={{ color: "#fff", backgroundColor: "rgb(1, 2, 3)" }} />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div style={{ boxShadow: "0 0 4px black" }} />;`)).toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div className="bg-surface-elevated text-foreground hover:bg-interactive-hover" style={{ color: "var(--primary-text)", backgroundColor: "color-mix(in srgb, var(--status-info) 8%, var(--surface-elevated))" }} />;`)).not.toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div className="border-[thin] shadow-[lg]" />;`)).not.toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(featureFile, `export const A = () => <div style={{ color: themeColor }}>use bg-blue-500 in prose</div>;`)).not.toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture("packages/ui/src/components/sample/Demo.test.tsx", `export const A = () => <div className="bg-blue-500" style={{ color: "#fff" }} />;`)).not.toContain("pialo(no-hardcoded-ui-color)");
    expect(lintFixture(primitiveFile, `export const A = () => <div className="bg-blue-500" />;`)).not.toContain("pialo(no-hardcoded-ui-color)");
  });

  test("no-control-size-override flags redundant shared-control overrides and allows variants and exceptions", () => {
    expect(lintFixture(featureFile, `import { Button } from "@/components/ui/button";\nexport const A = () => <Button size="icon" className="h-7 w-7 shrink-0">x</Button>;`)).toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Button as B } from "@/components/ui/button";\nexport const A = () => <B size="icon" className="size-7">x</B>;`)).toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Input } from "@/components/ui/input";\nexport const A = () => <Input className="w-full h-7" />;`)).toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { SelectTrigger } from "@/components/ui/select";\nexport const A = () => <SelectTrigger className="h-7 w-40" />;`)).toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Button } from "@/components/ui/button";\nexport const A = () => <Button size="sm" className="h-8">x</Button>;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Button } from "@/components/ui/button";\nexport const A = () => <Button size="icon" className="max-md:h-7 max-md:w-7">x</Button>;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Button } from "@/components/ui/button";\nexport const A = ({ compact }) => <Button size="icon" className={compact ? "h-7 w-7" : "h-8 w-8"}>x</Button>;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Input } from "@/components/ui/input";\nexport const A = () => <Input inputSize="compact" className="h-7" />;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `import { Button } from "./other";\nexport const A = () => <Button size="icon" className="h-7 w-7">x</Button>;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(featureFile, `export const A = () => <button className="h-7 w-7">x</button>;`)).not.toContain("pialo(no-control-size-override)");
    expect(lintFixture(primitiveFile, `import { Button } from "./button";\nexport const A = () => <Button size="icon" className="h-7 w-7">x</Button>;`)).not.toContain("pialo(no-control-size-override)");
  });
});
