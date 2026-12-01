import { inflateSync, strFromU8 } from 'fflate';

export interface ZipEntry {
    readonly name: string;
    readonly packed: Uint8Array;
    readonly originalSize: number;
    readonly method: number;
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
        const data = local + 30 + u16(local + 26) + u16(local + 28);
        if (data + size > start) invalid(`${name}: truncated entry data`);
        entries.set(name, { name, packed: bytes.subarray(data, data + size), originalSize, method });
    }
    return entries;
}

export function unpack(entry: ZipEntry): Uint8Array {
    if (entry.method === 0) return entry.packed;
    // One byte of slack distinguishes an exact decode from output truncated at the declared limit.
    const decoded = inflateSync(entry.packed, { out: new Uint8Array(entry.originalSize + 1) });
    if (decoded.length !== entry.originalSize) invalid(`${entry.name}: inconsistent decompressed size`);
    return decoded;
}
