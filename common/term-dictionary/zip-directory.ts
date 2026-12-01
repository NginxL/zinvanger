import { Inflate, strFromU8 } from 'fflate';

export interface ZipEntry {
    readonly name: string;
    readonly packed: Uint8Array;
    readonly originalSize: number;
    readonly method: number;
    readonly crc: number;
}

const invalid = (reason: string): never => {
    throw new Error(`Not a readable ZIP archive (${reason})`);
};

// ZIP records use little-endian lengths. ZIP64 replaces sentinel values with fields in extra record 0x0001.
export function readZipDirectory(bytes: Uint8Array, wanted: (name: string) => boolean): Map<string, ZipEntry> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (p: number) => view.getUint16(p, true);
    const u32 = (p: number) => view.getUint32(p, true);
    const u64 = (p: number) => {
        const value = Number(view.getBigUint64(p, true));
        return Number.isSafeInteger(value) ? value : invalid('ZIP64 field is too large');
    };

    let end = bytes.length - 22;
    const minEnd = Math.max(0, end - 65535);
    while (end >= minEnd && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) --end;
    if (end < minEnd) invalid('end of central directory is missing');
    if (u16(end + 4) || u16(end + 6)) invalid('multi-disk ZIP');
    let count = u16(end + 10);
    let offset = u32(end + 16);
    let directorySize = u32(end + 12);
    if (end >= 20 && u32(end - 20) === 0x07064b50) {
        if (u32(end - 16) !== 0 || u32(end - 4) > 1) invalid('multi-disk ZIP');
        const record = u64(end - 12);
        if (record + 56 > end - 20 || u32(record) !== 0x06064b50) invalid('invalid ZIP64 directory');
        count = u64(record + 32);
        directorySize = u64(record + 40);
        offset = u64(record + 48);
    }
    const start = offset;
    const limit = start + directorySize;
    if (limit > end || count > directorySize / 46) invalid('invalid central directory size');
    const entries = new Map<string, ZipEntry>();
    for (let i = 0; i < count; ++i) {
        const record = offset;
        if (record + 46 > limit || u32(record) !== 0x02014b50) invalid('invalid central directory entry');
        const nameStart = record + 46;
        const extraStart = nameStart + u16(record + 28);
        const extraEnd = extraStart + u16(record + 30);
        offset = extraEnd + u16(record + 32);
        if (offset > limit) invalid('truncated central directory entry');
        const name = strFromU8(bytes.subarray(nameStart, extraStart), true);
        if (!wanted(name)) continue;
        if (entries.has(name)) invalid(`duplicate entry ${name}`);
        let size = u32(record + 20);
        let originalSize = u32(record + 24);
        let local = u32(record + 42);
        if ([size, originalSize, local].includes(0xffffffff)) {
            let field = extraStart;
            while (field + 4 <= extraEnd && u16(field) !== 1) field += 4 + u16(field + 2);
            if (field + 4 > extraEnd) invalid('missing ZIP64 extra field');
            const fieldEnd = field + 4 + u16(field + 2);
            field += 4;
            const next = () => {
                if (field + 8 > fieldEnd || fieldEnd > extraEnd) invalid('truncated ZIP64 extra field');
                const value = u64(field);
                field += 8;
                return value;
            };
            if (originalSize === 0xffffffff) originalSize = next();
            if (size === 0xffffffff) size = next();
            if (local === 0xffffffff) local = next();
        }
        const method = u16(record + 10);
        if (method !== 0 && method !== 8) invalid(`${name}: unsupported compression method ${method}`);
        if (method === 0 && size !== originalSize) invalid(`${name}: inconsistent stored entry sizes`);
        if (local + 30 > start || u32(local) !== 0x04034b50) invalid(`${name}: invalid local header`);
        if (u16(record + 8) & 1 || u16(local + 6) & 1) invalid(`${name}: encrypted entry`);
        if (u16(local + 8) !== method) invalid(`${name}: inconsistent compression method`);
        const localName = bytes.subarray(local + 30, local + 30 + u16(local + 26));
        if (strFromU8(localName, true) !== name) invalid(`${name}: local header names another file`);
        const data = local + 30 + u16(local + 26) + u16(local + 28);
        if (data + size > start) invalid(`${name}: truncated entry data`);
        const crc = u32(record + 16);
        entries.set(name, { name, packed: bytes.subarray(data, data + size), originalSize, method, crc });
    }
    if (offset !== limit) invalid('central directory size does not match its entries');
    return entries;
}

// Slicing-by-4: table k holds the CRC of a byte followed by k zero bytes, so each step consumes four bytes.
const CRC_TABLES = new Int32Array(1024);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLES[n] = c;
}
for (let n = 256; n < 1024; n++) CRC_TABLES[n] = CRC_TABLES[CRC_TABLES[n - 256] & 0xff] ^ (CRC_TABLES[n - 256] >>> 8);

function crc32(data: Uint8Array) {
    const t = CRC_TABLES;
    let crc = -1;
    let i = 0;
    for (const end = data.length - 3; i < end; i += 4) {
        crc ^= data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
        crc = t[768 + (crc & 0xff)] ^ t[512 + ((crc >>> 8) & 0xff)] ^ t[256 + ((crc >>> 16) & 0xff)] ^ t[crc >>> 24];
    }
    for (; i < data.length; i++) crc = t[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    return ~crc >>> 0;
}

const INFLATE_CHUNK = 2 ** 16;

/** Stops as soon as the output passes the declared size, so a lying header cannot make it decode more. */
function inflate({ name, packed, originalSize }: ZipEntry) {
    const out = new Uint8Array(originalSize);
    let length = 0;
    const inflater = new Inflate((chunk) => {
        if (length + chunk.length > originalSize) invalid(`${name}: inconsistent decompressed size`);
        out.set(chunk, length);
        length += chunk.length;
    });
    for (let i = 0; ; i += INFLATE_CHUNK) {
        const final = i + INFLATE_CHUNK >= packed.length;
        inflater.push(packed.subarray(i, i + INFLATE_CHUNK), final);
        if (final) break;
    }
    if (length !== originalSize) invalid(`${name}: inconsistent decompressed size`);
    return out;
}

export function unpack(entry: ZipEntry): Uint8Array {
    const data = entry.method === 0 ? entry.packed : inflate(entry);
    if (crc32(data) !== entry.crc) invalid(`${entry.name}: CRC-32 does not match`);
    return data;
}
