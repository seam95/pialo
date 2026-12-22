import React from 'react';
import type { BackgroundCommandOutputPage } from '@pialo/contracts';
import { Button } from '@/components/ui/button';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import type { BackgroundLogPopupState } from '../../types';
import { VirtualizedCodeBlock, type CodeLine } from '../VirtualizedCodeBlock';
import { formatBackgroundLogIssue } from './formatBackgroundLogIssue';

const DIALOG_PAGE_LINES = 2_000;
const DIALOG_PAGE_BYTES = 65_536;

function buildCodeLines(output: string, page: BackgroundCommandOutputPage): CodeLine[] {
  if (page.totalLines === 0 || page.endLine < page.startLine) return [];
  return output.split('\n').map((text, index) => ({
    text,
    lineNumber: page.startLine + index,
  }));
}

export const BackgroundLogDialogContent: React.FC<{ state: BackgroundLogPopupState }> = ({ state }) => {
  const { t } = useI18n();
  const [codeLines, setCodeLines] = React.useState<CodeLine[]>(() => buildCodeLines(state.initialOutput, state.initialPage));
  const [page, setPage] = React.useState<BackgroundCommandOutputPage>(state.initialPage);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const requestSeqRef = React.useRef(0);

  const loadEarlier = React.useCallback(() => {
    if (!page.hasMoreBefore || page.startLine <= 1 || loading) return;
    const seq = (requestSeqRef.current += 1);
    setLoading(true);
    setError(false);
    void piClient.backgroundCommandOutput(state.sessionId, state.commandId, {
      beforeLine: page.startLine,
      limit: DIALOG_PAGE_LINES,
      maxBytes: DIALOG_PAGE_BYTES,
    }).then((result) => {
      if (requestSeqRef.current !== seq) return;
      if (result.page) {
        const incomingLines = buildCodeLines(result.output, result.page);
        const hasGap = incomingLines.length > 0 && result.page.endLine + 1 < page.startLine;
        const gapNotice = result.page.issue ?? page.issue;
        const nextLines = hasGap
          ? [
              ...incomingLines,
              {
                text: gapNotice
                  ? formatBackgroundLogIssue(t, gapNotice, result.page.retainedEndLine ?? page.retainedEndLine)
                  : `... ${result.page.endLine + 1}-${page.startLine - 1} ...`,
                lineNumber: null,
                isInfo: true,
              },
              ...codeLines,
            ]
          : [...incomingLines, ...codeLines];
        setCodeLines(nextLines);
        const nextPage: BackgroundCommandOutputPage = {
          startLine: result.page.startLine,
          endLine: page.endLine,
          totalLines: result.page.totalLines,
          totalBytes: result.page.totalBytes,
          hasMoreBefore: result.page.hasMoreBefore,
          hasMoreAfter: page.hasMoreAfter,
          truncated: result.page.truncated || page.truncated,
          unchanged: false,
        };
        const issue = result.page.issue ?? page.issue;
        if (issue !== undefined) nextPage.issue = issue;
        const retainedEndLine = result.page.retainedEndLine ?? page.retainedEndLine;
        if (retainedEndLine !== undefined) nextPage.retainedEndLine = retainedEndLine;
        setPage(nextPage);
      } else if (result.output.length > 0) {
        const legacyLines = result.output.split('\n').map((text) => ({ text, lineNumber: null }));
        setCodeLines([...legacyLines, ...codeLines]);
      }
      setLoading(false);
    }).catch(() => {
      if (requestSeqRef.current !== seq) return;
      setLoading(false);
      setError(true);
    });
  }, [codeLines, loading, page, state.commandId, state.sessionId, t]);

  return (
    <div className="space-y-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 typography-meta text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          {page.totalLines > 0 ? (
            <span>
              {t('chat.toolPart.background.rangeSummary', {
                start: page.startLine,
                end: page.endLine,
                total: page.totalLines,
              })}
            </span>
          ) : null}
          {page.issue ? (
            <span>{formatBackgroundLogIssue(t, page.issue, page.retainedEndLine)}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {error ? (
            <Button type="button" variant="ghost" size="xs" onClick={loadEarlier}>
              {t('chat.toolPart.background.retry')}
            </Button>
          ) : null}
          {page.hasMoreBefore ? (
            <Button type="button" variant="outline" size="xs" disabled={loading} onClick={loadEarlier}>
              {loading
                ? t('chat.toolPart.background.loadingEarlier')
                : t('chat.toolPart.background.loadEarlier')}
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <div className="typography-meta text-muted-foreground">{t('chat.toolPart.background.readFailed')}</div>
      ) : null}
      <VirtualizedCodeBlock lines={codeLines} language="text" maxHeight="70vh" />
    </div>
  );
};
