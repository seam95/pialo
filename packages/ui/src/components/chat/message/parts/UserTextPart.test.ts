import { describe, expect, test } from 'bun:test';
import type { Root, RootContent } from 'mdast';
import remarkParse from 'remark-parse';
import { defaultRemarkPlugins } from 'streamdown';
import { unified } from 'unified';

import { buildCommandHref, buildSkillHref } from '@/lib/messages/inlineMessageLinks';
import type { FilePart, Metadata, Part, TextPart } from '@/lib/pi/model';
import { projectPiMessage, projectPiTranscript } from '@/lib/pi/projection';
import { CONTEXT_METADATA_KEY } from '@/lib/messages/contextParts';
import { sessionMentionChipsOf } from './sessionMentionChips';
import { filterUncitedUserFiles, prepareUserMarkdownContent } from './userTextPartContent';

describe('prepareUserMarkdownContent', () => {
    test('keeps fenced code < and -> unescaped for the markdown renderer', () => {
        const content = prepareUserMarkdownContent({
            textContent: '```rust\nlet values: Vec<i32> = vec![];\nlet next = old -> new;\n```',
            skillNames: new Set(),
        });

        expect(content).toContain('Vec<i32>');
        expect(content).toContain('old -> new');
        expect(content).not.toContain('&lt;');
        expect(content).not.toContain('-&gt;');
    });

    // The renderer keeps tags and entities as text (`literalText`, tested in
    // streamdownPlugins.test.tsx); entities in the source showed inside code and formulas.
    test('passes the text through without HTML entities', () => {
        const textContent = 'Use <b>bold</b>, `a<b && c` and $USER "quoted"';
        expect(prepareUserMarkdownContent({ textContent, skillNames: new Set() })).toBe(textContent);
    });

    test('links $skill and leaves bare slash words as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: '$review then /review, not $5 or $other',
            skillNames: new Set(['review']),
        });

        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(2);
        expect(content).toContain('/review, not $5 or $other');
    });

    test('leaves absolute paths as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'run /tmp/review and cd /debug',
            skillNames: new Set(['tmp', 'review', 'debug']),
        });

        expect(content).toBe('run /tmp/review and cd /debug');
    });

    test('links a skill typed with the sigils a CJK IME produces', () => {
        const content = prepareUserMarkdownContent({
            textContent: '¥review ￥review ＄review',
            skillNames: new Set(['review']),
        });

        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(4);
    });

    test('links the /skill: form and leaves code examples as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'use /skill:review and `$review` and ```\n/skill:review\n```',
            skillNames: new Set(['review']),
        });

        expect(content).toContain('[/skill:review]');
        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(2);
        expect(content).toContain('`$review`');
        expect(content).toContain('```\n/skill:review\n```');
    });

    test('marks a known slash command only at the start of the message', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({
            textContent,
            skillNames: new Set(),
            commandNames: new Set(['review']),
        });

        expect(prepare('/review the diff')).toBe(`[/review](${buildCommandHref('review')}) the diff`);
        expect(prepare('  /Review')).toBe(`  [/Review](${buildCommandHref('review')})`);
        expect(prepare('/reviewer and /review')).toBe('/reviewer and /review');
        expect(prepare('/unknown stays text')).toBe('/unknown stays text');
    });

    test('adds hard line breaks outside fences but not inside', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'first\nsecond\n```ts\nconst x = 1\nconst y = 2\n```\nthird',
            skillNames: new Set(),
        });

        expect(content).toContain('first  \nsecond  \n```ts\n');
        expect(content).toContain('const x = 1\nconst y = 2\n```  \nthird');
        expect(content).not.toContain('const x = 1  \nconst y = 2');
    });

    test('escapes a message that is only a list marker so the sign shows', () => {
        for (const textContent of ['+', '-', '*', '  +  ', '\n-\n', '*\n']) {
            const content = prepareUserMarkdownContent({ textContent, skillNames: new Set() });
            expect(content).toBe(`\\${textContent.trim()}`);
        }
    });

    test('leaves real lists and longer messages with a lone marker line alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('- item')).toBe('- item');
        expect(prepare('++')).toBe('++');
        expect(prepare('--')).toBe('--');
        expect(prepare('looks good\n+')).toBe('looks good  \n+');
    });

    test('preserves skill mention conversion', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'hello\n$skill-name',
            skillNames: new Set(['skill-name']),
        });

        expect(content).toContain('[/skill-name](#pialo-skill:skill-name)');
        expect(content).toContain('hello  \n[/skill-name]');
    });

    test('links the selected file path while leaving unknown mentions and inline code as text', () => {
        const name = 'scripts/local file.sh';
        const path = '/project/scripts/local file.sh';
        const content = prepareUserMarkdownContent({
            textContent: 'Check @scripts/local file.sh and @other.sh. `@scripts/local file.sh` [@scripts/local file.sh](https://example.com)',
            skillNames: new Set(),
            fileMentions: { entries: [{ name, path }], links: new Map([[path, { filename: path, iconId: 'shell', openable: true }]]) },
        });
        expect(content).toContain('[local file.sh](#pialo-attachment-open:shell:%2Fproject%2Fscripts%2Flocal%20file.sh)');
        expect(content).toContain('and @other.sh. `@scripts/local file.sh` [@scripts/local file.sh](https://example.com)');
    });

    test('turns citations of the message attachments into attachment links', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'Look at [Pialo_2026@2x.png] and [notes], see [docs](https://example.com)',
            skillNames: new Set(),
            attachments: [{ filename: 'Pialo_2026@2x.png', iconId: 'png' }],
        });

        expect(content).toContain('[Pialo\\_2026@2x.png](#pialo-attachment:png:Pialo_2026%402x.png)');
        expect(content).toContain('[notes]');
        expect(content).toContain('[docs](https://example.com)');
    });

    test('leaves citations inside fenced code, indented code, math, markdown images, and inline code untouched', () => {
        const content = prepareUserMarkdownContent({
            textContent: '````\n```\n[shot.png]\n```\n````\n\n    [shot.png]\n\n$[shot.png]$ ![shot.png] `[shot.png]`',
            skillNames: new Set(),
            attachments: [{ filename: 'shot.png', iconId: 'png', openable: true, localLinkTarget: 'inline-image' }],
        });

        expect(content.match(/\[shot\.png\]/g)).toHaveLength(5);
        expect(content).toContain('$[shot.png]$');
        expect(content).toContain('![shot.png]');
        expect(content).toContain('`[shot.png]`');
        expect(content).not.toContain('#pialo-attachment');
    });

    test('turns local file path links into attachment chips only for matching openable attachments', () => {
        const content = prepareUserMarkdownContent({
            textContent: '[image-1.png](/tmp/pialo-images/image-1.png) [README.md](/repo/docs/README.md) [archive.zip](/tmp/archive.zip) [docs](https://example.com)',
            skillNames: new Set(),
            attachments: [
                { filename: 'image-1.png', iconId: 'png', openable: true, localLinkTarget: 'inline-image' },
                { filename: 'README.md', iconId: 'md', openable: true, localLinkTarget: '/repo/README.md' },
                { filename: 'archive.zip', iconId: 'zip', openable: false, localLinkTarget: '/tmp/archive.zip' },
            ],
        });

        expect(content).toContain('[image-1.png](#pialo-attachment-open:png:image-1.png)');
        expect(content).toContain('[README.md](/repo/docs/README.md)');
        expect(content).toContain('[archive.zip](/tmp/archive.zip)');
        expect(content).toContain('[docs](https://example.com)');
    });

    test('a mentioned session link becomes a link labelled with its chip; one not mentioned stays text', () => {
        // SAFETY: the context parts a sent message carries; chips read their metadata only.
        const parts = [
            { id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'Tweet *writing*' } } },
            { id: 'p2', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session-message', sessionId: 'ses_a', messageId: 'msg_1', sessionTitle: 'T', excerpt: 'Draft three' } } },
        ] as Part[];
        const chips = sessionMentionChipsOf(parts);
        const content = prepareUserMarkdownContent({
            textContent: 'see pialo://session/ses_a and https://pialo.example/?session=ses_a&message=msg_1, not pialo://session/ses_b',
            skillNames: new Set(),
            sessionMentions: { chips, origins: ['https://pialo.example'] },
        });
        expect(content).toBe('see [Tweet \\*writing\\*](<pialo://session/ses_a>) and [Draft three](<https://pialo.example/?session=ses_a&message=msg_1>)\u2060, not pialo://session/ses_b');
    });

    test('saved session and message references render the same chips live and after reopening', () => {
        const text = 'pialo://session/child and pialo://session/child?message=answer';
        const contextParts = [
            { text: 'Read the child session with the pialo tool.', metadata: { pialoContext: { kind: 'session', sessionId: 'child', title: 'Child session' } } },
            { text: 'The full quoted answer from the child session.', metadata: { pialoContext: { kind: 'session-message', sessionId: 'child', messageId: 'answer', sessionTitle: 'Child session', excerpt: 'Quoted answer' } } },
        ];
        const message = {
            role: 'user' as const,
            timestamp: 1,
            content: [...contextParts.map((part) => part.text), text].join('\n\n'),
            inputDisplay: { text, contextParts: contextParts.map(({ metadata }) => ({ metadata })) },
        };
        const live = projectPiMessage(message, 'parent');
        const [history] = projectPiTranscript([{ ...message, entryId: 'entry' }], 'parent');
        expect(live?.parts).toEqual(history.parts);
        const body = history.parts.flatMap((part) => part.type === 'text' && part.text ? [part.text] : []).join('\n');
        expect(body).toBe(text);
        expect(prepareUserMarkdownContent({
            textContent: body,
            skillNames: new Set(),
            sessionMentions: { chips: sessionMentionChipsOf(history.parts), origins: [] },
        })).toBe('[Child session](<pialo://session/child>) and [Quoted answer](<pialo://session/child?message=answer>)');
    });

    test('a mentioned link the user already linked, or put in code, is left as written; a backslash cannot break out', () => {
        // SAFETY: a context part a sent message carries; chips read its metadata only.
        const parts = [{ id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'A' } } }] as Part[];
        const sessionMentions = { chips: sessionMentionChipsOf(parts), origins: ['https://own.example'] };
        const content = prepareUserMarkdownContent({
            textContent: '[this](https://own.example/?session=ses_a) and `pialo://session/ses_a` and https://own.example/?session=ses_a&x=a\\',
            skillNames: new Set(),
            sessionMentions,
        });
        expect(content).toBe('[this](https://own.example/?session=ses_a) and `pialo://session/ses_a` and [A](<https://own.example/?session=ses_a&x=a%5C>)');
    });

    test('a chip and the punctuation after it are joined, so the line never breaks between them', () => {
        // SAFETY: a context part a sent message carries; chips read its metadata only.
        const parts = [{ id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'A' } } }] as Part[];
        const content = prepareUserMarkdownContent({
            textContent: 'see pialo://session/ses_a, then pialo://session/ses_a next',
            skillNames: new Set(),
            sessionMentions: { chips: sessionMentionChipsOf(parts), origins: [] },
        });
        expect(content).toBe('see [A](<pialo://session/ses_a>)\u2060, then [A](<pialo://session/ses_a>) next');
    });

    test('doubles backslashes before ASCII punctuation so the markdown renderer keeps them literal', () => {
        // User types a Windows path; `\.` must render as `\.`, not `.`.
        const content = prepareUserMarkdownContent({
            textContent: 'C:\\Users\\myuser\\.unsloth',
            skillNames: new Set(),
        });
        expect(content).toBe('C:\\Users\\myuser\\\\.unsloth');
    });

    test('leaves backslashes before letters untouched', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'C:\\Users\\myuser\\.unsloth',
            skillNames: new Set(),
        });
        expect(content).toContain('\\U');
        expect(content).toContain('\\m');
        expect(content).toContain('\\\\.');
    });

    test('doubles a backslash before punctuation mid-text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'a\\.b',
            skillNames: new Set(),
        });
        expect(content).toBe('a\\\\.b');
    });

    test('does not double backslashes inside fenced code blocks', () => {
        const content = prepareUserMarkdownContent({
            textContent: '```\nC:\\Users\\.unsloth\n```',
            skillNames: new Set(),
        });
        expect(content).toContain('C:\\Users\\.unsloth');
    });

    test('does not double backslashes inside inline code spans', () => {
        const textContent = 'see `C:\\a\\.b` path';
        expect(prepareUserMarkdownContent({ textContent, skillNames: new Set() })).toBe(textContent);
    });

    test('leaves intentional Markdown escapes, math, and emoji escapes alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('\\*not emphasis\\*')).toBe('\\*not emphasis\\*');
        expect(prepare('Area \\(\\pi r^2\\)')).toBe('Area \\(\\pi r^2\\)');
        expect(prepare('$$x+y$$ and \\[x\\]')).toBe('$$x+y$$ and \\[x\\]');
        expect(prepare('\\:tada\\: and \\!now')).toBe('\\:tada\\: and \\!now');
        expect(prepare('[t \\[Bug\\] m](https://example.test/x)')).toBe('[t \\[Bug\\] m](https://example.test/x)');
    });

    test('doubles a whole run of backslashes before a dot, and leaves KaTeX spacing alone', () => {
        expect(prepareUserMarkdownContent({ textContent: 'a\\\\.b', skillNames: new Set() })).toBe('a\\\\\\\\.b');
        expect(prepareUserMarkdownContent({ textContent: '$$1\\,000$$ and c\\?d', skillNames: new Set() })).toBe('$$1\\,000$$ and c\\\\?d');
    });

    test('keeps link, image and definition targets as typed while the label stays prose', () => {
        const targets = (markdown: string): string[] => {
            const urls: string[] = [];
            const walk = (node: Root | RootContent): void => {
                if ('url' in node) urls.push(node.url);
                if ('children' in node) node.children.forEach(walk);
            };
            walk(unified().use(remarkParse).use([defaultRemarkPlugins.gfm]).parse(markdown));
            return urls;
        };
        for (const source of ['[f](https://example.test/a\\.txt)', '[f](./a\\.txt "t\\.")', '[f](./a\\?b)', '<https://example.test/a\\.txt>', 'https://example.test/a\\.txt', '![i](./a\\.png)', '[f]\n\n[f]: ./a\\.txt']) {
            const prepared = prepareUserMarkdownContent({ textContent: `C:\\a\\.b ${source}`, skillNames: new Set() });
            expect(targets(prepared)).toEqual(targets(source));
            expect(prepared.startsWith('C:\\a\\\\.b ')).toBe(true);
        }
        expect(prepareUserMarkdownContent({ textContent: '[C:\\a\\.b](./a\\.txt)', skillNames: new Set() })).toBe('[C:\\a\\\\.b](./a\\.txt)');
    });

    test('leaves the source of math and indented code alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('\\(\\text{\\.{z}}\\) at a\\.b')).toBe('\\(\\text{\\.{z}}\\) at a\\\\.b');
        expect(prepare('$x\\.{z}$ and $$\\.{z}$$')).toBe('$x\\.{z}$ and $$\\.{z}$$');
        expect(prepare('\\[\n\\.{z}\n\\]')).toBe('\\[  \n\\.{z}  \n\\]');
        expect(prepare('text\n\n    a\\.b')).toBe('text  \n  \n    a\\.b');
    });
});

describe('filterUncitedUserFiles', () => {
    const filePart = (id: string, filename: string | undefined, mime = 'text/plain'): Part => {
        const part: FilePart = {
            id,
            sessionID: 's',
            messageID: 'm',
            type: 'file',
            mime,
            url: mime.startsWith('image/') ? 'data:image/png;base64,aa' : 'data:text/plain;base64,aGk=',
        };
        if (filename !== undefined) part.filename = filename;
        return part;
    };

    const textPart = (id: string, text: string, metadata?: Metadata): Part => {
        const part: TextPart = {
            id,
            sessionID: 's',
            messageID: 'm',
            type: 'text',
            text,
        };
        if (metadata) part.metadata = metadata;
        return part;
    };

    test('omits text and image attachments already cited in visible message text', () => {
        const parts: Part[] = [
            textPart('t1', '[pasted-context-1.txt] and [image-1.png] and [saved.png](/tmp/saved.png)'),
            filePart('f1', 'pasted-context-1.txt', 'text/plain'),
            filePart('f2', 'image-1.png', 'image/png'),
            filePart('f3', 'saved.png', 'image/png'),
            filePart('f4', 'uncited.png', 'image/png'),
            filePart('f5', undefined, 'image/png'),
        ];

        const remaining = filterUncitedUserFiles(parts).filter((part) => part.type === 'file');
        expect(remaining.map((part) => part.id)).toEqual(['f4', 'f5']);
    });

    test('keeps top cards when citations appear only in code, math, markdown images, mismatched local links, or invisible contexts', () => {
        const parts: Part[] = [
            textPart('t1', '````\n[code.txt]\n````\n\n    [indented.txt]\n\n$[math.txt]$ ![img.png] `[inline.png]` [notes.md](/other/notes.md)'),
            textPart('t2', '[hidden.txt]', {
                [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_1', title: 'Hidden' },
            }),
            textPart('t3', '', {
                [CONTEXT_METADATA_KEY]: {
                    kind: 'code-comment',
                    source: 'file',
                    fileLabel: 'app.ts',
                    startLine: 1,
                    endLine: 1,
                    language: 'ts',
                    code: 'const x = 1;',
                    text: 'see [empty-part.png]',
                },
            }),
            filePart('f1', 'code.txt', 'text/plain'),
            filePart('f2', 'indented.txt', 'text/plain'),
            filePart('f3', 'math.txt', 'text/plain'),
            filePart('f4', 'img.png', 'image/png'),
            filePart('f5', 'inline.png', 'image/png'),
            filePart('f6', 'notes.md', 'text/plain'),
            filePart('f7', 'hidden.txt', 'text/plain'),
            filePart('f8', 'empty-part.png', 'image/png'),
        ];

        const remaining = filterUncitedUserFiles(parts);
        expect(remaining.map((part) => part.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
    });

    test('keeps sibling attachments with duplicate basenames when a single citation resolves to only one file', () => {
        const parts: Part[] = [
            textPart('t1', 'check [config.json]'),
            filePart('f1', '/repo/a/config.json', 'application/json'),
            filePart('f2', '/repo/b/config.json', 'application/json'),
        ];

        const remaining = filterUncitedUserFiles(parts);
        expect(remaining.map((part) => part.id)).toEqual(['f2']);
    });

    test('omits attachments already cited inside visible comment context cards', () => {
        const parts: Part[] = [
            textPart('t1', 'fallback', {
                [CONTEXT_METADATA_KEY]: {
                    kind: 'code-comment',
                    source: 'file',
                    fileLabel: 'app.ts',
                    startLine: 1,
                    endLine: 2,
                    language: 'ts',
                    code: 'const x = 1;',
                    text: 'see [shot.png]',
                },
            }),
            filePart('f1', 'shot.png', 'image/png'),
        ];

        const remaining = filterUncitedUserFiles(parts).filter((part) => part.type === 'file');
        expect(remaining).toEqual([]);
    });
});
