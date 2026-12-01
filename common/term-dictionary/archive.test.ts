import { deflateSync, strToU8, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate';
import { openArchive } from '@project/common/term-dictionary/archive';
import { readZipDirectory, unpack } from '@project/common/term-dictionary/zip-directory';

const index = strToU8(JSON.stringify({ title: 'test', revision: '1', format: 3 }));
const goed = zipSync({
    'index.json': index,
    'term_bank_1.json': [strToU8('[["goed","","","",0,["x"],0,""]]'), { level: 0 }],
});
const terms = (archive: Uint8Array) =>
    [...openArchive(archive).banks()].flatMap((bank) => bank.entries.map((entry) => entry.term));

function at(archive: Uint8Array, text: string) {
    const offset = Buffer.from(archive).indexOf(text);
    if (offset < 0) throw new Error(`${text} is not in the archive`);
    return offset;
}

describe('dictionary ZIP directory', () => {
    it('reads stored and deflated banks in numeric order from a byte view', () => {
        const archive = zipSync({
            'term_bank_10.json': [strToU8('[]'), { level: 0 }],
            'index.json': strToU8(JSON.stringify({ title: 'test', revision: '1', format: 3 })),
            'term_bank_2.json': strToU8('[]'),
        });
        const padded = new Uint8Array(archive.length + 2);
        padded.set(archive, 1);
        const opened = openArchive(padded.subarray(1, -1));
        expect([...opened.banks()].map((bank) => bank.name)).toEqual(['term_bank_2.json', 'term_bank_10.json']);
    });

    it('rejects repeated dictionary filenames even when a streaming writer used data descriptors', () => {
        const chunks: Uint8Array[] = [];
        const zip = new Zip((error, chunk) => {
            if (error) throw error;
            chunks.push(chunk);
        });
        for (let i = 0; i < 2; i++) {
            const file = new ZipPassThrough('term_bank_1.json');
            zip.add(file);
            file.push(strToU8('[]'), true);
        }
        zip.end();
        expect(() => openArchive(Buffer.concat(chunks))).toThrow('duplicate entry term_bank_1.json');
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
        const chunks: Uint8Array[] = [];
        const zip = new Zip((error, chunk) => {
            if (error) throw error;
            chunks.push(chunk);
        });
        for (const [name, data] of [
            ['index.json', index],
            ['term_bank_1.json', strToU8('[["goed","","","",0,["x"],0,""]]')],
        ] as const) {
            const file = new ZipDeflate(name);
            zip.add(file);
            file.push(data, true);
        }
        zip.end();
        expect(terms(Buffer.concat(chunks))).toEqual(['goed']);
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
