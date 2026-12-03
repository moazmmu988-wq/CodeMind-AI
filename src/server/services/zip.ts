import { crc32, inflateRawSync } from "node:zlib";
import { LIMITS, checkPath } from "./paths.ts";

export interface ZipFile { path: string; data: Buffer }
export interface ZipSkip { path: string; reason: string }
export interface ZipResult { files: ZipFile[]; skipped: ZipSkip[] }

export class ZipError extends Error {}

const EOCD_SIG = 0x06054b50, CEN_SIG = 0x02014b50, LOC_SIG = 0x04034b50;

/**
 * Minimal, defensive ZIP reader. Never writes to disk and never trusts declared sizes:
 * - stored (0) and deflate (8) only; encrypted, zip64, symlink entries are skipped
 * - declared size caps are checked before inflating; inflate is bounded by maxOutputLength
 * - actual size and CRC32 must match the central directory
 * - every path goes through checkPath (traversal, absolute, secrets, type whitelist)
 */
export function readZip(buf: Buffer): ZipResult {
  if (buf.length > LIMITS.maxZipBytes) throw new ZipError("zip_too_large");
  if (buf.length < 22) throw new ZipError("invalid_zip");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError("invalid_zip");
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) throw new ZipError("zip64_unsupported");
  if (total > LIMITS.maxZipEntries) throw new ZipError("too_many_entries");
  if (cdOff + cdSize > eocd) throw new ZipError("invalid_zip");

  const raw: ZipFile[] = [];
  const skipped: ZipSkip[] = [];
  let p = cdOff, budget = 0;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) throw new ZipError("invalid_zip");
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const externalAttr = buf.readUInt32LE(p + 38), lho = buf.readUInt32LE(p + 42);
    if (p + 46 + nameLen > buf.length) throw new ZipError("invalid_zip");
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString((flags & 0x800) ? "utf8" : "latin1");
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue; // directory entry
    const skip = (reason: string) => skipped.push({ path: name, reason });
    if (name.startsWith("__MACOSX/") || name.endsWith(".DS_Store")) continue;
    const check = checkPath(name);
    if (!check.ok) { skip(check.reason); continue; }
    if (flags & 1) { skip("encrypted"); continue; }
    if (((externalAttr >>> 16) & 0xf000) === 0xa000) { skip("symlink"); continue; }
    if (method !== 0 && method !== 8) { skip("unsupported_compression"); continue; }
    if (usize > LIMITS.maxFileBytes) { skip("file_too_large"); continue; }
    budget += usize;
    if (budget > LIMITS.maxProjectBytes) throw new ZipError("zip_content_too_large");
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== LOC_SIG) throw new ZipError("invalid_zip");
    const dataStart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (dataStart + csize > buf.length) throw new ZipError("invalid_zip");
    const comp = buf.subarray(dataStart, dataStart + csize);
    let data: Buffer;
    try {
      data = method === 0 ? Buffer.from(comp) : inflateRawSync(comp, { maxOutputLength: LIMITS.maxFileBytes });
    } catch { skip("corrupt_or_too_large"); continue; }
    if (data.length !== usize || crc32(data) !== crc) { skip("integrity_mismatch"); continue; }
    raw.push({ path: check.path, data });
  }

  // GitHub-style archives wrap everything in one top-level folder: strip it.
  const top = new Set(raw.map((f) => f.path.split("/")[0]));
  const wrapped = top.size === 1 && raw.every((f) => f.path.includes("/"));
  const files = wrapped ? raw.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) })) : raw;
  return { files, skipped };
}
