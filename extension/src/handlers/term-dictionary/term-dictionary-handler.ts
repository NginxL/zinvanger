import type { Command, Message, TermDictionaryLookupMessage } from '@project/common';
import { respondWith } from '@project/common/term-dictionary/client';
import type { TermDictionaryClient } from '@project/common/term-dictionary/client';

const isOffset = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** Lists and looks up the extension's imported dictionaries for content scripts and the web app. */
export default class TermDictionaryHandler {
    readonly sender = 'asbplayer-term-dictionary';
    readonly command = null;

    constructor(private readonly dictionaries: TermDictionaryClient) {}

    handle(command: Command<Message>, _sender: Browser.runtime.MessageSender, sendResponse: (response?: any) => void) {
        switch (command.message.command) {
            case 'term-dictionary-list':
                void respondWith(this.dictionaries.list()).then(sendResponse);
                return true;
            case 'term-dictionary-lookup': {
                // The web app's request arrives through a window-message relay: check its shape here.
                const { cue, span, language } = command.message as Partial<TermDictionaryLookupMessage>;
                if (
                    typeof cue !== 'string' ||
                    typeof language !== 'string' ||
                    !isOffset(span?.start) ||
                    !isOffset(span?.end)
                ) {
                    sendResponse({ error: 'builtInUnavailable' });
                    return false;
                }
                const request = { cue, span: { start: span.start, end: span.end }, language };
                void respondWith(this.dictionaries.lookup(request)).then(sendResponse);
                return true;
            }
        }
        return false;
    }
}
