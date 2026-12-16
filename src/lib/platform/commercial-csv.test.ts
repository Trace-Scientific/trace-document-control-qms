import { describe, expect, it } from "vitest";
import { commercialCsv } from "./commercial-csv";

describe("commercial CSV", () => {
  it("escapes quotes, commas and multiline fields", () => {
    expect(commercialCsv([["a,b", 'a"b', "a\nb", null, 123]])).toBe('"a,b","a""b","a\nb","","123"\r\n');
  });
  it("neutralizes formula prefixes including leading whitespace", () => {
    for (const value of ["=1+1", "+1", "-1", "@SUM(A1)", "  =1", "\ttext", "\rtext", "\uFEFF=1"]) {
      expect(commercialCsv([[value]])).toBe('"' + "'" + value + '"\r\n');
    }
  });
  it("preserves numeric negative values and ordinary text", () => {
    expect(commercialCsv([[-10, "Lab A", "USD"]])).toBe('"-10","Lab A","USD"\r\n');
  });
});
