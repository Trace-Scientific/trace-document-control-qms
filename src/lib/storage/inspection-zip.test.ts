import { describe, expect, it } from "vitest";
import { buildInspectionZip } from "./inspection-zip";

const timestamp = new Date("2026-12-08T10:00:00Z");

describe("inspection ZIP archive", () => {
  it("writes original file bytes and a valid central directory reference", () => {
    const entry = { path: "evidence/report.txt", bytes: new TextEncoder().encode("123456789") };
    const archive = Buffer.concat(buildInspectionZip([entry], timestamp));
    const directory = archive.readUInt32LE(archive.length - 6);
    expect(archive.readUInt32LE(0)).toBe(0x04034b50);
    expect(archive.readUInt32LE(14)).toBe(0xcbf43926);
    expect(archive.subarray(30, 30 + entry.path.length).toString()).toBe(entry.path);
    expect(archive.subarray(30 + entry.path.length, directory).toString()).toBe("123456789");
    expect(archive.readUInt32LE(directory)).toBe(0x02014b50);
    expect(archive.readUInt32LE(directory + 42)).toBe(0);
    expect(archive.readUInt32LE(archive.length - 22)).toBe(0x06054b50);
  });

  it("rejects unsafe or duplicate archive paths", () => {
    const entry = { path: "summary.html", bytes: new Uint8Array() };
    expect(() => buildInspectionZip([{ ...entry, path: "../summary.html" }], timestamp)).toThrow(/path/);
    expect(() => buildInspectionZip([entry, entry], timestamp)).toThrow(/repeated/);
  });
});
