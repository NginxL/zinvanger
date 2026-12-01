import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import { alpha, useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import SafeContent from '@project/common/components/SafeContent';
import { distinctLemma, selectedSense } from '@project/common/living-subtitle/living-subtitle-controller';
import type { LookupResult } from '@project/common/term-dictionary';
import { senseNodes } from '@project/common/term-dictionary/render';
import type {
    LivingSubtitleDefinitionResult,
    LivingSubtitleResult,
    SenseSelection,
} from '@project/common/living-subtitle/living-subtitle-controller';

export type LivingSubtitleAction =
    | 'mine'
    | 'known'
    | 'close-word'
    | 'escape'
    | 'retry-definition'
    | ({ readonly type: 'select-sense' } & SenseSelection);

interface Props {
    readonly word: string;
    readonly definition: LivingSubtitleDefinitionResult;
    readonly mining: LivingSubtitleResult;
    /** Absent when the word cannot be marked known. */
    readonly known?: LivingSubtitleResult;
    readonly onAction: (action: LivingSubtitleAction) => void;
}

const glass = (mode: 'light' | 'dark') => (mode === 'dark' ? 'rgba(28, 24, 38, 0.94)' : 'rgba(252, 249, 255, 0.96)');

type Found = Extract<LookupResult, { kind: 'found' }>;

/** One choosable meaning per sense, grouped by the dictionary entry it belongs to; arrow keys move the choice. */
function Meanings({
    lookup,
    selected,
    onSelect,
}: {
    readonly lookup: Found;
    readonly selected: SenseSelection;
    readonly onSelect: (selection: SenseSelection) => void;
}) {
    const { t } = useTranslation();
    const options = lookup.candidates.flatMap((candidate, c) =>
        candidate.senses.map((_, s) => ({ candidate: c, sense: s }))
    );
    const current = options.findIndex((o) => o.candidate === selected.candidate && o.sense === selected.sense);
    const radios = useRef<(HTMLElement | null)[]>([]);
    const move = (by: number) => {
        const next = (current + by + options.length) % options.length;
        onSelect(options[next]);
        radios.current[next]?.focus();
    };
    return (
        <Box
            role="radiogroup"
            aria-label={t('livingSubtitle.meanings')}
            onKeyDown={(e) => {
                const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
                if (by === undefined) return;
                e.preventDefault();
                move(by);
            }}
        >
            {lookup.candidates.map((candidate, c) => (
                <Box key={c} sx={{ '& + &': { mt: 1 } }}>
                    {lookup.candidates.length > 1 && (
                        <Typography
                            variant="overline"
                            component="div"
                            sx={{ lineHeight: 1.6, color: 'text.secondary' }}
                        >
                            {candidate.form}
                        </Typography>
                    )}
                    {candidate.senses.map((sense, s) => {
                        const index = options.findIndex((o) => o.candidate === c && o.sense === s);
                        const checked = index === current;
                        return (
                            <Box
                                key={s}
                                ref={(element: HTMLElement | null) => {
                                    radios.current[index] = element;
                                }}
                                role="radio"
                                aria-checked={checked}
                                tabIndex={checked ? 0 : -1}
                                onClick={() => onSelect({ candidate: c, sense: s })}
                                sx={{
                                    cursor: 'pointer',
                                    pl: 1.25,
                                    py: 0.5,
                                    borderLeft: 2,
                                    borderColor: checked ? 'primary.main' : 'transparent',
                                    bgcolor: (theme) => (checked ? alpha(theme.palette.primary.main, 0.08) : undefined),
                                    '&:focus-visible': { outline: 1, outlineColor: 'primary.main' },
                                }}
                            >
                                <Typography variant="caption" component="div" color="text.secondary">
                                    <Box component="strong" sx={{ color: 'text.primary' }}>
                                        {sense.headword}
                                    </Box>
                                    {[
                                        sense.via && t('livingSubtitle.via', { form: sense.via }),
                                        sense.definitionTags,
                                        sense.dictionary,
                                    ]
                                        .filter(Boolean)
                                        .map((label) => ` · ${label}`)}
                                </Typography>
                                <Box
                                    sx={{
                                        fontSize: '0.95rem',
                                        lineHeight: 1.45,
                                        whiteSpace: 'pre-line',
                                        overflowWrap: 'anywhere',
                                        '& ol, & ul': { m: 0, pl: 2.5 },
                                        '& details': { fontSize: '0.85rem', color: 'text.secondary' },
                                        '& summary': { cursor: 'pointer' },
                                    }}
                                >
                                    <SafeContent nodes={senseNodes(sense)} />
                                </Box>
                            </Box>
                        );
                    })}
                </Box>
            ))}
        </Box>
    );
}

/** The word card: a clicked word's meanings to choose from, Known and Mine, with the word as the card's target. */
export default function LivingSubtitleCard({ word, definition, mining, known, onAction }: Props) {
    const { t } = useTranslation();
    const theme = useTheme();
    const lemma = distinctLemma(word, selectedSense(definition)?.sense.headword);
    const found =
        definition.status === 'success' && definition.lookup.kind === 'found'
            ? { lookup: definition.lookup, selected: definition.selected }
            : undefined;
    return (
        <Box
            role="dialog"
            aria-label={word}
            sx={{
                bgcolor: glass(theme.palette.mode),
                color: 'text.primary',
                border: 1,
                borderColor: alpha(theme.palette.text.primary, 0.16),
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)', // must fit inside the frame's padding: its edge clips it
                borderRadius: 3,
                px: 2.25,
                pt: 1.75,
                pb: 1.5,
                width: 300,
                maxWidth: '100%',
                maxHeight: 360,
                overflowY: 'auto',
                textAlign: 'left',
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography
                        component="strong"
                        sx={{ display: 'block', fontSize: '1.3rem', fontWeight: 700, lineHeight: 1.2 }}
                    >
                        {word}
                        {lemma && (
                            <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>
                                {' → '}
                                {lemma}
                            </Box>
                        )}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {t('livingSubtitle.meaningInContext')}
                    </Typography>
                </Box>
                <IconButton
                    size="small"
                    aria-label={t('livingSubtitle.closeWord')}
                    onClick={() => onAction('close-word')}
                    sx={{ mt: -0.5, mr: -1, color: 'text.secondary' }}
                >
                    ×
                </IconButton>
            </Box>
            <Box
                sx={{
                    mt: 1.25,
                    mb: 1.5,
                    minHeight: 24,
                    // a list of meanings marks the selected one instead
                    ...(found ? {} : { pl: 1.25, borderLeft: 2, borderColor: 'primary.main' }),
                }}
            >
                {definition.status === 'pending' && (
                    <Typography variant="body2" color="text.secondary">
                        <CircularProgress size={12} sx={{ mr: 1 }} />
                        {t('livingSubtitle.loading')}
                    </Typography>
                )}
                {found && (
                    <Meanings
                        lookup={found.lookup}
                        selected={found.selected}
                        onSelect={(selection) => onAction({ type: 'select-sense', ...selection })}
                    />
                )}
                {definition.status === 'success' && !found && (
                    <Typography sx={{ fontSize: '0.95rem', lineHeight: 1.45 }}>
                        {t('livingSubtitle.noResult')}
                    </Typography>
                )}
                {definition.status === 'error' && (
                    <Typography variant="body2" color="error">
                        {t(`livingSubtitle.error.${definition.message}`, { defaultValue: definition.message })}{' '}
                        <Button size="small" onClick={() => onAction('retry-definition')}>
                            {t('livingSubtitle.retry')}
                        </Button>
                    </Typography>
                )}
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1 }}>
                {known && (
                    <Button
                        variant="outlined"
                        size="small"
                        sx={{ borderRadius: 99, px: 2 }}
                        // wait for the meaning: its forms are what the save stores
                        disabled={
                            known.status === 'pending' || known.status === 'success' || definition.status === 'pending'
                        }
                        onClick={() => onAction('known')}
                    >
                        {t(
                            known.status === 'pending'
                                ? 'livingSubtitle.markingKnown'
                                : known.status === 'success'
                                  ? 'livingSubtitle.markedKnown'
                                  : 'livingSubtitle.known'
                        )}
                    </Button>
                )}
                <Button
                    variant="contained"
                    size="small"
                    sx={{ borderRadius: 99, px: 2 }}
                    // wait for the meaning, so the card is not mined without its definition
                    disabled={mining.status === 'pending' || definition.status === 'pending'}
                    onClick={() => onAction('mine')}
                >
                    {t(
                        mining.status === 'pending'
                            ? 'livingSubtitle.mining'
                            : mining.status === 'success'
                              ? 'livingSubtitle.mined'
                              : 'livingSubtitle.mine'
                    )}
                </Button>
            </Box>
            <Box role="status" aria-live="polite">
                {known?.status === 'error' && (
                    <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                        {t('livingSubtitle.error.known')}{' '}
                        <Button size="small" onClick={() => onAction('known')}>
                            {t('livingSubtitle.retry')}
                        </Button>
                    </Typography>
                )}
                {mining.status === 'error' && (
                    <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                        {t('livingSubtitle.error.mining', { message: mining.message })}
                    </Typography>
                )}
            </Box>
        </Box>
    );
}
