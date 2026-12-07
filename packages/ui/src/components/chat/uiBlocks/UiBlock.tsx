import * as React from 'react'

import { Icon } from '@/components/icon/Icon'
import { Button as UiButton } from '@/components/ui/button'
import { useOptionalThemeSystem } from '@/contexts/useThemeSystem'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { ReplyDraftStorage } from '@/hooks/useReplyDraftPersistence'

import { MarkdownPresentationContext } from '../markdown/MarkdownPresentationContext'
import { useReplyDraftPersistence } from '@/hooks/useReplyDraftPersistence'
import { useBlockDelivery } from './useBlockDelivery'
import {
  blockDecisions,
  blockFields,
  blockName,
  blockNode,
  blockProps,
  decisionTitles,
  blockPath,
  noteSlot,
  parseUiBlock,
  type BlockName,
  type BlockValue,
} from './catalog'
import {
  describeUiBlockAnswer,
  describeUiBlockReplyAnswer,
  pageAnswerNamesButton,
  type UiBlockAnswerData,
  type UiBlockFieldValue,
  type UiBlockReplyAnswerData,
  type UiBlockAnswer,
} from './answer'
import { FormContext, NodeRendererContext, SlotContext, WaitingFormContext, type Chosen, type FormState, type Notes } from './uiBlockContext'
import { NoteToggle } from './uiBlockTree'
import { useUiBlockKit } from '@/hooks/useUiBlockKit'
import { useUiBlockNotDrawn } from '@/hooks/useUiBlockNotDrawn'
import type { NodeProps } from './uiBlockValues'
import { Button } from './uiBlockFields'
import { BarChart, LineChart } from './uiBlockCharts'
import { Callout, Card, KeyValue, Progress, Row, Stack, Stat, Steps, Table, Text, Badge } from './uiBlockDisplay'
import { Choice, DateInput, Details, Input, ShortTextarea, Slider, Tabs } from './uiBlockFields'

export type UiBlockHost =
  | { kind: 'page'; submit: ((answer: UiBlockAnswer) => Promise<void>) | null; answered: UiBlockAnswerData | null }
  | {
    kind: 'reply';
    submit: ((answer: UiBlockReplyAnswerData, text: string) => Promise<void>) | null;
    answered: UiBlockReplyAnswerData | null;
  };

const noHost: UiBlockHost = { kind: 'reply', submit: null, answered: null };

const chosenFrom = (host: UiBlockHost): Chosen => {
  if (!host.answered) return new Map();
  if (host.kind === 'page') {
    return 'picks' in host.answered
      ? new Map(host.answered.picks.map((pick) => [pick.value ?? '', pick.button]))
      : new Map([[host.answered.value ?? '', host.answered.button]]);
  }
  return new Map(host.answered.picks.map((pick) => [pick.value ?? '', pick.button ?? null]));
};

const notesFrom = (host: UiBlockHost): Notes => (host.kind === 'reply' && host.answered
  ? new Map(host.answered.picks.flatMap((pick) => (pick.note ? [[pick.value ?? '', pick.note]] : [])))
  : new Map());
const renderers = {
  Stack, Row, Card, Tabs, Details, Text, Badge, Callout, KeyValue, Table, Stat, Progress, Steps, BarChart, LineChart, Choice, Input,
  DateInput, Slider, Button,
} satisfies Partial<Record<BlockName, React.FC<NodeProps>>>;
const drawn = blockName.extract([
  'Stack', 'Row', 'Card', 'Tabs', 'Details', 'Text', 'Badge', 'Callout', 'KeyValue', 'Table', 'Stat', 'Progress', 'Steps', 'BarChart',
  'LineChart', 'Choice', 'Input', 'DateInput', 'Slider', 'Button',
]);

function Node({ value }: { value: BlockValue }) {
  const node = blockNode.safeParse(value);
  const name = drawn.safeParse(node.data?.typeName);
  if (!node.success || !name.success) return null;
  const Renderer = renderers[name.data];
  return <Renderer props={node.data.props} />;
}

function NotDrawn({ source, errors, partial = false }: { source: string; errors: string[]; partial?: boolean }) {
  const { t } = useI18n();
  const image = React.useContext(MarkdownPresentationContext)?.purpose === 'image';
  const [open, setOpen] = React.useState(image);
  const panelId = React.useId();
  const shown = errors.map((error) => (/Unknown component "[A-Z]/.test(error) ? t('chat.uiBlocks.extensionBlock.unavailable') : error));
  return (
    <div className="flex flex-col gap-1 typography-meta">
      <div className={partial ? 'text-muted-foreground' : 'text-[var(--status-error)]'}>{t(partial ? 'chat.uiBlock.partial' : 'chat.uiBlock.invalid')}</div>
      {[...new Set(shown)].map((error) => <div key={error} className="text-muted-foreground">{error}</div>)}
      <button
        type="button"
        data-export-ignore
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
        className="flex w-fit items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon name="arrow-right-s" className={cn('size-4 shrink-0 transition-transform duration-150', open && 'rotate-90 rtl:-rotate-90')} />
        {t('chat.uiBlock.source')}
      </button>
      <pre id={panelId} hidden={!open} dir="ltr"><code>{source}</code></pre>
    </div>
  );
}

class BlockErrorBoundary extends React.Component<
  { source: string; fallback: React.ReactNode; onFailed?: (errors: string[]) => void; children: React.ReactNode },
  { failed: boolean; source: string }
> {
  state = { failed: false, source: this.props.source };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    this.props.onFailed?.([`The chat failed to draw this block: ${error.message}`]);
  }

  static getDerivedStateFromProps(props: { source: string }, state: { source: string }) {
    return props.source !== state.source ? { source: props.source, failed: false } : null;
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function UiBlock({ source, complete, host = noHost, onNotDrawn, actions, draft }: {
  source: string;
  complete: boolean;
  host?: UiBlockHost;
  draft?: ReplyDraftStorage;
  actions?: React.ReactNode;
  onNotDrawn?: (errors: string[]) => void;
}) {
  const { t } = useI18n();
  const themeSystem = useOptionalThemeSystem();
  const presentation = React.useContext(MarkdownPresentationContext);
  const currentTheme = themeSystem?.currentTheme ?? presentation?.theme;
  if (!currentTheme) throw new Error('useThemeSystem must be used within a ThemeSystemProvider');
  const salvage = host.kind === 'reply';
  const parsed = React.useMemo(() => parseUiBlock(source, complete, salvage), [source, complete, salvage]);
  const blockRef = React.useRef<HTMLDivElement>(null);
  useUiBlockKit(blockRef, currentTheme, parsed.kind);
  const notDrawnErrors = parsed.kind === 'invalid' ? parsed.errors : null;
  useUiBlockNotDrawn(notDrawnErrors, onNotDrawn);
  const [initialDraft] = React.useState(() => host.answered ? undefined : draft?.load());
  const [values, setValues] = React.useState<Record<string, UiBlockFieldValue>>(() => host.answered?.values ?? initialDraft?.values ?? {});
  const [chosen, setChosen] = React.useState<Chosen>(() => initialDraft ? new Map(initialDraft.chosen) : chosenFrom(host));
  const [notes, setNotes] = React.useState<Notes>(() => initialDraft ? new Map(initialDraft.notes) : notesFrom(host));
  const { sending, sent, setSent, failed, deliver } = useBlockDelivery(host.answered !== null, draft?.save);
  const pageNote = (answer: UiBlockHost['answered']) => (answer && 'note' in answer ? answer.note ?? '' : '');
  const [note, setNote] = React.useState(() => initialDraft?.note ?? pageNote(host.answered));
  const [noteOpen, setNoteOpen] = React.useState(note !== '');
  const [noteOpened, setNoteOpened] = React.useState(false);
  const [shownAnswer, setShownAnswer] = React.useState(host.answered);
  if (host.answered !== shownAnswer) {
    setShownAnswer(host.answered);
    if (host.answered) {
      setValues(host.answered.values);
      setChosen(chosenFrom(host));
      setNotes(notesFrom(host));
      setNote(pageNote(host.answered));
      setNoteOpen(pageNote(host.answered) !== '');
      setSent(true);
    }
  }
  useReplyDraftPersistence(draft, values, chosen, notes, note, sent, host.answered !== null);
  const root = parsed.kind === 'ready' ? parsed.root : null;
  const fields = React.useMemo(() => (root && complete ? blockFields(root) : []), [root, complete]);
  const decisions = React.useMemo(() => (root ? blockDecisions(root) : []), [root]);
  const collects = host.kind === 'reply' || decisions.length > 1;
  const titles = React.useMemo(() => (root ? decisionTitles(root) : new Set<string>()), [root]);
  const answerValues = React.useMemo<Record<string, UiBlockFieldValue>>(() => ({
    ...Object.fromEntries(fields.flatMap((field) => (field.initial === undefined ? [] : [[field.name, field.initial]]))),
    ...values,
  }), [fields, values]);
  const disabled = !host.submit || !complete || sending || sent;

  const replyAnswer = React.useCallback((choices: Chosen) => {
    const answer: UiBlockReplyAnswerData = {
      picks: [],
      values: answerValues,
      skipped: [],
    };
    for (const decision of decisions) {
      const pick: UiBlockReplyAnswerData['picks'][number] = {};
      const button = choices.get(decision);
      const decisionNote = notes.get(decision)?.trim();
      if (button) pick.button = button;
      if (decision) pick.value = decision;
      if (decisionNote) pick.note = decisionNote;
      if (pick.button || pick.note) answer.picks.push(pick);
      else answer.skipped.push(decision);
    }
    return answer;
  }, [decisions, answerValues, notes]);
  const sendReply = React.useCallback((choices: Chosen) => {
    if (host.kind !== 'reply' || !host.submit) return;
    const { submit } = host;
    const answer = replyAnswer(choices);
    void deliver(() => submit(answer, describeUiBlockReplyAnswer(fields, answer)));
  }, [host, replyAnswer, fields, deliver]);
  const sendPage = React.useCallback((choices: Chosen) => {
    if (host.kind !== 'page' || !host.submit) return;
    const { submit } = host;
    const picks: Array<{ button: string; value?: string }> = [];
    const skipped: string[] = [];
    for (const decision of decisions) {
      const button = choices.get(decision);
      if (button) picks.push(decision ? { button, value: decision } : { button });
      else skipped.push(decision);
    }
    const data: UiBlockAnswerData = { picks, values: answerValues, skipped };
    if (note.trim()) data.note = note.trim();
    void deliver(() => submit({ summary: describeUiBlockAnswer(fields, data, t('chat.uiBlock.note.label')), data }));
  }, [host, decisions, answerValues, note, fields, deliver, t]);
  const send = host.kind === 'page' ? sendPage : sendReply;

  const form = React.useMemo<FormState>(() => ({
    values: answerValues,
    disabled,
    chosen,
    titled: collects,
    folds: host.kind === 'reply',
    titles,
    notes,
    setValue: (name, value) => setValues((previous) => ({ ...previous, [name]: value })),
    setNote: (decision, text) => setNotes((previous) => new Map(previous).set(decision, text)),
    answerWithNote: (decision) => {
      if (disabled) return;
      const next = new Map(chosen).set(decision, null);
      setChosen(next);
      if (decisions.every((item) => next.has(item))) sendReply(next);
    },
    reopen: (decision) => {
      if (disabled) return;
      const next = new Map(chosen);
      next.delete(decision);
      setChosen(next);
    },
    press: (button, value) => {
      if (disabled) return;
      const decision = value ?? '';
      if (host.kind === 'page' && !collects) {
        if (!host.submit) return;
        const { submit } = host;
        const data: UiBlockAnswerData = { button, values: answerValues };
        if (value) data.value = value;
        if (note.trim()) data.note = note.trim();
        setChosen(new Map([[decision, button]]));
        void deliver(() => submit({ summary: describeUiBlockAnswer(fields, data, t('chat.uiBlock.note.label'), pageAnswerNamesButton(decisions.length, fields.length)), data }));
        return;
      }
      const next = new Map(chosen);
      if (next.get(decision) === button) next.delete(decision);
      else next.set(decision, button);
      setChosen(next);
      if (decisions.every((item) => next.has(item))) send(next);
    },
  }), [answerValues, disabled, chosen, titles, notes, host, fields, decisions, collects, deliver, send, note, t]);
  const shownNote = note;
  const showNote = host.kind === 'page' && Boolean(host.submit || shownNote);
  const slotPlace = React.useMemo(() => (root && showNote && !collects ? noteSlot(root) : null), [root, showNote, collects]);
  const noteElement = !showNote ? null : noteOpen ? (
    <ShortTextarea
      value={shownNote}
      placeholder={t('chat.uiBlock.note.placeholder')}
      aria-label={t('chat.uiBlock.note.label')}
      disabled={disabled}
      onChange={(event) => setNote(event.target.value)}
      rows={2}
      autoFocus={noteOpened && !sent}
      maxLength={4000}
    />
  ) : !disabled ? <NoteToggle onOpen={() => {
    setNoteOpen(true);
    setNoteOpened(true);
  }} /> : null;
  const slot = slotPlace && noteElement ? { ...slotPlace, element: noteElement } : null;
  const canSendChosen = collects && !sent && chosen.size > 0;
  const sendButton = host.kind === 'page' && complete && decisions.length === 0 && Boolean(host.submit || sent)
    ? { label: (host.answered && 'button' in host.answered ? host.answered.button : undefined) ?? t('chat.uiBlock.send'), variant: 'primary' }
    : null;
  const replyForm = host.kind === 'reply' && complete && decisions.length === 0 && fields.length > 0 && Boolean(host.submit || sent);
  const hasValue = Object.values(answerValues).some((value) => (Array.isArray(value) ? value.length > 0 : value.trim() !== ''));
  const fallback = <NotDrawn source={source} errors={notDrawnErrors ?? []} />;
  const rootChildren = blockProps.Stack.safeParse(blockNode.safeParse(root).data?.props).data?.children ?? [];
  const endsWithTabs = blockNode.safeParse(rootChildren.at(-1)).data?.typeName === 'Tabs';
  const sendInTabs = sendButton !== null && endsWithTabs;
  const sendBelow = sendInTabs ? null : sendButton;
  const waitingForm = host.kind === 'page' && Boolean(host.submit || sent)
    ? {
        endPath: sendInTabs ? blockPath('', rootChildren.length - 1) : null,
        end: sendInTabs ? <div className="flex flex-col gap-2">{noteElement}<Button props={sendButton} /></div> : null,
      }
    : null;
  if (parsed.kind === 'invalid') return fallback;
  if (parsed.kind === 'empty') return null;
  return (
    <div ref={blockRef} data-tr-ui-block="" className="tr-ui-block my-3">
      <BlockErrorBoundary source={source} fallback={fallback} onFailed={onNotDrawn}>
        <FormContext.Provider value={form}>
          <SlotContext.Provider value={slot}>
            <WaitingFormContext.Provider value={waitingForm}>
              <NodeRendererContext.Provider value={Node}>
                <Node value={parsed.root} />
              </NodeRendererContext.Provider>
            </WaitingFormContext.Provider>
          </SlotContext.Provider>
        </FormContext.Provider>
      </BlockErrorBoundary>
      {showNote && !slot && noteElement && !sendInTabs ? <div className="mt-2">{noteElement}</div> : null}
      {sendBelow || actions ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {sendBelow ? (
            <FormContext.Provider value={form}>
              <Button props={sendBelow} />
            </FormContext.Provider>
          ) : null}
          {actions ? <fieldset disabled={disabled} className="contents">{actions}</fieldset> : null}
        </div>
      ) : null}
      {replyForm && !sent ? (
        <div className="mt-2">
          <UiButton type="button" className="w-fit" disabled={disabled || !hasValue} onClick={() => sendReply(chosen)}>
            {t('chat.uiBlock.send')}
          </UiButton>
        </div>
      ) : null}
      {replyForm || (collects && decisions.length > 0 && (host.submit || (host.kind === 'reply' && sent))) ? (
        <div className="mt-1 flex min-h-6 items-center gap-2 typography-meta text-muted-foreground" aria-live="polite" data-export-ignore>
          {failed && (!replyForm || hasValue) ? <span className="text-[var(--status-error)]">{t('chat.uiBlock.sendFailed')}</span>
            : sent ? <span>{t('chat.uiBlock.sent')}</span>
              : chosen.size > 0 && decisions.length > 1
                ? <span>{t('chat.uiBlock.chosenCount', { count: chosen.size, total: decisions.length })}</span>
                : null}
          {canSendChosen ? (
            <UiButton type="button" variant="ghost" size="xs" className="text-foreground/80 hover:bg-transparent hover:text-foreground" disabled={disabled} onClick={() => send(chosen)}>
              {t('chat.uiBlock.sendChosen')}
            </UiButton>
          ) : null}
        </div>
      ) : null}
      {parsed.dropped.length > 0 ? <div className="mt-2"><NotDrawn source={source} errors={parsed.dropped} partial /></div> : null}
    </div>
  );
}

