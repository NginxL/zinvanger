import { strToU8, Zip, ZipPassThrough, zipSync } from 'fflate';
import { openArchive } from '@project/common/term-dictionary/archive';
import { readZipDirectory, unpack } from '@project/common/term-dictionary/zip-directory';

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
});
