import React from 'react';
import { DraftProjectName } from '@/components/chat/DraftProjectName';

const TRAILING_FULLWIDTH_PUNCT = /([？！。])$/;
const LEADING_FULLWIDTH_PUNCT = /^[？！。，、；：]/;

export const renderGreetingPunctuation = (text: string, attachToPrevious = false): React.ReactNode => {
    const prefix = attachToPrevious && LEADING_FULLWIDTH_PUNCT.test(text) ? '\u2060' : '';
    const match = TRAILING_FULLWIDTH_PUNCT.exec(text);
    if (!match) return prefix ? `${prefix}${text}` : text;
    return (
        <>
            {prefix}{text.slice(0, match.index)}
            <span className="-me-[0.45em]">{match[1]}</span>
        </>
    );
};

export const renderDraftTitle = (title: string, projectLabel: string | null): React.ReactNode => {
    if (!projectLabel) return renderGreetingPunctuation(title);
    const projectIndex = title.indexOf(projectLabel);
    if (projectIndex === -1) return renderGreetingPunctuation(title);

    const before = title.slice(0, projectIndex);
    const after = title.slice(projectIndex + projectLabel.length);
    return (
        <>
            {before}
            <DraftProjectName label={projectLabel} />
            {renderGreetingPunctuation(after, true)}
        </>
    );
};
