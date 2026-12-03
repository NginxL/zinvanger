import { useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import DOMPurify from 'dompurify';
import { useTranslation } from 'react-i18next';

interface Props {
    text: string;
    onTextChange: (text: string) => void;
    disableTutorial?: boolean;
    showTutorial?: boolean;
    onConfirmTutorial?: () => void;
}

const htmlPattern = /<[a-z][^>]*>/i;

export default function DefinitionField({ text, onTextChange }: Props) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    // Dictionary meanings arrive as Anki field HTML; keep it for Anki but render it here instead of showing tags.
    const html = useMemo(() => (htmlPattern.test(text) ? DOMPurify.sanitize(text) : undefined), [text]);

    if (html !== undefined && !editing) {
        return (
            <Box
                role="button"
                tabIndex={0}
                onClick={(e) => !(e.target as HTMLElement).closest('summary, a') && setEditing(true)}
                onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
                sx={{
                    px: 1.5,
                    pt: 1,
                    pb: 1,
                    cursor: 'text',
                    borderTopLeftRadius: 4,
                    borderTopRightRadius: 4,
                    bgcolor: 'action.hover',
                    borderBottom: 1,
                    borderColor: 'divider',
                }}
            >
                <Typography variant="caption" color="text.secondary">
                    {t('ankiDialog.definition')}
                </Typography>
                <Box
                    sx={{ maxHeight: '12em', overflowY: 'auto', '& ol, & ul': { pl: 3, my: 0.5 } }}
                    dangerouslySetInnerHTML={{ __html: html }}
                />
            </Box>
        );
    }

    return (
        <TextField
            variant="filled"
            color="primary"
            multiline
            maxRows={8}
            fullWidth
            autoFocus={editing}
            label={t('ankiDialog.definition')}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            onBlur={() => setEditing(false)}
        />
    );
}
