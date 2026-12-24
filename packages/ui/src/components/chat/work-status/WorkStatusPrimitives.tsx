import React from 'react';
import { cn } from '@/lib/utils';
import { Icon } from '@/components/icon/Icon';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useUIStore } from '@/stores/useUIStore';
import type { IconName } from '@/components/icon/icons';
import { useSettledHeightMorphRef } from '@/lib/motion/useSizeMorph';
import { useI18n } from '@/lib/i18n';
import { shouldFoldRows, useListFold } from './listFold';
import { WORK_STATUS_SECTION_CATEGORY, type WorkStatusCategory, type WorkStatusSectionId } from './sections';
import { WorkStatusTouchContext } from './touchContext';


const TOUCH_SECTION_CLASS = 'flex flex-col [&:not(:first-child)]:mt-5';
const DESKTOP_SECTION_CLASS = 'flex flex-col *:shrink-0';
const PANEL_CARD_CLASS = 'tr-tile tr-work-status-card flex flex-col rounded-xl p-1.5 *:shrink-0';

const HEADING_CLASS = 'text-[0.8125rem] font-medium text-muted-foreground';
const TOUCH_HEADING_CLASS = 'typography-meta font-semibold text-muted-foreground';
const SUMMARY_CLASS = 'min-w-0 max-w-[68%] truncate text-end tabular-nums';
const SUMMARY_DESKTOP_CLASS = 'text-[0.8125rem] text-muted-foreground';
const SUMMARY_TOUCH_CLASS = 'typography-meta text-muted-foreground';

const TouchCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-col rounded-xl bg-foreground/[0.03] py-0.5">{children}</div>
);

export const WorkStatusPanelCard: React.FC<{
  settleKey: string | null;
  children: React.ReactNode;
}> = ({ settleKey, children }) => {
  const morph = useSettledHeightMorphRef(settleKey);
  return (
    <div ref={morph} className={PANEL_CARD_CLASS}>
      {children}
    </div>
  );
};

const SECTION_CATEGORY_MAP = new Map<string, WorkStatusCategory>(Object.entries(WORK_STATUS_SECTION_CATEGORY));

export const WorkStatusCard: React.FC<{
  label: string;
  sectionId?: string;
  children: React.ReactNode;
}> = ({ label, sectionId, children }) => {
  const resolvedCategory = sectionId ? SECTION_CATEGORY_MAP.get(sectionId) : undefined;
  return (
    <section
      aria-label={label}
      data-work-status-section={sectionId}
      data-work-status-category={resolvedCategory}
      className={DESKTOP_SECTION_CLASS}
    >
      {children}
    </section>
  );
};

const HOVER_TOGGLE_CLASSES = {
  section: {
    iconHide: 'group-hover/section:opacity-0 group-focus-visible/section:opacity-0',
    chevronShow: 'group-hover/section:text-foreground group-hover/section:opacity-100 group-focus-visible/section:text-foreground group-focus-visible/section:opacity-100',
    chevronHoverText: 'group-hover/section:text-foreground group-focus-visible/section:text-foreground',
  },
  row: {
    iconHide: 'group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0',
    chevronShow: 'group-hover/row:text-foreground group-hover/row:opacity-100 group-has-[:focus-visible]/row:text-foreground group-has-[:focus-visible]/row:opacity-100',
    chevronHoverText: 'group-hover/row:text-foreground group-has-[:focus-visible]/row:text-foreground',
  },
} as const;

export const WorkStatusHoverToggleIcon: React.FC<{
  icon?: IconName;
  iconNode?: React.ReactNode;
  iconColor?: string;
  expanded: boolean;
  trigger: 'section' | 'row';
}> = ({ icon, iconNode, iconColor, expanded, trigger }) => {
  const classes = HOVER_TOGGLE_CLASSES[trigger];
  const chevronName = expanded ? 'arrow-down-s' : 'arrow-right-s';
  if (!iconNode && !icon) {
    return (
      <Icon
        name={chevronName}
        aria-hidden
        className={cn('size-[13px] shrink-0 text-muted-foreground transition-colors', classes.chevronHoverText)}
      />
    );
  }
  return (
    <span className="relative inline-flex size-[13px] shrink-0 items-center justify-center" aria-hidden="true">
      <span className={cn('inline-flex items-center justify-center transition-opacity', classes.iconHide)}>
        {iconNode ?? (icon ? (
          <Icon
            name={icon}
            className={cn('size-[13px] shrink-0', !iconColor && 'text-muted-foreground')}
            style={iconColor ? { color: iconColor } : undefined}
          />
        ) : null)}
      </span>
      <Icon
        name={chevronName}
        className={cn('absolute inset-0 size-[13px] text-muted-foreground opacity-0 transition-opacity', classes.chevronShow)}
      />
    </span>
  );
};

export const WorkStatusSection: React.FC<{
  title: string;
  sectionId?: WorkStatusSectionId;
  icon?: IconName;
  subject?: React.ReactNode;
  summary?: React.ReactNode;
  action?: React.ReactNode;
  headless?: boolean;
  children: React.ReactNode;
}> = ({ title, sectionId, icon, subject, summary, action, headless = false, children }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const trailing = summary ?? subject;
  const hasTrailing = trailing !== undefined && trailing !== null;
  if (!touch) {
    return (
      <WorkStatusCard label={title} sectionId={sectionId}>
        {headless ? null : (
          <div
            data-work-status-heading
            className={cn('flex h-7 items-center gap-1', action ? 'ps-1.5' : 'px-1.5')}
          >
            <div className={cn('flex min-w-0 flex-1 items-center gap-2', action && 'pe-0.5')}>
              {icon ? <Icon name={icon} className="size-[13px] shrink-0 text-muted-foreground" /> : null}
              <h3 className={cn(HEADING_CLASS, 'min-w-0 flex-1 truncate')}>{title}</h3>
              {hasTrailing ? (
                <span dir="auto" className={cn(SUMMARY_CLASS, SUMMARY_DESKTOP_CLASS)}>{trailing}</span>
              ) : null}
            </div>
            {action}
          </div>
        )}
        {children}
      </WorkStatusCard>
    );
  }
  return (
    <section className={TOUCH_SECTION_CLASS}>
      <div
        data-work-status-heading
        className="mb-1.5 flex min-h-6 items-center gap-2 px-2.5"
      >
        <h3 className={cn(TOUCH_HEADING_CLASS, 'min-w-0 flex-1 truncate')}>
          {title}
        </h3>
        {hasTrailing ? (
          <span dir="auto" className={cn(SUMMARY_CLASS, SUMMARY_TOUCH_CLASS)}>{trailing}</span>
        ) : null}
        {action}
      </div>
      <TouchCard>{children}</TouchCard>
    </section>
  );
};

export const WorkStatusCollapsibleSection: React.FC<{
  id: string;
  title: string;
  icon?: IconName;
  iconNode?: React.ReactNode;
  iconColor?: string;
  summary?: React.ReactNode;
  action?: React.ReactNode;
  actionLayout?: 'inline' | 'below';
  defaultExpanded?: boolean;
  collapsedContent?: React.ReactNode;
  children: React.ReactNode;
}> = ({ id, title, icon, iconNode, iconColor, summary, action, actionLayout = 'inline', defaultExpanded = false, collapsedContent, children }) => {
  const stored = useUIStore(
    React.useCallback((state) => state.workStatusExpandedSections[id], [id]),
  );
  const setExpandedInStore = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const touch = React.useContext(WorkStatusTouchContext);
  const expanded = stored ?? defaultExpanded;
  const hasInlineAction = actionLayout === 'inline' && action !== undefined && action !== null && action !== false;
  if (!touch) {
    return (
      <WorkStatusCard label={title} sectionId={id}>
        <div data-work-status-heading className={cn('flex items-center gap-1', actionLayout === 'inline' && 'h-7')}>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpandedInStore(id, !expanded)}
            className={cn(
              'group/section flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md text-start transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]',
              hasInlineAction ? 'ps-1.5 pe-0.5' : 'px-1.5',
            )}
          >
            <WorkStatusHoverToggleIcon
              icon={icon}
              iconNode={iconNode}
              iconColor={iconColor}
              expanded={expanded}
              trigger="section"
            />
            <span className={cn(HEADING_CLASS, 'min-w-0 truncate transition-colors group-hover/section:text-foreground')}>{title}</span>
            <span className="flex-1" />
            {summary !== undefined && summary !== null ? (
              <span dir="auto" className={cn(SUMMARY_CLASS, SUMMARY_DESKTOP_CLASS)}>{summary}</span>
            ) : null}
          </button>
          {actionLayout === 'inline' ? action : null}
        </div>
        {actionLayout === 'below' ? action : null}
        {expanded ? children : collapsedContent}
      </WorkStatusCard>
    );
  }
  return (
    <section data-work-status-section={id} className={TOUCH_SECTION_CLASS}>
      <div data-work-status-heading className="mb-1.5 flex min-h-9 items-center gap-1 ps-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpandedInStore(id, !expanded)}
          className="group/section flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md text-start transition-colors hover:text-foreground"
        >
          {iconNode ?? (icon ? (
            <Icon
              name={icon}
              className={cn('size-3.5 shrink-0', !iconColor && 'text-muted-foreground')}
              style={iconColor ? { color: iconColor } : undefined}
            />
          ) : null)}
          <span className={cn(TOUCH_HEADING_CLASS, 'min-w-0 truncate transition-colors group-hover/section:text-foreground')}>{title}</span>
          <span className="flex-1" />
          {summary !== undefined && summary !== null ? (
            <span dir="auto" className={cn(SUMMARY_CLASS, SUMMARY_TOUCH_CLASS)}>{summary}</span>
          ) : null}
          <Icon
            name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
            className="me-2.5 size-3.5 shrink-0 text-muted-foreground"
          />
        </button>
        {actionLayout === 'inline' ? action : null}
      </div>
      {actionLayout === 'below' ? action : null}
      {expanded
        ? (children != null && children !== false ? <TouchCard>{children}</TouchCard> : null)
        : (collapsedContent != null && collapsedContent !== false ? <TouchCard>{collapsedContent}</TouchCard> : null)}
    </section>
  );
};

type RowProps = {
  icon?: IconName;
  iconColor?: string;
  leading?: React.ReactNode;
  label: React.ReactNode;
  value?: React.ReactNode;
  detail?: React.ReactNode;
  muted?: boolean;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
  expanded?: boolean;
  tooltip?: React.ReactNode;
  className?: string;
  labelDir?: 'auto' | 'ltr';
  ariaCurrent?: React.AriaAttributes['aria-current'];
};

export const WorkStatusRow: React.FC<RowProps> = ({
  icon,
  iconColor,
  leading,
  label,
  value,
  detail,
  muted,
  onClick,
  ariaLabel,
  expanded,
  tooltip,
  className,
  labelDir,
  ariaCurrent,
}) => {
  const labelId = React.useId();
  const touch = React.useContext(WorkStatusTouchContext);
  const twoLines = detail !== undefined && detail !== null;
  const leadingNode = leading ?? (icon ? (
    <Icon
      name={icon}
      className={cn('size-[13px] shrink-0', !iconColor && 'text-muted-foreground')}
      style={iconColor ? { color: iconColor } : undefined}
    />
  ) : null);
  const leadingSlot = touch && leadingNode ? (
    <span className="flex size-5 shrink-0 items-center justify-center [&>span]:size-5 [&_svg]:size-4">{leadingNode}</span>
  ) : leadingNode;
  const firstLine = (
    <>
      <span id={labelId} dir={labelDir} className={cn('min-w-0 flex-1 truncate', labelDir && 'tr-ui-start-align', touch ? 'typography-ui-label' : 'text-[0.8125rem]', muted && 'text-muted-foreground')}>
        {label}
      </span>
      {value !== undefined && value !== null ? (
        <span className={cn('flex shrink-0 items-center gap-1.5 tabular-nums text-foreground', touch ? 'typography-ui-label font-medium' : 'text-[0.8125rem] font-medium')}>{value}</span>
      ) : null}
    </>
  );
  const body = twoLines ? (
    <>
      {leadingSlot ? <span className={cn('flex shrink-0 items-center', touch ? 'h-6' : 'h-5')}>{leadingSlot}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('flex min-w-0 items-center', touch ? 'h-6 gap-3' : 'h-5 gap-2')}>{firstLine}</span>
        <span className={cn('min-w-0 truncate text-muted-foreground', touch ? 'typography-meta' : 'text-[0.6875rem] leading-4')}>{detail}</span>
      </span>
    </>
  ) : (
    <>
      {leadingSlot}
      {firstLine}
    </>
  );

  const shared = cn(
    'flex w-full text-start text-muted-foreground',
    twoLines ? 'items-start' : 'items-center',
    touch
      ? cn('min-h-11 gap-3 rounded-xl px-2.5', twoLines && 'py-1.5')
      : cn('gap-2 rounded-md px-1.5', twoLines ? 'py-1' : 'h-7'),
    className,
  );

  const row = onClick ? (
    <div aria-current={ariaCurrent} className={cn(shared, 'group/row relative transition-colors hover:text-foreground')}>
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : labelId}
        aria-expanded={expanded}
        className="absolute inset-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]"
      />
      <div className={cn('pointer-events-none relative flex min-w-0 flex-1 [&_a]:pointer-events-auto [&_button]:pointer-events-auto', twoLines ? 'items-start' : 'items-center', touch ? 'gap-3' : 'gap-2')}>
        {body}
      </div>
    </div>
  ) : <div aria-current={ariaCurrent} className={shared} tabIndex={tooltip ? 0 : undefined}>{body}</div>;

  if (!tooltip) return row;

  return (
    <HoverTooltip
      side="top"
      sideOffset={4}
      contentClassName="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start"
      label={tooltip}
    >
      {row}
    </HoverTooltip>
  );
};


type WorkStatusTone = 'default' | 'muted' | 'success' | 'error' | 'warning' | 'info';

const TONE_COLOR: Record<Exclude<WorkStatusTone, 'default' | 'muted'>, string> = {
  success: 'var(--status-success)',
  error: 'var(--status-error)',
  warning: 'var(--status-warning)',
  info: 'var(--status-info)',
};

export const WorkStatusValue: React.FC<{
  children: React.ReactNode;
  tone?: WorkStatusTone;
}> = ({ children, tone = 'default' }) => (
  <span
    dir="auto"
    className={tone === 'muted' ? 'font-normal text-muted-foreground' : undefined}
    style={tone === 'default' || tone === 'muted' ? undefined : { color: TONE_COLOR[tone] }}
  >
    {children}
  </span>
);

export const WorkStatusCallout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  return (
    <div
      className={cn(
        'flex items-center gap-2 font-medium',
        touch ? 'mx-1.5 my-1 rounded-lg px-2.5 py-2 typography-ui-label' : 'mx-1.5 mb-1 rounded-md px-2 py-1.5 text-[0.8125rem]',
      )}
      style={{ backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
    >
      <Icon name="alert" className={cn('shrink-0', touch ? 'size-4' : 'size-[13px]')} />
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
};

export const WorkStatusReserveOverlay: React.FC<{
  reservePercent: number;
  tooltip?: React.ReactNode;
  tone?: 'neutral' | 'warning';
}> = ({ reservePercent, tooltip, tone = 'neutral' }) => {
  const reserve = Number.isFinite(reservePercent) ? Math.max(0, Math.min(100, reservePercent)) : 0;
  if (reserve <= 0) return null;
  const bar = (
    <div
      data-reserve-meter=""
      className="absolute inset-y-0 end-0 overflow-hidden rounded-e-full"
      style={{ width: `${reserve}%` }}
    >
      <div
        className={cn('h-full w-full', tone === 'warning' && 'opacity-70')}
        style={{
          backgroundImage: tone === 'warning'
            ? 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--muted-foreground) 35%, transparent) 0 1px, transparent 1px 4px)'
            : 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--muted-foreground) 32%, transparent) 0 1px, transparent 1px 4px)',
        }}
      />
      <div
        className={cn(
          'absolute inset-y-0 start-0',
          tone === 'warning'
            ? 'w-[1.5px] bg-[var(--status-warning)]'
            : 'w-px bg-[color-mix(in_srgb,var(--muted-foreground)_45%,transparent)]',
        )}
      />
    </div>
  );
  if (!tooltip) return bar;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>{bar}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="whitespace-nowrap">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
};

const RING_SIZE = 18;
const RING_STROKE = 2;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const ContextRing: React.FC<{ percent: number; arcColor?: string; className?: string }> = ({
  percent: rawPercent,
  arcColor = 'currentColor',
  className,
}) => {
  const percent = Number.isFinite(rawPercent) ? Math.min(100, Math.max(0, rawPercent)) : 0;
  return (
    <svg
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      data-context-ring=""
      className={cn('shrink-0', className)}
      aria-hidden="true"
    >
      <circle
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.28}
        strokeWidth={RING_STROKE}
      />
      {percent > 0 ? (
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          fill="none"
          stroke={arcColor}
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={RING_CIRCUMFERENCE * (1 - percent / 100)}
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
        />
      ) : null}
    </svg>
  );
};

export const WorkStatusFoldRow: React.FC<{
  open: boolean;
  onToggle: () => void;
  label: string;
}> = ({ open, onToggle, label }) => {
  const { t } = useI18n();
  return (
    <WorkStatusRow
      leading={(
        <Icon
          name={open ? 'arrow-up-s' : 'arrow-down-s'}
          className="size-[13px] shrink-0 text-muted-foreground"
        />
      )}
      muted
      label={open ? t('chat.workStatus.list.showLess') : label}
      onClick={onToggle}
      expanded={open}
    />
  );
};

export const WorkStatusRowFold: React.FC<{
  rows: React.ReactNode[];
  limit: number;
  resetKey: string | null;
  label?: (hidden: number) => string;
}> = ({ rows, limit, resetKey, label }) => {
  const { t } = useI18n();
  const [open, toggle] = useListFold(resetKey);
  const hidden = rows.length - limit;
  if (!shouldFoldRows(rows.length, limit)) return <>{rows}</>;
  return (
    <>
      {rows.slice(0, limit)}
      {open ? <div className="tr-status-reveal flex flex-col">{rows.slice(limit)}</div> : null}
      <WorkStatusFoldRow
        open={open}
        onToggle={toggle}
        label={label ? label(hidden) : t('chat.workStatus.list.showMore', { count: hidden })}
      />
    </>
  );
};

export const WorkStatusNote: React.FC<{ children: React.ReactNode; truncate?: boolean; tooltip?: string }> = ({ children, truncate, tooltip }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const note = (
    <p
      className={cn(
        'text-muted-foreground tabular-nums',
        touch ? 'mb-2 ms-[2.625rem] me-2.5 typography-meta' : 'mx-1.5 mb-1 text-[0.6875rem] leading-4',
        (truncate || tooltip) && 'truncate',
      )}
      tabIndex={tooltip ? 0 : undefined}
    >
      {children}
    </p>
  );
  if (!tooltip) return note;
  return (
    <HoverTooltip
      side="top"
      sideOffset={4}
      contentClassName="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start"
      label={tooltip}
    >
      {note}
    </HoverTooltip>
  );
};
