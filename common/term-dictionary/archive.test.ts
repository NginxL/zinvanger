import { crc32 } from 'node:zlib';
import { deflateSync, strToU8, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate';
import { openArchive } from '@project/common/term-dictionary/archive';
import { readZipDirectory, unpack } from '@project/common/term-dictionary/zip-directory';

const index = JSON.stringify({ title: 'test', revision: '1', format: 3 });
const goedBank = '[["goed","","","",0,["x"],0,""]]';
const goed = zipSync({
    'index.json': strToU8(index),
    'term_bank_1.json': [strToU8(goedBank), { level: 0 }],
});
const terms = (archive: Uint8Array) =>
    [...openArchive(archive).banks()].flatMap((bank) => bank.entries.map((entry) => entry.term));

function at(archive: Uint8Array, text: string) {
    const offset = Buffer.from(archive).indexOf(text);
    if (offset < 0) throw new Error(`${text} is not in the archive`);
    return offset;
}

/** Writes each file with a streaming writer, which defers sizes to data descriptors. */
function stream(files: [name: string, text: string][], File: typeof ZipDeflate | typeof ZipPassThrough) {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((error, chunk) => {
        if (error) throw error;
        chunks.push(chunk);
    });
    for (const [name, text] of files) {
        const file = new File(name);
        zip.add(file);
        file.push(strToU8(text), true);
    }
    zip.end();
    return Buffer.concat(chunks);
}

const uint = (size: 2 | 4) => (value: number) => {
    const bytes = Buffer.alloc(size);
    bytes.writeUIntLE(value, 0, size);
    return bytes;
};
const u16 = uint(2);
const u32 = uint(4);
const u64 = (value: number | bigint) => {
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(BigInt(value));
    return bytes;
};
const cat = (...parts: Uint8Array[]) => Buffer.concat(parts);
const zip64Field = (values: (number | bigint)[]) => cat(u16(1), u16(values.length * 8), ...values.map(u64));
const timestampField = cat(u16(0x5455), u16(5), Buffer.alloc(5));

/**
 * Writes stored files whose central directory entries move every size and offset into a ZIP64 extra field, behind a
 * ZIP64 end record and locator. `extra` builds each entry's extra block from [unpacked size, packed size, offset].
 */
function zip64(files: Record<string, string>, extra = (values: number[]) => cat(timestampField, zip64Field(values))) {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const [name, text] of Object.entries(files)) {
        const fileName = Buffer.from(name);
        const data = Buffer.from(text);
        const crc = crc32(data);
        const extraField = extra([data.length, data.length, offset]);
        const local = cat(
            cat(u32(0x04034b50), u16(45), u16(0), u16(0), u32(0), u32(crc), u32(data.length), u32(data.length)),
            cat(u16(fileName.length), u16(0), fileName, data)
        );
        centrals.push(
            cat(
                cat(u32(0x02014b50), u16(45), u16(45), u16(0), u16(0), u32(0), u32(crc), u32(0xffffffff)),
                cat(u32(0xffffffff), u16(fileName.length), u16(extraField.length), u16(0), u16(0), u16(0), u32(0)),
                cat(u32(0xffffffff), fileName, extraField)
            )
        );
        locals.push(local);
        offset += local.length;
    }
    const directory = cat(...centrals);
    const count = centrals.length;
    return cat(
        ...locals,
        directory,
        cat(u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0)),
        cat(u64(count), u64(count), u64(directory.length), u64(offset)),
        cat(u32(0x07064b50), u32(0), u64(offset + directory.length), u32(1)),
        cat(u32(0x06054b50), u16(0), u16(0), u16(0xffff), u16(0xffff), u32(0xffffffff), u32(0xffffffff), u16(0))
    );
}

const dictionary = { 'index.json': index, 'term_bank_1.json': goedBank };

/** Copies `goed` and edits its bytes, given where `name`'s local header and directory entry and the end record start. */
function tamper(
    edit: (view: DataView, offsets: { local: number; central: number; end: number }) => void,
    name = 'term_bank_1.json'
) {
    const copy = goed.slice();
    const bytes = Buffer.from(copy);
    const offsets = { local: bytes.indexOf(name) - 30, central: bytes.lastIndexOf(name) - 46, end: copy.length - 22 };
    edit(new DataView(copy.buffer), offsets);
    return copy;
}

describe('dictionary ZIP directory', () => {
    it('reads stored and deflated banks in numeric order from a byte view', () => {
        const archive = zipSync({
            'term_bank_10.json': [strToU8('[]'), { level: 0 }],
            'index.json': strToU8(index),
            'term_bank_2.json': strToU8('[]'),
        });
        const padded = new Uint8Array(archive.length + 2);
        padded.set(archive, 1);
        const opened = openArchive(padded.subarray(1, -1));
        expect([...opened.banks()].map((bank) => bank.name)).toEqual(['term_bank_2.json', 'term_bank_10.json']);
    });

    it('rejects repeated dictionary filenames even when a streaming writer used data descriptors', () => {
        const repeated = stream(
            [
                ['term_bank_1.json', '[]'],
                ['term_bank_1.json', '[]'],
            ],
            ZipPassThrough
        );
        expect(() => openArchive(repeated)).toThrow('duplicate entry term_bank_1.json');
    });

    it('checks that a decoded entry exactly fills its declared size', () => {
        const archive = zipSync({ hello: strToU8('some text to decompress') });
        const entry = readZipDirectory(archive, () => true).get('hello')!;
        expect(unpack(entry)).toEqual(strToU8('some text to decompress'));
        for (const delta of [-1, 1]) {
            expect(() => unpack({ ...entry, originalSize: entry.originalSize + delta })).toThrow(
                'inconsistent decompressed size'
            );
        }
    });

    it('reads a streamed archive whose local headers defer sizes to data descriptors', () => {
        expect(terms(stream(Object.entries(dictionary), ZipDeflate))).toEqual(['goed']);
    });

    it('reads a ZIP64 archive whose sizes and offsets sit in extra fields', () => {
        expect(terms(zip64(dictionary))).toEqual(['goed']);
    });

    it.each([
        [
            'a ZIP64 size past the safe integer range',
            zip64(dictionary, ([, packed, offset]) => zip64Field([2n ** 63n, packed, offset])),
            'ZIP64 field is too large',
        ],
        [
            'an entry without its ZIP64 extra field',
            zip64(dictionary, () => timestampField),
            'missing ZIP64 extra field',
        ],
        [
            'a ZIP64 extra field shorter than its sentinels need',
            zip64(dictionary, (values) => zip64Field(values.slice(0, 2))),
            'truncated ZIP64 extra field',
        ],
        [
            'a ZIP64 extra field longer than the extra block',
            zip64(dictionary, ([size]) => Buffer.concat([u16(1), u16(24), u64(size)])),
            'truncated ZIP64 extra field',
        ],
    ])('rejects %s', (_, archive, message) => {
        expect(() => openArchive(archive)).toThrow(message);
    });

    it.each([
        ['a locator that declares several disks', -26, 'multi-disk ZIP'],
        ['a locator that points somewhere other than the ZIP64 end record', -34, 'invalid ZIP64 directory'],
    ])('rejects %s', (_, from, message) => {
        const archive = zip64(dictionary);
        archive.writeUInt32LE(2, archive.length + from);
        expect(() => openArchive(archive)).toThrow(message);
    });

    it.each([
        ['a truncated download', goed.subarray(0, -1), 'end of central directory is missing'],
        ['a multi-disk end record', tamper((v, { end }) => v.setUint16(end + 4, 1, true)), 'multi-disk ZIP'],
        [
            'a central directory larger than the archive',
            tamper((v, { end }) => v.setUint32(end + 12, 0xffff, true)),
            'invalid central directory size',
        ],
        [
            'a central directory entry without its signature',
            tamper((v, { central }) => v.setUint32(central, 0, true)),
            'invalid central directory entry',
        ],
        [
            'a filename running past the central directory',
            tamper((v, { central }) => v.setUint16(central + 28, 0xffff, true)),
            'truncated central directory entry',
        ],
        [
            'an entry encrypted in the central directory',
            tamper((v, { central }) => v.setUint16(central + 8, 1, true)),
            'term_bank_1.json: encrypted entry',
        ],
        [
            'an entry encrypted in its local header',
            tamper((v, { local }) => v.setUint16(local + 6, 1, true)),
            'term_bank_1.json: encrypted entry',
        ],
        [
            'an unsupported compression method',
            tamper((v, { central }) => v.setUint16(central + 10, 12, true)),
            'term_bank_1.json: unsupported compression method 12',
        ],
        [
            'a local header with another compression method',
            tamper((v, { local }) => v.setUint16(local + 8, 8, true)),
            'term_bank_1.json: inconsistent compression method',
        ],
        [
            'a stored entry whose sizes disagree',
            tamper((v, { central }) => v.setUint32(central + 24, goedBank.length + 1, true)),
            'term_bank_1.json: inconsistent stored entry sizes',
        ],
        [
            'a local header offset into the central directory',
            tamper((v, { central }) => v.setUint32(central + 42, central, true)),
            'term_bank_1.json: invalid local header',
        ],
        [
            'entry data that runs into the central directory',
            tamper((v, { central }) => v.setUint32(central + 20, 0xffff, true), 'index.json'),
            'index.json: truncated entry data',
        ],
    ])('rejects %s', (_, archive, message) => {
        expect(() => openArchive(archive)).toThrow(message);
    });

    it('rejects a changed payload byte by its CRC-32', () => {
        expect(terms(goed)).toEqual(['goed']);
        const changed = goed.slice();
        changed[at(changed, 'goed')] = 'f'.charCodeAt(0);
        expect(() => terms(changed)).toThrow('term_bank_1.json: CRC-32 does not match');
    });

    it('rejects an end record that declares fewer entries than the central directory holds', () => {
        const fewer = goed.slice();
        const view = new DataView(fewer.buffer);
        const end = fewer.length - 22;
        view.setUint16(end + 8, 1, true);
        view.setUint16(end + 10, 1, true);
        expect(() => openArchive(fewer)).toThrow('central directory size does not match its entries');
    });

    it('rejects a local header whose filename differs from the central directory', () => {
        const renamed = goed.slice();
        // The first copy of a name is the local header's; the central directory comes last.
        renamed[at(renamed, 'term_bank_1.json') + 'term_bank_'.length] = '9'.charCodeAt(0);
        expect(() => openArchive(renamed)).toThrow('term_bank_1.json: local header names another file');
    });

    it('stops decoding once the output passes the declared size', () => {
        let seed = 1;
        const noise = Uint8Array.from({ length: 8 * 2 ** 20 }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
        // Cut after 1 MiB: decoding past the first chunks would fail on the missing end instead of on the size.
        const packed = deflateSync(noise, { level: 0 }).subarray(0, 2 ** 20);
        expect(() => unpack({ name: 'bomb', packed, originalSize: 16, method: 8, crc: 0 })).toThrow(
            'bomb: inconsistent decompressed size'
        );
    });
});
