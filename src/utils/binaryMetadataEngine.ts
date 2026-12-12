/**
 * Pure, zero-dependency binary metadata writers & round-trip parsers for local browser/edge conversions.
 * Supports:
 *  - JPEG: APP1 EXIF (Little-Endian TIFF IFD0 + optional GPS IFD) + COM location marker
 *  - PNG:  CRC-32-verified tEXt chunks inserted cleanly before IEND
 *  - WebP: RIFF EXIF chunk (auto-promotes VP8/VP8L to VP8X with EXIF flag bit when needed)
 *  - WAV:  RIFF LIST/INFO metadata chunk (INAM, IART, IPRD, ICRD, IGNR, ICMT, ICOP, ITRK, ISFT)
 */

export interface ImageBinaryMetadata {
  artist?: string;
  copyright?: string;
  description?: string;
  software?: string;
  dateTime?: string;
  gpsLat?: number;
  gpsLng?: number;
  locationName?: string;
}

export interface WavBinaryMetadata {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  genre?: string;
  comment?: string;
  copyright?: string;
  track?: string;
  composer?: string;
  language?: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function toAsciiNullTerminated(value: string): Uint8Array {
  // Keep printable ASCII/Latin-1 bytes cleanly terminated by NUL (TIFF ASCII type)
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const raw = enc.encode(clean);
  const out = new Uint8Array(raw.length + 1);
  out.set(raw, 0);
  out[raw.length] = 0;
  return out;
}

function formatExifDateTime(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  // Normalize YYYY-MM-DD[ HH:MM[:SS]] to EXIF standard YYYY:MM:DD HH:MM:SS
  const m = trimmed.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return undefined;
  const [, y, mo, d, hh = '00', mm = '00', ss = '00'] = m;
  return `${y}:${mo}:${d} ${hh}:${mm}:${ss}`;
}

export function decimalDegreesToDmsRationals(decimalDeg: number): Array<[number, number]> {
  const abs = Math.abs(decimalDeg);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const secFloat = (minFloat - min) * 60;
  const secScaled = Math.round(secFloat * 10000);
  return [
    [deg, 1],
    [min, 1],
    [secScaled, 10000],
  ];
}

export function hasAnyImageMetadata(meta: ImageBinaryMetadata | undefined): boolean {
  if (!meta) return false;
  return Boolean(
    meta.artist ||
      meta.copyright ||
      meta.description ||
      meta.software ||
      meta.dateTime ||
      meta.locationName ||
      (typeof meta.gpsLat === 'number' &&
        Number.isFinite(meta.gpsLat) &&
        typeof meta.gpsLng === 'number' &&
        Number.isFinite(meta.gpsLng))
  );
}

/**
 * Builds a standards-compliant Little-Endian TIFF payload for EXIF (IFD0 + optional GPS IFD).
 */
export function buildExifTiffPayload(meta: ImageBinaryMetadata): Uint8Array {
  interface RawIfdEntry {
    tag: number;
    type: number; // 2 = ASCII, 4 = LONG, 5 = RATIONAL
    count: number;
    inlineBytes?: Uint8Array;
    externalBytes?: Uint8Array;
  }

  const ifd0Entries: RawIfdEntry[] = [];
  const pushAscii = (list: RawIfdEntry[], tag: number, val: string | undefined) => {
    if (!val || !val.trim()) return;
    const bytes = toAsciiNullTerminated(val);
    if (bytes.length <= 4) {
      const padded = new Uint8Array(4);
      padded.set(bytes, 0);
      list.push({ tag, type: 2, count: bytes.length, inlineBytes: padded });
    } else {
      list.push({ tag, type: 2, count: bytes.length, externalBytes: bytes });
    }
  };

  pushAscii(ifd0Entries, 0x010e, meta.description);
  pushAscii(ifd0Entries, 0x0131, meta.software);
  pushAscii(ifd0Entries, 0x0132, formatExifDateTime(meta.dateTime));
  pushAscii(ifd0Entries, 0x013b, meta.artist);
  pushAscii(ifd0Entries, 0x8298, meta.copyright);

  const hasGps =
    typeof meta.gpsLat === 'number' &&
    Number.isFinite(meta.gpsLat) &&
    typeof meta.gpsLng === 'number' &&
    Number.isFinite(meta.gpsLng);

  const gpsEntries: RawIfdEntry[] = [];
  if (hasGps) {
    const latRef = meta.gpsLat! >= 0 ? 'N' : 'S';
    const lngRef = meta.gpsLng! >= 0 ? 'E' : 'W';
    const latDms = decimalDegreesToDmsRationals(meta.gpsLat!);
    const lngDms = decimalDegreesToDmsRationals(meta.gpsLng!);

    const encodeRationals = (rats: Array<[number, number]>): Uint8Array => {
      const buf = new Uint8Array(rats.length * 8);
      const dv = new DataView(buf.buffer);
      rats.forEach(([num, den], i) => {
        dv.setUint32(i * 8, num >>> 0, true);
        dv.setUint32(i * 8 + 4, den >>> 0, true);
      });
      return buf;
    };

    pushAscii(gpsEntries, 0x0001, latRef);
    gpsEntries.push({ tag: 0x0002, type: 5, count: 3, externalBytes: encodeRationals(latDms) });
    pushAscii(gpsEntries, 0x0003, lngRef);
    gpsEntries.push({ tag: 0x0004, type: 5, count: 3, externalBytes: encodeRationals(lngDms) });

    // Reserve GPS IFD pointer tag in IFD0 (offset patched once IFD0 data size is known)
    ifd0Entries.push({ tag: 0x8825, type: 4, count: 1, inlineBytes: new Uint8Array(4) });
  }

  ifd0Entries.sort((a, b) => a.tag - b.tag);
  gpsEntries.sort((a, b) => a.tag - b.tag);

  // Layout:
  // [0..7] TIFF Header ("II", 0x002A, offset=8)
  // [8..]  IFD0: 2B count + N*12B entries + 4B nextIfd(0)
  //        IFD0 external data values (padded to even byte)
  //        GPS IFD (if present): 2B count + M*12B entries + 4B nextIfd(0)
  //        GPS IFD external data values
  const ifd0Start = 8;
  const ifd0Size = 2 + ifd0Entries.length * 12 + 4;
  let cursor = ifd0Start + ifd0Size;

  const ifd0ExtOffsets = new Map<number, number>();
  for (const e of ifd0Entries) {
    if (e.externalBytes) {
      ifd0ExtOffsets.set(e.tag, cursor);
      cursor += e.externalBytes.length + (e.externalBytes.length % 2);
    }
  }

  const gpsIfdStart = hasGps ? cursor : 0;
  const gpsExtOffsets = new Map<number, number>();
  if (hasGps) {
    const gpsIfdSize = 2 + gpsEntries.length * 12 + 4;
    cursor += gpsIfdSize;
    for (const e of gpsEntries) {
      if (e.externalBytes) {
        gpsExtOffsets.set(e.tag, cursor);
        cursor += e.externalBytes.length + (e.externalBytes.length % 2);
      }
    }
  }

  const totalBytes = cursor;
  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  // TIFF Header (Little-Endian)
  out[0] = 0x49; // 'I'
  out[1] = 0x49; // 'I'
  dv.setUint16(2, 0x002a, true);
  dv.setUint32(4, ifd0Start, true);

  // Write IFD0
  dv.setUint16(ifd0Start, ifd0Entries.length, true);
  ifd0Entries.forEach((e, idx) => {
    const off = ifd0Start + 2 + idx * 12;
    dv.setUint16(off, e.tag, true);
    dv.setUint16(off + 2, e.type, true);
    dv.setUint32(off + 4, e.count, true);
    if (e.tag === 0x8825 && hasGps) {
      dv.setUint32(off + 8, gpsIfdStart, true);
    } else if (e.inlineBytes) {
      out.set(e.inlineBytes, off + 8);
    } else if (e.externalBytes) {
      const valOff = ifd0ExtOffsets.get(e.tag)!;
      dv.setUint32(off + 8, valOff, true);
      out.set(e.externalBytes, valOff);
    }
  });
  dv.setUint32(ifd0Start + 2 + ifd0Entries.length * 12, 0, true);

  // Write GPS IFD
  if (hasGps) {
    dv.setUint16(gpsIfdStart, gpsEntries.length, true);
    gpsEntries.forEach((e, idx) => {
      const off = gpsIfdStart + 2 + idx * 12;
      dv.setUint16(off, e.tag, true);
      dv.setUint16(off + 2, e.type, true);
      dv.setUint32(off + 4, e.count, true);
      if (e.inlineBytes) {
        out.set(e.inlineBytes, off + 8);
      } else if (e.externalBytes) {
        const valOff = gpsExtOffsets.get(e.tag)!;
        dv.setUint32(off + 8, valOff, true);
        out.set(e.externalBytes, valOff);
      }
    });
    dv.setUint32(gpsIfdStart + 2 + gpsEntries.length * 12, 0, true);
  }

  return out;
}

/**
 * Parses a TIFF EXIF payload (Little-Endian or Big-Endian) back into structured ImageBinaryMetadata.
 */
export function parseExifTiffPayload(tiff: Uint8Array): ImageBinaryMetadata {
  const result: ImageBinaryMetadata = {};
  if (tiff.length < 14) return result;
  const littleEndian = tiff[0] === 0x49 && tiff[1] === 0x49;
  const bigEndian = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!littleEndian && !bigEndian) return result;

  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  if (dv.getUint16(2, littleEndian) !== 42) return result;
  const ifd0Off = dv.getUint32(4, littleEndian);
  if (ifd0Off + 2 > tiff.length) return result;

  const readAscii = (entryOff: number, count: number): string => {
    if (count <= 0) return '';
    const start = count <= 4 ? entryOff + 8 : dv.getUint32(entryOff + 8, littleEndian);
    if (start + count > tiff.length) return '';
    let end = start + count;
    while (end > start && tiff[end - 1] === 0) end--;
    return dec.decode(tiff.subarray(start, end)).trim();
  };

  const readRationals3 = (entryOff: number): number | undefined => {
    const start = dv.getUint32(entryOff + 8, littleEndian);
    if (start + 24 > tiff.length) return undefined;
    const dNum = dv.getUint32(start, littleEndian);
    const dDen = dv.getUint32(start + 4, littleEndian) || 1;
    const mNum = dv.getUint32(start + 8, littleEndian);
    const mDen = dv.getUint32(start + 12, littleEndian) || 1;
    const sNum = dv.getUint32(start + 16, littleEndian);
    const sDen = dv.getUint32(start + 20, littleEndian) || 1;
    return Number((dNum / dDen + mNum / mDen / 60 + sNum / sDen / 3600).toFixed(6));
  };

  const count0 = dv.getUint16(ifd0Off, littleEndian);
  let gpsIfdOff = 0;

  for (let i = 0; i < count0; i++) {
    const eOff = ifd0Off + 2 + i * 12;
    if (eOff + 12 > tiff.length) break;
    const tag = dv.getUint16(eOff, littleEndian);
    const count = dv.getUint32(eOff + 4, littleEndian);
    if (tag === 0x010e) result.description = readAscii(eOff, count);
    else if (tag === 0x0131) result.software = readAscii(eOff, count);
    else if (tag === 0x0132) result.dateTime = readAscii(eOff, count);
    else if (tag === 0x013b) result.artist = readAscii(eOff, count);
    else if (tag === 0x8298) result.copyright = readAscii(eOff, count);
    else if (tag === 0x8825) gpsIfdOff = dv.getUint32(eOff + 8, littleEndian);
  }

  if (gpsIfdOff > 0 && gpsIfdOff + 2 <= tiff.length) {
    const gpsCount = dv.getUint16(gpsIfdOff, littleEndian);
    let latRef = 'N';
    let lngRef = 'E';
    let latVal: number | undefined;
    let lngVal: number | undefined;

    for (let i = 0; i < gpsCount; i++) {
      const eOff = gpsIfdOff + 2 + i * 12;
      if (eOff + 12 > tiff.length) break;
      const tag = dv.getUint16(eOff, littleEndian);
      const count = dv.getUint32(eOff + 4, littleEndian);
      if (tag === 0x0001) latRef = readAscii(eOff, count) || 'N';
      else if (tag === 0x0002) latVal = readRationals3(eOff);
      else if (tag === 0x0003) lngRef = readAscii(eOff, count) || 'E';
      else if (tag === 0x0004) lngVal = readRationals3(eOff);
    }

    if (latVal !== undefined) result.gpsLat = latRef === 'S' ? -latVal : latVal;
    if (lngVal !== undefined) result.gpsLng = lngRef === 'W' ? -lngVal : lngVal;
  }

  return result;
}

/**
 * Injects valid APP1 EXIF (+ optional COM location marker) into a JPEG binary.
 * Replaces any existing APP1 EXIF / COM segments so previous metadata is cleanly overwritten.
 */
export function injectJpegExifMetadata(jpegBytes: Uint8Array, meta: ImageBinaryMetadata): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }

  // Strip existing APP1 ("Exif\0\0") and COM segments before injecting fresh metadata
  const keptSegments: Uint8Array[] = [];
  let pos = 2;
  while (pos + 4 <= jpegBytes.length && jpegBytes[pos] === 0xff) {
    const marker = jpegBytes[pos + 1];
    if (marker === 0xda || marker === 0xd9) {
      // SOS (Start of Scan) or EOI: copy rest of stream verbatim
      keptSegments.push(jpegBytes.subarray(pos));
      pos = jpegBytes.length;
      break;
    }
    const segLen = (jpegBytes[pos + 2] << 8) | jpegBytes[pos + 3];
    if (segLen < 2 || pos + 2 + segLen > jpegBytes.length) {
      keptSegments.push(jpegBytes.subarray(pos));
      pos = jpegBytes.length;
      break;
    }
    const isExifApp1 =
      marker === 0xe1 &&
      segLen >= 8 &&
      jpegBytes[pos + 4] === 0x45 && // 'E'
      jpegBytes[pos + 5] === 0x78 && // 'x'
      jpegBytes[pos + 6] === 0x69 && // 'i'
      jpegBytes[pos + 7] === 0x66 && // 'f'
      jpegBytes[pos + 8] === 0x00 &&
      jpegBytes[pos + 9] === 0x00;
    const isCom = marker === 0xfe;

    if (!isExifApp1 && !isCom) {
      keptSegments.push(jpegBytes.subarray(pos, pos + 2 + segLen));
    }
    pos += 2 + segLen;
  }
  if (pos < jpegBytes.length) {
    keptSegments.push(jpegBytes.subarray(pos));
  }

  const injectedSegments: Uint8Array[] = [];
  if (hasAnyImageMetadata(meta)) {
    const tiff = buildExifTiffPayload(meta);
    const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"
    const app1Len = 2 + exifHeader.length + tiff.length;
    if (app1Len <= 65535) {
      const app1 = new Uint8Array(2 + app1Len);
      app1[0] = 0xff;
      app1[1] = 0xe1;
      app1[2] = (app1Len >> 8) & 0xff;
      app1[3] = app1Len & 0xff;
      app1.set(exifHeader, 4);
      app1.set(tiff, 4 + exifHeader.length);
      injectedSegments.push(app1);
    }
  }

  if (meta.locationName && meta.locationName.trim()) {
    const comBytes = enc.encode(`Location: ${meta.locationName.trim()}`);
    const comLen = 2 + comBytes.length;
    if (comLen <= 65535) {
      const com = new Uint8Array(2 + comLen);
      com[0] = 0xff;
      com[1] = 0xfe;
      com[2] = (comLen >> 8) & 0xff;
      com[3] = comLen & 0xff;
      com.set(comBytes, 4);
      injectedSegments.push(com);
    }
  }

  const totalLen =
    2 +
    injectedSegments.reduce((s, b) => s + b.length, 0) +
    keptSegments.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(totalLen);
  out[0] = 0xff;
  out[1] = 0xd8;
  let offset = 2;
  for (const seg of injectedSegments) {
    out.set(seg, offset);
    offset += seg.length;
  }
  for (const seg of keptSegments) {
    out.set(seg, offset);
    offset += seg.length;
  }
  return out;
}

/**
 * Reads EXIF (APP1) and Location comment (COM) metadata back from a JPEG binary.
 */
export function readJpegExifMetadata(jpegBytes: Uint8Array): ImageBinaryMetadata {
  let result: ImageBinaryMetadata = {};
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return result;
  }
  let pos = 2;
  while (pos + 4 <= jpegBytes.length && jpegBytes[pos] === 0xff) {
    const marker = jpegBytes[pos + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const segLen = (jpegBytes[pos + 2] << 8) | jpegBytes[pos + 3];
    if (segLen < 2 || pos + 2 + segLen > jpegBytes.length) break;
    if (
      marker === 0xe1 &&
      segLen >= 10 &&
      jpegBytes[pos + 4] === 0x45 &&
      jpegBytes[pos + 5] === 0x78 &&
      jpegBytes[pos + 6] === 0x69 &&
      jpegBytes[pos + 7] === 0x66 &&
      jpegBytes[pos + 8] === 0x00 &&
      jpegBytes[pos + 9] === 0x00
    ) {
      const tiff = jpegBytes.subarray(pos + 10, pos + 2 + segLen);
      result = { ...result, ...parseExifTiffPayload(tiff) };
    } else if (marker === 0xfe && segLen > 2) {
      const comment = dec.decode(jpegBytes.subarray(pos + 4, pos + 2 + segLen)).trim();
      if (comment.startsWith('Location:')) {
        result.locationName = comment.slice('Location:'.length).trim();
      }
    }
    pos += 2 + segLen;
  }
  return result;
}

// ── PNG tEXt Chunk Writer & Reader (with IEEE 802.3 CRC-32) ────────────────

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function makePngChunk(type4: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type4.charCodeAt(i);
  chunk.set(data, 8);
  const crc = computeCrc32(chunk.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc, false);
  return chunk;
}

/**
 * Injects standard PNG `tEXt` metadata chunks right before `IEND`.
 * Replaces any pre-existing `tEXt` chunks so previous tags are cleanly overwritten.
 */
export function injectPngTextMetadata(pngBytes: Uint8Array, meta: ImageBinaryMetadata): Uint8Array {
  if (!isPng(pngBytes)) return pngBytes;

  const kvPairs: Array<[string, string]> = [];
  if (meta.artist) kvPairs.push(['Author', meta.artist]);
  if (meta.copyright) kvPairs.push(['Copyright', meta.copyright]);
  if (meta.description) kvPairs.push(['Description', meta.description]);
  if (meta.software) kvPairs.push(['Software', meta.software]);
  if (meta.dateTime) kvPairs.push(['Creation Time', formatExifDateTime(meta.dateTime) || meta.dateTime]);
  if (meta.locationName) kvPairs.push(['Location', meta.locationName]);
  if (
    typeof meta.gpsLat === 'number' &&
    Number.isFinite(meta.gpsLat) &&
    typeof meta.gpsLng === 'number' &&
    Number.isFinite(meta.gpsLng)
  ) {
    kvPairs.push(['GPS', `${meta.gpsLat.toFixed(6)}, ${meta.gpsLng.toFixed(6)}`]);
  }

  const textChunks = kvPairs.map(([key, val]) => {
    const keyBytes = enc.encode(key);
    const valBytes = enc.encode(val.replace(/[\u0000-\u001f\u007f]/g, ' ').trim());
    const data = new Uint8Array(keyBytes.length + 1 + valBytes.length);
    data.set(keyBytes, 0);
    data[keyBytes.length] = 0;
    data.set(valBytes, keyBytes.length + 1);
    return makePngChunk('tEXt', data);
  });

  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let injected = false;

  while (pos + 12 <= pngBytes.length) {
    const len = dv.getUint32(pos, false);
    const totalChunkLen = 12 + len;
    if (pos + totalChunkLen > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7]
    );
    if (type === 'IEND') {
      if (!injected) {
        parts.push(...textChunks);
        injected = true;
      }
      parts.push(pngBytes.subarray(pos, pos + totalChunkLen));
      pos += totalChunkLen;
      break;
    }
    if (type !== 'tEXt' && type !== 'eXIf') {
      parts.push(pngBytes.subarray(pos, pos + totalChunkLen));
    }
    pos += totalChunkLen;
  }

  if (!injected) {
    parts.push(...textChunks);
  }

  const totalSize = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalSize);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Reads PNG `tEXt` chunks back with strict CRC-32 verification.
 */
export function readPngTextMetadata(pngBytes: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isPng(pngBytes)) return out;
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  while (pos + 12 <= pngBytes.length) {
    const len = dv.getUint32(pos, false);
    if (pos + 12 + len > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7]
    );
    if (type === 'tEXt') {
      const storedCrc = dv.getUint32(pos + 8 + len, false);
      const calcCrc = computeCrc32(pngBytes.subarray(pos + 4, pos + 8 + len));
      if (storedCrc === calcCrc) {
        const data = pngBytes.subarray(pos + 8, pos + 8 + len);
        const nulIdx = data.indexOf(0);
        if (nulIdx > 0) {
          const key = dec.decode(data.subarray(0, nulIdx));
          const val = dec.decode(data.subarray(nulIdx + 1));
          out[key] = val;
        }
      }
    }
    pos += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

// ── WebP RIFF EXIF Chunk Writer & Reader ───────────────────────────────────

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function writeFourCC(target: Uint8Array, offset: number, code: string): void {
  for (let i = 0; i < 4; i++) target[offset + i] = code.charCodeAt(i);
}

/**
 * Injects an `EXIF` chunk into a WebP RIFF container, promoting simple VP8/VP8L to VP8X if needed.
 */
export function injectWebpExifMetadata(
  webpBytes: Uint8Array,
  meta: ImageBinaryMetadata,
  canvasWidth = 0,
  canvasHeight = 0
): Uint8Array {
  if (
    webpBytes.length < 20 ||
    readFourCC(webpBytes, 0) !== 'RIFF' ||
    readFourCC(webpBytes, 8) !== 'WEBP' ||
    !hasAnyImageMetadata(meta)
  ) {
    return webpBytes;
  }

  const dv = new DataView(webpBytes.buffer, webpBytes.byteOffset, webpBytes.byteLength);
  const chunks: Array<{ fourCC: string; payload: Uint8Array }> = [];
  let pos = 12;
  let hasVp8x = false;
  let hasAlpha = false;
  let width = canvasWidth;
  let height = canvasHeight;

  while (pos + 8 <= webpBytes.length) {
    const fourCC = readFourCC(webpBytes, pos);
    const size = dv.getUint32(pos + 4, true);
    const end = Math.min(webpBytes.length, pos + 8 + size);
    const payload = webpBytes.subarray(pos + 8, end);
    if (fourCC === 'VP8X') hasVp8x = true;
    if (fourCC === 'ALPH') hasAlpha = true;
    if (fourCC === 'VP8 ' && payload.length >= 10 && (!width || !height)) {
      const pdv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      width = pdv.getUint16(6, true) & 0x3fff;
      height = pdv.getUint16(8, true) & 0x3fff;
    } else if (fourCC === 'VP8L' && payload.length >= 5 && (!width || !height)) {
      const bits =
        payload[1] | (payload[2] << 8) | (payload[3] << 16) | ((payload[4] & 0x3f) << 24);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
      if ((payload[4] & 0x10) !== 0) hasAlpha = true;
    }
    if (fourCC !== 'EXIF') {
      chunks.push({ fourCC, payload });
    }
    pos += 8 + size + (size % 2);
  }

  if (!hasVp8x) {
    if (!width || !height) return webpBytes;
    const vp8xPayload = new Uint8Array(10);
    // Bit 3 (0x08) = EXIF metadata present; Bit 4 (0x10) = Alpha present
    vp8xPayload[0] = 0x08 | (hasAlpha ? 0x10 : 0);
    const wMinus1 = Math.max(0, width - 1);
    const hMinus1 = Math.max(0, height - 1);
    vp8xPayload[4] = wMinus1 & 0xff;
    vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
    vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
    vp8xPayload[7] = hMinus1 & 0xff;
    vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
    vp8xPayload[9] = (hMinus1 >> 16) & 0xff;
    chunks.unshift({ fourCC: 'VP8X', payload: vp8xPayload });
  } else {
    const vp8xChunk = chunks.find((c) => c.fourCC === 'VP8X');
    if (vp8xChunk && vp8xChunk.payload.length >= 1) {
      const copy = new Uint8Array(vp8xChunk.payload);
      copy[0] |= 0x08;
      vp8xChunk.payload = copy;
    }
  }

  const tiff = buildExifTiffPayload(meta);
  chunks.push({ fourCC: 'EXIF', payload: tiff });

  const bodySize = chunks.reduce((sum, c) => sum + 8 + c.payload.length + (c.payload.length % 2), 0);
  const totalSize = 12 + bodySize;
  const out = new Uint8Array(totalSize);
  const odv = new DataView(out.buffer);
  writeFourCC(out, 0, 'RIFF');
  odv.setUint32(4, 4 + bodySize, true);
  writeFourCC(out, 8, 'WEBP');

  let offset = 12;
  for (const c of chunks) {
    writeFourCC(out, offset, c.fourCC);
    odv.setUint32(offset + 4, c.payload.length, true);
    out.set(c.payload, offset + 8);
    offset += 8 + c.payload.length + (c.payload.length % 2);
  }
  return out;
}

/**
 * Reads back the EXIF TIFF chunk from a WebP binary.
 */
export function readWebpExifMetadata(webpBytes: Uint8Array): ImageBinaryMetadata {
  if (
    webpBytes.length < 20 ||
    readFourCC(webpBytes, 0) !== 'RIFF' ||
    readFourCC(webpBytes, 8) !== 'WEBP'
  ) {
    return {};
  }
  const dv = new DataView(webpBytes.buffer, webpBytes.byteOffset, webpBytes.byteLength);
  let pos = 12;
  while (pos + 8 <= webpBytes.length) {
    const fourCC = readFourCC(webpBytes, pos);
    const size = dv.getUint32(pos + 4, true);
    if (fourCC === 'EXIF' && pos + 8 + size <= webpBytes.length) {
      let payload = webpBytes.subarray(pos + 8, pos + 8 + size);
      // Some encoders prefix WebP EXIF with "Exif\0\0"
      if (
        payload.length > 6 &&
        payload[0] === 0x45 &&
        payload[1] === 0x78 &&
        payload[2] === 0x69 &&
        payload[3] === 0x66 &&
        payload[4] === 0x00 &&
        payload[5] === 0x00
      ) {
        payload = payload.subarray(6);
      }
      return parseExifTiffPayload(payload);
    }
    pos += 8 + size + (size % 2);
  }
  return {};
}

/**
 * Strips ONLY GPS coordinates and Location comments from a JPEG binary while preserving
 * all other EXIF tags (Artist, Copyright, Description, Software, DateTime).
 */
export function stripJpegGpsOnly(jpegBytes: Uint8Array, extraOverrides?: Partial<ImageBinaryMetadata>): Uint8Array {
  const existing = readJpegExifMetadata(jpegBytes);
  const cleaned: ImageBinaryMetadata = {
    artist: extraOverrides?.artist ?? existing.artist,
    copyright: extraOverrides?.copyright ?? existing.copyright,
    description: extraOverrides?.description ?? existing.description,
    software: extraOverrides?.software ?? existing.software,
    dateTime: extraOverrides?.dateTime ?? existing.dateTime,
    // Intentionally drop gpsLat, gpsLng, and locationName
  };
  return injectJpegExifMetadata(jpegBytes, cleaned);
}

/**
 * Strips ONLY GPS & Location tEXt chunks from a PNG binary while keeping Author, Copyright,
 * Description, Software, and Creation Time intact.
 */
export function stripPngGpsOnly(pngBytes: Uint8Array, extraOverrides?: Partial<ImageBinaryMetadata>): Uint8Array {
  const existing = readPngTextMetadata(pngBytes);
  const cleaned: ImageBinaryMetadata = {
    artist: extraOverrides?.artist ?? existing['Author'],
    copyright: extraOverrides?.copyright ?? existing['Copyright'],
    description: extraOverrides?.description ?? existing['Description'],
    software: extraOverrides?.software ?? existing['Software'],
    dateTime: extraOverrides?.dateTime ?? existing['Creation Time'],
  };
  return injectPngTextMetadata(pngBytes, cleaned);
}

/**
 * Strips ONLY GPS tags from a WebP RIFF EXIF chunk while preserving all non-GPS EXIF tags.
 */
export function stripWebpGpsOnly(
  webpBytes: Uint8Array,
  canvasWidth = 0,
  canvasHeight = 0,
  extraOverrides?: Partial<ImageBinaryMetadata>
): Uint8Array {
  const existing = readWebpExifMetadata(webpBytes);
  const cleaned: ImageBinaryMetadata = {
    artist: extraOverrides?.artist ?? existing.artist,
    copyright: extraOverrides?.copyright ?? existing.copyright,
    description: extraOverrides?.description ?? existing.description,
    software: extraOverrides?.software ?? existing.software,
    dateTime: extraOverrides?.dateTime ?? existing.dateTime,
  };
  if (!hasAnyImageMetadata(cleaned)) {
    // Strip the EXIF chunk cleanly if no non-GPS tags remain
    if (
      webpBytes.length < 20 ||
      readFourCC(webpBytes, 0) !== 'RIFF' ||
      readFourCC(webpBytes, 8) !== 'WEBP'
    ) {
      return webpBytes;
    }
    const dv = new DataView(webpBytes.buffer, webpBytes.byteOffset, webpBytes.byteLength);
    const chunks: Array<{ fourCC: string; payload: Uint8Array }> = [];
    let pos = 12;
    while (pos + 8 <= webpBytes.length) {
      const fourCC = readFourCC(webpBytes, pos);
      const size = dv.getUint32(pos + 4, true);
      const end = Math.min(webpBytes.length, pos + 8 + size);
      const payload = webpBytes.subarray(pos + 8, end);
      if (fourCC !== 'EXIF') {
        if (fourCC === 'VP8X' && payload.length >= 1) {
          const copy = new Uint8Array(payload);
          copy[0] &= ~0x08; // Clear EXIF flag bit
          chunks.push({ fourCC, payload: copy });
        } else {
          chunks.push({ fourCC, payload });
        }
      }
      pos += 8 + size + (size % 2);
    }
    const bodySize = chunks.reduce((sum, c) => sum + 8 + c.payload.length + (c.payload.length % 2), 0);
    const out = new Uint8Array(12 + bodySize);
    const odv = new DataView(out.buffer);
    writeFourCC(out, 0, 'RIFF');
    odv.setUint32(4, 4 + bodySize, true);
    writeFourCC(out, 8, 'WEBP');
    let offset = 12;
    for (const c of chunks) {
      writeFourCC(out, offset, c.fourCC);
      odv.setUint32(offset + 4, c.payload.length, true);
      out.set(c.payload, offset + 8);
      offset += 8 + c.payload.length + (c.payload.length % 2);
    }
    return out;
  }
  return injectWebpExifMetadata(webpBytes, cleaned, canvasWidth, canvasHeight);
}

// ── WAV RIFF LIST/INFO Metadata Writer & Reader ────────────────────────────

const WAV_INFO_TAG_MAP: Array<[keyof WavBinaryMetadata, string]> = [
  ['title', 'INAM'],
  ['artist', 'IART'],
  ['album', 'IPRD'],
  ['year', 'ICRD'],
  ['genre', 'IGNR'],
  ['comment', 'ICMT'],
  ['copyright', 'ICOP'],
  ['track', 'ITRK'],
  ['composer', 'ISFT'],
  ['language', 'ILNG'],
];

/**
 * Appends a valid RIFF `LIST` (`INFO`) metadata chunk to a WAV binary and updates the RIFF size header.
 */
export function appendWavInfoMetadata(wavBytes: Uint8Array, meta: WavBinaryMetadata): Uint8Array {
  if (
    wavBytes.length < 44 ||
    readFourCC(wavBytes, 0) !== 'RIFF' ||
    readFourCC(wavBytes, 8) !== 'WAVE'
  ) {
    return wavBytes;
  }

  const subchunks: Uint8Array[] = [];
  for (const [key, fourCC] of WAV_INFO_TAG_MAP) {
    const raw = meta[key];
    if (!raw || !raw.trim()) continue;
    const strBytes = toAsciiNullTerminated(raw);
    const pad = strBytes.length % 2;
    const sub = new Uint8Array(8 + strBytes.length + pad);
    const sdv = new DataView(sub.buffer);
    writeFourCC(sub, 0, fourCC);
    sdv.setUint32(4, strBytes.length, true);
    sub.set(strBytes, 8);
    subchunks.push(sub);
  }

  if (subchunks.length === 0) return wavBytes;

  const infoPayloadSize = 4 + subchunks.reduce((s, b) => s + b.length, 0);
  const listChunk = new Uint8Array(8 + infoPayloadSize);
  const ldv = new DataView(listChunk.buffer);
  writeFourCC(listChunk, 0, 'LIST');
  ldv.setUint32(4, infoPayloadSize, true);
  writeFourCC(listChunk, 8, 'INFO');

  let cursor = 12;
  for (const sub of subchunks) {
    listChunk.set(sub, cursor);
    cursor += sub.length;
  }

  const basePad = wavBytes.length % 2;
  const out = new Uint8Array(wavBytes.length + basePad + listChunk.length);
  out.set(wavBytes, 0);
  out.set(listChunk, wavBytes.length + basePad);

  const odv = new DataView(out.buffer);
  odv.setUint32(4, out.length - 8, true);
  return out;
}

/**
 * Parses RIFF `LIST/INFO` metadata tags back from a WAV binary.
 */
export function readWavInfoMetadata(wavBytes: Uint8Array): WavBinaryMetadata {
  const result: WavBinaryMetadata = {};
  if (
    wavBytes.length < 44 ||
    readFourCC(wavBytes, 0) !== 'RIFF' ||
    readFourCC(wavBytes, 8) !== 'WAVE'
  ) {
    return result;
  }

  const reverseMap: Record<string, keyof WavBinaryMetadata> = {};
  for (const [key, fourCC] of WAV_INFO_TAG_MAP) {
    reverseMap[fourCC] = key;
  }

  const dv = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  let pos = 12;
  while (pos + 8 <= wavBytes.length) {
    const fourCC = readFourCC(wavBytes, pos);
    const size = dv.getUint32(pos + 4, true);
    if (fourCC === 'LIST' && size >= 4 && pos + 12 <= wavBytes.length) {
      const listType = readFourCC(wavBytes, pos + 8);
      if (listType === 'INFO') {
        let subPos = pos + 12;
        const listEnd = Math.min(wavBytes.length, pos + 8 + size);
        while (subPos + 8 <= listEnd) {
          const subTag = readFourCC(wavBytes, subPos);
          const subSize = dv.getUint32(subPos + 4, true);
          const dataEnd = Math.min(listEnd, subPos + 8 + subSize);
          let trimEnd = dataEnd;
          while (trimEnd > subPos + 8 && wavBytes[trimEnd - 1] === 0) trimEnd--;
          const val = dec.decode(wavBytes.subarray(subPos + 8, trimEnd)).trim();
          const field = reverseMap[subTag];
          if (field && val) {
            result[field] = val;
          }
          subPos += 8 + subSize + (subSize % 2);
        }
      }
    }
    pos += 8 + size + (size % 2);
  }

  return result;
}
