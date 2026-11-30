import { strFromU8, unzipSync } from 'fflate';
import type { UnzipFileInfo } from 'fflate';
import { parseIndex, parseTermBank, parseTermMetaBank } from '@project/common/term-dictionary/format';
import type { DictionaryIndex, FrequencyEntry, TermEntry } from '@project/common/term-dictionary/format';

export interface ArchiveLimits {
    /** Largest declared unpacked size of one entry. fflate never inflates past the declared size. */
    readonly maxEntryBytes: number;
    /** Sum of the declared unpacked sizes of the entries the importer reads. */
    readonly maxTotalBytes: number;
    /** Largest unpacked/packed ratio of an entry over 1 MiB. */
    readonly maxRatio: number;
}

// Real WTY archives: nl-nl 38 MB largest bank, 316 MB total, ratio 14; de-de 53 MB, 640 MB, ratio 18.6.
export const defaultArchiveLimits: ArchiveLimits = {
    maxEntryBytes: 128 * 2 ** 20,
    maxTotalBytes: 2 * 2 ** 30,
    maxRatio: 100,
};

const RATIO_FLOOR_BYTES = 2 ** 20;
const TERM_BANK = /^term_bank_(\d+)\.json$/;
const META_BANK = /^term_meta_bank_(\d+)\.json$/;

export type ArchiveBank =
    | { readonly kind: 'terms'; readonly name: string; readonly entries: TermEntry[] }
    | { readonly kind: 'frequencies'; readonly name: string; readonly entries: FrequencyEntry[] };

export interface DictionaryArchive {
    readonly index: DictionaryIndex;
    readonly bankCount: number;
    /** Yields one parsed bank at a time, so peak memory is the ZIP plus one bank. */
    banks(): Generator<ArchiveBank>;
}

const bankNumber = (name: string) => Number((TERM_BANK.exec(name) ?? META_BANK.exec(name))![1]);

function readJson(bytes: Uint8Array, name: string): unknown {
    let file: Uint8Array | undefined;
    try {
        file = unzipSync(bytes, { filter: (f) => f.name === name })[name];
    } catch (e) {
        throw new Error(`${name}: could not decompress (${(e as Error).message})`);
    }
    try {
        return JSON.parse(strFromU8(file));
    } catch (e) {
        throw new Error(`${name}: invalid JSON (${(e as Error).message})`);
    }
}

/** Reads the archive's central directory and index, checking the size caps before anything is inflated. */
export function openArchive(bytes: Uint8Array, limits: ArchiveLimits = defaultArchiveLimits): DictionaryArchive {
    const entries: UnzipFileInfo[] = [];
    try {
        unzipSync(bytes, {
            filter: (f) => {
                if (f.name === 'index.json' || TERM_BANK.test(f.name) || META_BANK.test(f.name)) entries.push(f);
                return false;
            },
        });
    } catch (e) {
        throw new Error(`Not a readable ZIP archive (${(e as Error).message})`);
    }
    let total = 0;
    for (const f of entries) {
        if (f.originalSize > limits.maxEntryBytes) {
            throw new Error(
                `${f.name} unpacks to ${f.originalSize} bytes, over the ${limits.maxEntryBytes} byte limit`
            );
        }
        if (f.originalSize > RATIO_FLOOR_BYTES && f.originalSize > f.size * limits.maxRatio) {
            throw new Error(`${f.name} is compressed more than ${limits.maxRatio}x, which looks like a ZIP bomb`);
        }
        total += f.originalSize;
    }
    if (total > limits.maxTotalBytes) {
        throw new Error(`The dictionary unpacks to ${total} bytes, over the ${limits.maxTotalBytes} byte limit`);
    }
    if (!entries.some((f) => f.name === 'index.json')) {
        throw new Error('index.json is missing; is this a Yomitan dictionary?');
    }
    const index = parseIndex(readJson(bytes, 'index.json'));
    const banks = entries
        .map((f) => f.name)
        .filter((name) => name !== 'index.json')
        .sort((a, b) => Number(META_BANK.test(a)) - Number(META_BANK.test(b)) || bankNumber(a) - bankNumber(b));
    if (banks.length === 0) throw new Error('The dictionary has no term or term meta banks');
    return {
        index,
        bankCount: banks.length,
        *banks() {
            for (const name of banks) {
                const json = readJson(bytes, name);
                yield TERM_BANK.test(name)
                    ? { kind: 'terms', name, entries: parseTermBank(json, name) }
                    : { kind: 'frequencies', name, entries: parseTermMetaBank(json, name) };
            }
        },
    };
}
