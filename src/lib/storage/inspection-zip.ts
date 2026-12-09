import { crc32 } from "node:zlib";

export type InspectionEntry = { path: string; bytes: Uint8Array<ArrayBuffer> };

export function buildInspectionZip(entries: InspectionEntry[], timestamp: Date) {
  // Small, uncompressed ZIP archives keep already-compressed evidence in its original bytes.
  const parts: Buffer<ArrayBuffer>[] = [];
  const directory: Buffer<ArrayBuffer>[] = [];
  const year = timestamp.getUTCFullYear();
  const dosDate = ((year - 1980) << 9) | ((timestamp.getUTCMonth() + 1) << 5) | timestamp.getUTCDate();
  const dosTime = (timestamp.getUTCHours() << 11) | (timestamp.getUTCMinutes() << 5) | (timestamp.getUTCSeconds() >> 1);
  let offset = 0;
  let directorySize = 0;
  const names = new Set<string>();
  if (year < 1980 || year > 2107 || entries.length > 0xffff) throw new Error("Unsupported inspection archive metadata");
  for (const entry of entries) {
    if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(entry.path) || names.has(entry.path)) {
      throw new Error("Invalid or repeated inspection archive path");
    }
    names.add(entry.path);
    const name = Buffer.from(entry.path, "utf8");
    const data = Buffer.from(entry.bytes.buffer, entry.bytes.byteOffset, entry.bytes.byteLength);
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    directorySize += central.length + name.length;
    offset += local.length + name.length + data.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return [...parts, ...directory, end];
}
