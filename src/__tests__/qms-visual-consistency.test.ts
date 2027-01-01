import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("QMS visual consistency", () => {
  const globals = read("src/app/globals.css");
  const modernization = read("src/app/visual-modernization.css");
  const layout = read("src/app/layout.tsx");
  const help = read("src/components/help-center.module.css");
  const platform = read("src/components/platform-administration-shell.module.css");
  const workspaces = read("src/app/module-workspaces.css");
  const modules = read("src/app/sidebar-overlap-fix.css");

  it("defines the Documents visual system as shared design tokens", () => {
    for (const token of [
      "--navy:",
      "--blue:",
      "--surface:",
      "--surface-subtle:",
      "--surface-accent:",
      "--heading-font:",
      "--panel-radius:",
      "--panel-shadow:",
    ]) expect(globals).toContain(token);
  });

  it("uses shared QMS tokens in Help and Platform Administration", () => {
    expect(help).toContain("var(--heading-font)");
    expect(help).toContain("var(--surface-accent)");
    expect(help).toContain("var(--panel-radius)");
    expect(platform).toContain("var(--heading-font)");
    expect(platform).toMatch(/linear-gradient\(180deg,\s*var\(--navy\),\s*var\(--navy-deep\)\)/);
    expect(platform).toContain("var(--surface-accent)");
  });

  it("loads the shared Navy & Orange palette and preserves semantic status labels", () => {
    expect(layout).toMatch(/import ["']\.\/visual-modernization\.css["']/);
    for (const token of ["--navy: #142b43", "--brand-orange: #d67827", "--brand-orange-ink:", "--panel-radius:", "--control-radius:"])
      expect(modernization).toContain(token);
    expect(modernization).toContain('.folder-nav-item[aria-pressed="true"]');
    expect(modernization).toContain('.training-assignment-register');
    expect(modernization).toContain('white-space:nowrap');
  });


  it("keeps ordinary and supporting text highly readable on shared surfaces", () => {
    const token = (name: string) => {
      const found = modernization.match(new RegExp(`--${name}:\\s*([^;]+);`));
      if (!found) throw new Error(`Missing readability token: ${name}`);
      return found[1]!.trim();
    };
    const luminance = (color: string) => {
      const rgb = color.match(/[0-9a-f]{2}/gi)?.map((byte) => parseInt(byte, 16) / 255);
      if (!rgb || rgb.length !== 3) throw new Error(`Expected six-digit hex: ${color}`);
      const linear = rgb.map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
      return .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!;
    };
    const contrast = (a: string, b: string) => {
      const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (values[0]! + .05) / (values[1]! + .05);
    };
    for (const background of ["surface", "background", "surface-subtle", "surface-accent"]) {
      expect(contrast(token("ink"), token(background))).toBeGreaterThanOrEqual(7);
      expect(contrast(token("muted"), token(background))).toBeGreaterThanOrEqual(7);
    }
    for (const background of ["navy", "navy-deep"]) {
      expect(contrast(token("sidebar-muted"), token(background))).toBeGreaterThanOrEqual(7);
    }
    expect(contrast(token("blue"), token("surface"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("brand-orange-ink"), token("brand-orange-soft"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("navy"), token("brand-orange"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("muted"), "#eef0f4")).toBeGreaterThanOrEqual(4.5);
    expect(Number(token("body-weight"))).toBeGreaterThanOrEqual(500);
    expect(Number(token("support-weight"))).toBeGreaterThanOrEqual(600);
    expect(Number(token("heading-weight"))).toBeGreaterThanOrEqual(700);
    expect(modernization).toContain(".controlled-document-table td:first-child > span:not([class])");
    expect(modernization).toContain("prefers-contrast: more");
    expect(globals).toContain("td:first-child > span:not([class])");
  });

  it("keeps secondary QMS workspaces on the same surface system", () => {
    expect(workspaces).toContain("var(--surface-subtle)");
    expect(workspaces).toContain("var(--panel-shadow)");
    expect(modules).toContain("var(--surface-subtle)");
    expect(modules).toContain("var(--surface-accent)");
  });
});
