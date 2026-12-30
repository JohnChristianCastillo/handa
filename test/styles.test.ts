/// <reference types="vite/types/importMeta.d.ts" />
import { describe, expect, it } from "vitest";

const sheets = import.meta.glob<string>("../src/client/**/*.css", { eager: true, query: "?raw", import: "default" });

describe("the style sheets", () => {
  it("never say `border-image: none`, which the build turns into an empty rule", () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(10);
    const wrong = Object.entries(sheets).flatMap(([file, css]) => (/border-image:\s*none/.test(css) ? [file] : []));
    expect(wrong, "write `border-image-source: none`").toEqual([]);
  });
});
