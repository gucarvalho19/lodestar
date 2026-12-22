'use strict';
/**
 * A small reader of ZIP archives held in memory, for the archive of Build Planner files a guide site offers
 * (docs/decisoes.md D39). It only ever returns bytes: nothing is written to disk and an entry's path is never used as
 * a path (only its last part is kept, as a label). Stored and deflated entries; no ZIP64, no encryption, no multi-disk.
 * Every size is checked before and while inflating (`maxOutputLength`), so a crafted archive cannot grow past the caps.
 *
 * Pure Node.js (node:zlib only).
 */
const zlib = require('node:zlib');

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN = 22;
const EOCD_SEARCH = EOCD_MIN + 0xffff;

class ZipError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'ZipError';
    this.reason = reason;
  }
}

/** True when the bytes start like a ZIP archive (local file header, or the end record of an empty archive). */
function looksLikeZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  const sig = buf.readUInt32LE(0);
  return sig === LOCAL_SIG || sig === EOCD_SIG;
}

function baseName(name) {
  const parts = String(name).split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

/**
 * @param {Buffer} buf the whole archive
 * @param {object} [o]
 * @param {(name: string, path: string) => boolean} [o.accept] which entries to read (by file name and full entry path)
 * @param {number} [o.maxEntries] entries the archive may list at all
 * @param {number} [o.maxFiles] accepted entries to read
 * @param {number} [o.maxEntryBytes] uncompressed size of one entry
 * @param {number} [o.maxTotalBytes] uncompressed size of all accepted entries together
 * @returns {{ files: { name: string, data: Buffer }[], skipped: { name: string, reason: string }[], listed: number }}
 *   skipped reasons: not-accepted, encrypted, method, too-big, too-many, total-too-big, corrupt
 */
function readZip(buf, { accept = () => true, maxEntries = 400, maxFiles = 40, maxEntryBytes = 1024 * 1024, maxTotalBytes = 8 * 1024 * 1024 } = {}) {
  if (!looksLikeZip(buf)) throw new ZipError('not-a-zip', 'Not a ZIP archive.');
  let eocd = -1;
  for (let i = buf.length - EOCD_MIN; i >= Math.max(0, buf.length - EOCD_SEARCH); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('corrupt', 'The ZIP archive has no end record.');
  const disk = buf.readUInt16LE(eocd + 4);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('unsupported', 'ZIP64 and multi-disk archives are not read.');
  if (total > maxEntries) throw new ZipError('too-many-entries', `The ZIP archive lists ${total} entries (limit ${maxEntries}).`);
  if (cdOffset + cdSize > eocd) throw new ZipError('corrupt', 'The ZIP archive index is out of bounds.');

  const files = [];
  const skipped = [];
  let totalBytes = 0;
  let at = cdOffset;
  for (let n = 0; n < total; n++) {
    if (at + 46 > eocd || buf.readUInt32LE(at) !== CENTRAL_SIG) throw new ZipError('corrupt', 'The ZIP archive index is damaged.');
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const compSize = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const localOffset = buf.readUInt32LE(at + 42);
    if (at + 46 + nameLen > eocd) throw new ZipError('corrupt', 'The ZIP archive index is damaged.');
    const path = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (!path || path.endsWith('/') || path.endsWith('\\')) continue; // a folder
    const name = baseName(path);
    const skip = (reason) => skipped.push({ name, reason });
    if (!name || !accept(name, path)) {
      skip('not-accepted');
      continue;
    }
    if (flags & 0x1) {
      skip('encrypted');
      continue;
    }
    if (method !== 0 && method !== 8) {
      skip('method');
      continue;
    }
    if (size > maxEntryBytes || compSize > maxEntryBytes * 4 || size === 0xffffffff || compSize === 0xffffffff) {
      skip('too-big');
      continue;
    }
    if (files.length >= maxFiles) {
      skip('too-many');
      continue;
    }
    if (totalBytes + size > maxTotalBytes) {
      skip('total-too-big');
      continue;
    }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) {
      skip('corrupt');
      continue;
    }
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (start + compSize > buf.length) {
      skip('corrupt');
      continue;
    }
    const packed = buf.subarray(start, start + compSize);
    let data;
    try {
      data = method === 0 ? Buffer.from(packed) : zlib.inflateRawSync(packed, { maxOutputLength: maxEntryBytes });
    } catch {
      skip('corrupt');
      continue;
    }
    if (data.length !== size || (typeof zlib.crc32 === 'function' && zlib.crc32(data) >>> 0 !== crc >>> 0)) {
      skip('corrupt');
      continue;
    }
    totalBytes += data.length;
    files.push({ name, data });
  }
  return { files, skipped, listed: total };
}

module.exports = { readZip, looksLikeZip, ZipError };
