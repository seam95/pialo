import React from 'react';
import { VISUALIZATION_FENCE_LANGUAGE, parseVisualizationRefBlock } from '@pialo/contracts';
import {
  CodeBlockContainer,
  CodeBlockHeader,
  defaultComponents,
  useIsCodeFenceIncomplete,
  type ExtraProps,
  type HighlightResult,
  type HighlightToken,
} from 'streamdown';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/lib/clipboard';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import {
  MarkdownSvgFailureContext,
  MarkdownVisualizationRefContext,
  useMarkdownPresentation,
  type MarkdownPresentation,
} from './MarkdownPresentationContext';
import { activateMarkdownFile, useOpenMarkdownFile } from './markdownFileReferences';
import { drawsInRenderer } from './rendererLanguages';
import { stripAnsi } from './highlightsEngine';
import type { MarkdownCodePlugin } from './streamdownCode';
import { MarkdownDiff } from './MarkdownDiff';
import { MarkdownSuggestionContext, isSuggestionLanguage, suggestionPatch } from './markdownSuggestion';
import { codeBlockHtml } from './codeBlockHtml';
import { useSettledCodeLines } from '@/hooks/useSettledCodeLines';
import { useChatSurfaceMode } from '../useChatSurfaceMode';
import { isRunnableLanguage } from '@/lib/chat/reply-command';
import { ReplyCommandCode, type RenderedCommand } from './ReplyCommand';
import { visualizationRefAttribute } from './remarkVisualizationRefs';

const CodeLine = React.memo(function CodeLine({ tokens }: { tokens: HighlightToken[] }) {
  const empty = tokens.length === 0 || (tokens.length === 1 && tokens[0].content === '');
  return (
    <span className="block before:content-[counter(line)] before:[counter-increment:line]">
      {empty ? '\n' : tokens.map((token, index) => {
        const style: React.CSSProperties = {
          ...token.htmlStyle,
          color: token.color,
          backgroundColor: token.bgColor,
        };
        return <span key={index} style={style} {...token.htmlAttrs}>{token.content}</span>;
      })}
    </span>
  );
});

const MarkdownCodeBody = React.memo(function MarkdownCodeBody({ source, language, incomplete, plugin }: {
  source: string;
  language: string;
  incomplete: boolean;
  plugin: MarkdownCodePlugin;
}) {
  const input = React.useMemo(() => ({
    ...shownCode(source, language),
    isIncomplete: incomplete,
    themes: plugin.getThemes(),
  }), [source, language, incomplete, plugin]);
  const initial = React.useMemo(() => plugin.cached(input), [plugin, input]);
  type Display = { input: typeof input; result: HighlightResult };
  const [resolved, setResolved] = React.useState<(Display & { lineage: symbol }) | null>(null);
  const committed = React.useRef<{
    input: typeof input; plugin: MarkdownCodePlugin; lineage: symbol; display: Display; exact: boolean;
  } | null>(null);
  const lineage = React.useMemo(() => {
    const previous = committed.current;
    return previous?.plugin === plugin && previous.input.language === input.language
      && input.code.startsWith(previous.input.code) ? previous.lineage : Symbol();
  }, [input, plugin]);

  const display = React.useMemo<Display>(() => {
    const current = resolved?.lineage === lineage ? resolved : null;
    if (current?.input === input) return current;
    if (initial) return { input, result: initial };
    const previous = committed.current;
    const retained = previous?.lineage === lineage ? previous.display : null;
    if (current && (!retained || current.input.code.length >= retained.input.code.length)) return current;
    if (retained) return retained;
    return { input, result: { tokens: input.code.split('\n').map((content) => [{ content }]) } };
  }, [input, initial, lineage, resolved]);
  React.useLayoutEffect(() => {
    committed.current = { input, plugin, lineage, display, exact: initial !== null };
    return () => { committed.current = null; };
  }, [input, plugin, lineage, display, initial]);

  React.useEffect(() => {
    const publish = (result: HighlightResult) => {
      const latest = committed.current;
      if (latest?.lineage !== lineage || !latest.input.code.startsWith(input.code)) return;
      if (latest.exact && latest.input !== input) return;
      if (input.code.length < latest.display.input.code.length) return;
      setResolved((previous) => {
        if (previous?.input === latest.input && input !== latest.input) return previous;
        if (previous?.lineage === lineage && (previous.input.code.length > input.code.length
          || previous.input === input && previous.result === result)) return previous;
        return { input, result, lineage };
      });
    };
    const result = plugin.highlight(input, publish);
    if (result) publish(result);
  }, [plugin, input, lineage]);

  const settledAtMount = React.useRef(!incomplete).current;
  const [settledHtml] = React.useState(() => (settledAtMount ? codeBlockHtml(display.result.tokens) : null));
  const codeRef = React.useRef<HTMLElement | null>(null);
  useSettledCodeLines(codeRef, display.result.tokens, settledAtMount);

  return (
    <div data-streamdown="code-block-body" data-language={language}>
      <pre>
        <code
          ref={codeRef}
          className="[counter-increment:line_0] [counter-reset:line]"
          {...(settledHtml ? { dangerouslySetInnerHTML: settledHtml } : {})}
        >
          {settledHtml ? null : display.result.tokens.map((tokens, index) => (
            <CodeLine key={index} tokens={tokens} />
          ))}
        </code>
      </pre>
    </div>
  );
});

const shownCode = (source: string, language: string): { code: string; language: string } => (
  language.toLowerCase() === 'ansi' ? { code: stripAnsi(source), language: 'text' } : { code: source, language }
);

const activeSvg = /<script|\son[a-z]+\s*=/i;

type CodeProps = React.ComponentProps<'code'> & ExtraProps;

const languageOf = (className: string | undefined): string => /language-([^\s]+)/.exec(className ?? '')?.[1] ?? '';

const sourceOf = (node: CodeProps['node']): string => (
  node?.children.map((child) => child.type === 'text' ? child.value : '').join('') ?? ''
).replace(/\n$/, '');

const verifiedVisualizationRef = (node: CodeProps['node'], nonce: string): number | null => {
  const raw = node?.properties?.[visualizationRefAttribute];
  if (typeof raw !== 'string') return null;
  const prefix = `${nonce}:`;
  if (!raw.startsWith(prefix)) return null;
  const refIndex = Number.parseInt(raw.slice(prefix.length), 10);
  return Number.isSafeInteger(refIndex) ? refIndex : null;
};

function RunnableCode({ reply, ...props }: CodeProps & { reply: NonNullable<MarkdownPresentation['settledReply']> }) {
  const { directory } = useMarkdownPresentation();
  return (
    <React.Suspense fallback={<MarkdownCodeBlock {...props} command={null} />}>
      <ReplyCommandCode reply={reply} directory={directory} source={sourceOf(props.node)}>
        {(command) => <MarkdownCodeBlock {...props} command={command} />}
      </ReplyCommandCode>
    </React.Suspense>
  );
}

export function MarkdownCode(props: CodeProps) {
  const { settledReply } = useMarkdownPresentation();
  const surface = useChatSurfaceMode();
  const runnable = settledReply !== null && surface !== 'peek'
    && isRunnableLanguage(languageOf(props.className)) && sourceOf(props.node).trim().length > 0;
  return runnable ? <RunnableCode {...props} reply={settledReply} /> : <MarkdownCodeBlock {...props} command={null} />;
}

function MarkdownCodeBlock({ children, className, node, command, ...props }: CodeProps & { command: RenderedCommand | null }) {
  const presentation = useMarkdownPresentation();
  const { t } = useI18n();
  const incomplete = useIsCodeFenceIncomplete();
  const openFile = useOpenMarkdownFile();
  const [copied, setCopied] = React.useState(false);
  const [failedSvg, setFailedSvg] = React.useState<string | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const suggestionBase = React.useContext(MarkdownSuggestionContext);
  const language = languageOf(className);
  const suggestion = suggestionBase !== null && isSuggestionLanguage(language);
  const proposal = language.toLowerCase() === 'diff' || suggestion;
  const code = node?.children.map((child) => child.type === 'text' ? child.value : '').join('') ?? '';
  const copySource = sourceOf(node);
  const { purpose, onExportCode } = presentation;
  const exportRefIndex = presentation.exportVisualizationRefs.find(
    (ref) => ref.startOffset === node?.position?.start.offset,
  )?.refIndex ?? null;
  const visualizationRefIndex = language.toLowerCase() === VISUALIZATION_FENCE_LANGUAGE
    ? presentation.visualization
      ? verifiedVisualizationRef(node, presentation.visualization.nonce)
      : exportRefIndex
    : null;
  const visualizationRef = language.toLowerCase() === VISUALIZATION_FENCE_LANGUAGE
    ? parseVisualizationRefBlock(copySource)
    : null;
  const verifiedVisualization = visualizationRefIndex !== null && visualizationRef !== null;
  const customRenderer = drawsInRenderer(language, purpose, verifiedVisualization);
  React.useLayoutEffect(() => {
    if (purpose && !customRenderer) {
      const shown = shownCode(code, language);
      onExportCode?.(shown.code, shown.language);
    }
  }, [purpose, customRenderer, onExportCode, code, language]);

  if (language === 'svg' && presentation.svgFences && !activeSvg.test(code) && failedSvg !== code) {
    return (
      <MarkdownSvgFailureContext.Provider value={() => setFailedSvg(code)}>
        <defaultComponents.code {...props} node={node} className={className}>
          {children}
        </defaultComponents.code>
      </MarkdownSvgFailureContext.Provider>
    );
  }

  if (purpose && visualizationRef && visualizationRefIndex !== null) {
    const title = visualizationRef.title ?? visualizationRef.path.split(/[\\/]/).at(-1) ?? '';
    return (
      <div
        data-tr-code-source={copySource}
        className="my-4 flex items-center gap-2 rounded-xl border border-border bg-sidebar p-4 text-muted-foreground"
      >
        <Icon name="window" className="size-4 shrink-0" />
        <span className="min-w-0 truncate">{title || t('chat.htmlRender.untitled')}</span>
      </div>
    );
  }

  if (customRenderer) {
    const rendered = (
      <defaultComponents.code {...props} node={node} className={className}>
        {children}
      </defaultComponents.code>
    );
    return verifiedVisualization && visualizationRefIndex !== null ? (
      <MarkdownVisualizationRefContext.Provider value={{ refIndex: visualizationRefIndex }}>
        {rendered}
      </MarkdownVisualizationRefContext.Provider>
    ) : rendered;
  }

  const handleFileClick = (event: React.MouseEvent | React.KeyboardEvent) => {
    if (!presentation.fileNavigation || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>('[data-pialo-file-link="true"]');
    const raw = target?.getAttribute('data-pialo-file-ref');
    if (!raw) return;
    activateMarkdownFile(event, (external) => {
      void openFile(raw, target?.getAttribute('data-pialo-file-path') ?? undefined, external);
    });
  };
  const copy = async () => {
    const result = await copyTextToClipboard(copySource);
    if (!result.ok) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      data-tr-code-source={copySource}
      onClick={handleFileClick}
      onKeyDown={handleFileClick}
    >
      <CodeBlockContainer language={language} isIncomplete={incomplete} dir="ltr">
        <CodeBlockHeader language={suggestion ? t('chat.markdown.suggestion.title') : proposal ? t('markdownRenderer.code.proposal') : language.toLowerCase() || 'text'} />
        {!purpose && (
          <div className="pointer-events-none absolute top-0 end-0 flex items-center">
            <div
              data-streamdown="code-block-actions"
              className="pointer-events-auto flex shrink-0 items-center gap-2 rounded-md border border-sidebar bg-sidebar/80 px-1.5 py-1 supports-[backdrop-filter]:bg-sidebar/70 supports-[backdrop-filter]:backdrop-blur"
            >
              <HoverTooltip label={t(copied ? 'markdownRenderer.code.actions.copiedTitle' : 'markdownRenderer.code.actions.copyTitle')}>
                <Button
                  variant="ghost"
                  size="xs"
                  data-export-ignore
                  aria-label={t(copied ? 'markdownRenderer.code.actions.copiedTitle' : 'markdownRenderer.code.actions.copyTitle')}
                  onClick={copy}
                >
                  <Icon name={copied ? 'check' : 'file-copy'} className="size-3.5" />
                </Button>
              </HoverTooltip>
            </div>
          </div>
        )}
        {proposal && !purpose ? (
          <MarkdownDiff source={suggestion ? suggestionPatch(copySource, suggestionBase.excerpt) : copySource} incomplete={incomplete} />
        ) : <MarkdownCodeBody
          source={copySource}
          language={language}
          incomplete={incomplete}
          plugin={presentation.code}
        />}
        {command?.output}
      </CodeBlockContainer>
    </div>
  );
}
