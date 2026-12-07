import * as React from 'react'

import { Icon } from '@/components/icon/Icon'
import { Button as UiButton } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DatePicker, TimePill } from '@/components/ui/date-time'
import { Input as FieldInput } from '@/components/ui/input'
import { Radio } from '@/components/ui/radio'
import { SortableTabsStrip } from '@/components/ui/sortable-tabs-strip'
import { Textarea } from '@/components/ui/textarea'
import { useCalendarPreferences } from '@/components/ui/useCalendarPreferences'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { blockProps, blockNode, choiceOption, decisionOf, DEFAULT_TIME, noteSlot, sliderStart } from './catalog'
import { useTabStepFocus } from '@/hooks/useTabStepFocus'
import { CardTitleContext, FormContext, InCardContext, PathContext, SlotContext, WaitingFormContext } from './uiBlockContext'
import { Children } from './uiBlockTree'
import { formatWithUnit, type NodeProps, useBlockProps } from './uiBlockValues'
import { Markdown } from './uiBlockShared'

function Tabs({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Tabs, props);
  const waiting = React.useContext(WaitingFormContext);
  const path = React.useContext(PathContext);
  const slot = React.useContext(SlotContext);
  const { t } = useI18n();
  const [active, setActive] = React.useState('0');
  const panel = React.useRef<HTMLDivElement>(null);
  const block = React.useRef<HTMLDivElement>(null);
  const stepped = React.useRef(false);
  useTabStepFocus(active, panel, block, stepped);
  if (!value) return null;
  const tabs = value.tabs.flatMap((node) => {
    const tab = blockProps.Tab.safeParse(blockNode.safeParse(node).data?.props);
    return tab.success ? [{ ...tab.data, node }] : [];
  });
  const activeIndex = Number(active) < tabs.length ? Number(active) : 0;
  const current = tabs[activeIndex];
  const next = !waiting || activeIndex >= tabs.length - 1 ? null : (
    <UiButton
      type="button"
      variant="outline"
      className="w-fit"
      onClick={() => {
        stepped.current = true;
        setActive(String(activeIndex + 1));
      }}
    >
      {t('chat.questionCard.next')}
    </UiButton>
  );
  const run = next && current ? noteSlot(current.node) : null;
  const tabSlot = run?.parent === '' ? { parent: path, index: run.index, element: null, trailing: next } : null;
  const footer = tabSlot ? null : next ?? (waiting?.endPath === path ? waiting.end : null);
  return (
    <div ref={block} className="flex flex-col gap-2">
      <SortableTabsStrip
        items={tabs.map((tab, index) => ({ id: String(index), label: tab.label }))}
        activeId={current ? String(activeIndex) : null}
        onSelect={setActive}
        variant="active-pill"
        layoutMode="scrollable"
        intrinsicWidth
        pillSize="toolbar"
        className="h-7 max-w-full self-start"
      />
      {(current || footer) && (
        <div ref={panel} tabIndex={-1} className="tr-box flex flex-col gap-3 outline-none">
          {current && (
            <InCardContext.Provider value>
              <SlotContext.Provider value={tabSlot || slot}><Children nodes={current.children} /></SlotContext.Provider>
            </InCardContext.Provider>
          )}
          {footer}
        </div>
      )}
    </div>
  );
}

function Choice({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Choice, props);
  const form = React.useContext(FormContext);
  if (!value) return null;
  const current = form.values[value.name];
  const chosen = Array.isArray(current) ? current : current ? [current] : [];
  const toggle = (option: string) => {
    if (form.disabled) return;
    if (!value.multiple) {
      form.setValue(value.name, option);
      return;
    }
    form.setValue(value.name, chosen.includes(option) ? chosen.filter((item) => item !== option) : [...chosen, option]);
  };
  return (
    <div className="flex flex-col gap-0.5">
      {value.label && <span className="typography-meta font-medium text-foreground">{value.label}</span>}
      <div className="flex flex-col" role={value.multiple ? 'group' : 'radiogroup'} aria-label={value.label || value.name}>
        {value.options.map((entry) => {
          const { label: option, description } = choiceOption.parse(entry);
          const selected = chosen.includes(option);
          return (
            <div
              key={option}
              onClick={() => toggle(option)}
              className={cn('px-1.5 py-1', form.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}
            >
              <div className="flex items-center gap-2">
                {value.multiple
                  ? <Checkbox checked={selected} onChange={() => toggle(option)} disabled={form.disabled} ariaLabel={option} />
                  : <Radio checked={selected} onChange={() => toggle(option)} disabled={form.disabled} ariaLabel={option} />}
                <span className={cn('typography-meta min-w-0', selected ? 'font-medium text-foreground' : 'text-foreground/80')}>{option}</span>
              </div>
              {description && <div className="typography-micro break-words ps-[22px] text-muted-foreground">{description}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ShortTextarea(props: React.ComponentProps<typeof Textarea>) {
  return <Textarea className="min-h-10" maxLength={4000} {...props} />;
}

function Input({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Input, props);
  const form = React.useContext(FormContext);
  if (!value) return null;
  const current = form.values[value.name];
  const text = Array.isArray(current) ? current.join(', ') : current ?? '';
  const onChange = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => form.setValue(value.name, event.target.value);
  return (
    <label className="flex flex-col gap-1">
      {value.label && <span className="typography-meta font-medium text-foreground">{value.label}</span>}
      {value.multiline
        ? <ShortTextarea rows={2} value={text} placeholder={value.placeholder} disabled={form.disabled} onChange={onChange} />
        : <FieldInput value={text} placeholder={value.placeholder} disabled={form.disabled} onChange={onChange} />}
    </label>
  );
}

function DateInput({ props }: NodeProps) {
  const value = useBlockProps(blockProps.DateInput, props);
  const form = React.useContext(FormContext);
  const { t } = useI18n();
  const { use24Hour } = useCalendarPreferences();
  const current = value ? form.values[value.name] : undefined;
  const text = Array.isArray(current) ? '' : current ?? '';
  const date = text.slice(0, 10);
  const [pendingTime, setPendingTime] = React.useState(DEFAULT_TIME);
  if (!value) return null;
  const time = text.slice(11, 16) || pendingTime;
  const set = (nextDate: string, nextTime: string) => {
    if (!form.disabled) form.setValue(value.name, value.time ? `${nextDate}T${nextTime}` : nextDate);
  };
  return (
    <div className="flex flex-col gap-1">
      {value.label && <span className="typography-meta font-medium text-foreground">{value.label}</span>}
      <fieldset disabled={form.disabled} className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0">
        <DatePicker
          value={date}
          onChange={(nextDate) => set(nextDate, time)}
          placeholder={t('sessions.scheduledTasks.editor.date.placeholder')}
          ariaLabel={value.label || value.name}
          disabled={form.disabled}
        />
        {value.time && (
          <TimePill
            value={time}
            use24Hour={use24Hour}
            hourAriaLabel={t('sessions.scheduledTasks.editor.time.hourAria')}
            minuteAriaLabel={t('sessions.scheduledTasks.editor.time.minuteAria')}
            periodAriaLabel={t('sessions.scheduledTasks.editor.time.periodAria')}
            amLabel={t('sessions.scheduledTasks.editor.time.period.am')}
            pmLabel={t('sessions.scheduledTasks.editor.time.period.pm')}
            onChange={(nextTime) => {
              setPendingTime(nextTime);
              if (date) set(date, nextTime);
            }}
          />
        )}
      </fieldset>
    </div>
  );
}

const SLIDER_CLASS = 'h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--interactive-border)] disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--primary-base)] [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[var(--primary-base)]';

function Slider({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Slider, props);
  const form = React.useContext(FormContext);
  if (!value) return null;
  const stored = Number(form.values[value.name]);
  const position = Number.isFinite(stored) ? stored : sliderStart(value);
  return (
    <label className="flex max-w-md flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-3 typography-meta">
        <span className="font-medium text-foreground">{value.label || value.name}</span>
        <span className="font-semibold tabular-nums text-foreground">{formatWithUnit(position, value.unit)}</span>
      </span>
      <input
        type="range"
        min={value.min}
        max={value.max}
        step={value.step ?? 1}
        value={position}
        disabled={form.disabled}
        onChange={(event) => form.setValue(value.name, event.target.value)}
        className={SLIDER_CLASS}
      />
      <span className="flex justify-between typography-micro tabular-nums text-muted-foreground">
        <span>{formatWithUnit(value.min, value.unit)}</span>
        <span>{formatWithUnit(value.max, value.unit)}</span>
      </span>
    </label>
  );
}

function Details({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Details, props);
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  if (!value || value.children.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
        className="flex w-fit items-center gap-1 text-start font-medium text-foreground/80 transition-colors hover:text-foreground"
      >
        <Icon name="arrow-right-s" className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-150', open && 'rotate-90 rtl:-rotate-90')} />
        <Markdown source={value.title} className="tr-ui-block-title" />
      </button>
      <div id={panelId} hidden={!open} className="flex flex-col gap-3 ps-5">
        <Children nodes={value.children} />
      </div>
    </div>
  );
}

function Button({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Button, props);
  const form = React.useContext(FormContext);
  const cardTitle = React.useContext(CardTitleContext);
  if (!value) return null;
  const decision = form.titled ? decisionOf(form.titles, cardTitle, value.value) : value.value ?? '';
  const chosen = form.chosen.get(decision) === value.label;
  const recommended = value.variant === 'primary' && !form.chosen.has(decision);
  return (
    <UiButton
      type="button"
      variant={chosen || recommended ? 'default' : 'outline'}
      className="w-fit"
      aria-pressed={chosen}
      disabled={form.disabled}
      onClick={() => form.press(value.label, form.titled ? decision : value.value)}
    >
      {chosen && <Icon name="check" className="size-3.5" />}
      {value.label}
    </UiButton>
  );
}
export { Tabs, Choice, Input, DateInput, Slider, Details, Button, ShortTextarea }
