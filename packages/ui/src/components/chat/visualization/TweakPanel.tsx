import * as React from 'react';
import { Popover } from '@base-ui/react/popover';

import type { TweakControlDefinition, TweakTargetSnapshot, TweakValue } from '@pialo/contracts';

import type { VisualizationFollowUpResult } from '@/hooks/useVisualizationFollowUp';

import { ButtonTooltip, ToolbarButton } from '@/components/ui/action-toolbar';
import { Button } from '@/components/ui/button';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { useI18n } from '@/lib/i18n';
import { useDeviceInfo } from '@/lib/device';
import { useVisualizationTweakPanelCompareReset } from '@/hooks/useVisualizationTweakSession';

import { computeTweakDiff } from './tweakDiff';
import { normalizeColor } from './tweakColor';

export interface TweakPanelProps {
  groups: readonly TweakTargetSnapshot[];
  edits: Readonly<Record<string, TweakValue>>;
  comparingOriginal: boolean;
  readOnly: boolean;
  onChange: (controlId: string, value: TweakValue) => void;
  onToggleCompare: (comparing: boolean) => void;
  onReset: () => void;
  onApply: () => void | VisualizationFollowUpResult | Promise<VisualizationFollowUpResult>;
}

interface TweakControlProps {
  control: TweakControlDefinition;
  value: TweakValue;
  disabled: boolean;
  onChange: (value: TweakValue) => void;
}

const controlValue = (control: TweakControlDefinition, edits: Readonly<Record<string, TweakValue>>): TweakValue => (
  edits[control.id] ?? control.value
);

const isNumberValue = (value: TweakValue): value is number => Object.prototype.toString.call(value) === '[object Number]';

const isStringValue = (value: TweakValue): value is string => Object.prototype.toString.call(value) === '[object String]';

const TweakControl = ({ control, value, disabled, onChange }: TweakControlProps) => {
  if (control.kind === 'range') {
    const current = isNumberValue(value) ? value : Number(control.value);
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span dir="auto" className="min-w-0 flex-1 truncate typography-meta text-muted-foreground">{control.label}</span>
          <span data-tweak-value="" dir="auto" className="shrink-0 tabular-nums typography-meta text-foreground">
            {control.unit ? `${current} ${control.unit}` : current}
          </span>
        </div>
        <input
          type="range"
          aria-label={control.label}
          min={control.min ?? 0}
          max={control.max ?? 100}
          step={control.step ?? 1}
          value={current}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
          className="w-full accent-foreground"
        />
      </div>
    );
  }
  if (control.kind === 'color') {
    return (
      <label className="flex items-center justify-between gap-3 typography-meta text-muted-foreground">
        <span dir="auto" className="min-w-0 flex-1 truncate">{control.label}</span>
        <input
          type="color"
          aria-label={control.label}
          value={normalizeColor(isStringValue(value) ? value : control.value)}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="size-8 cursor-pointer rounded border border-edge bg-transparent"
        />
      </label>
    );
  }
  if (control.kind === 'toggle') {
    return (
      <label className="flex items-center justify-between gap-3 typography-meta text-muted-foreground">
        <span dir="auto" className="min-w-0 flex-1 truncate">{control.label}</span>
        <input
          type="checkbox"
          aria-label={control.label}
          checked={value === true}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="size-4 accent-foreground"
        />
      </label>
    );
  }
  const options = control.options ?? [];
  return (
    <label className="flex items-center justify-between gap-3 typography-meta text-muted-foreground">
      <span dir="auto" className="min-w-0 flex-1 truncate">{control.label}</span>
      <select
        aria-label={control.label}
        dir="auto"
        value={isStringValue(value) ? value : String(control.value)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="max-w-[9rem] rounded-md border border-edge bg-background px-2 py-1 typography-meta text-foreground"
      >
        {options.map((option) => (
          <option key={option} value={option} dir="auto">{option}</option>
        ))}
      </select>
    </label>
  );
};

export const TweakPanel = ({
  groups,
  edits,
  comparingOriginal,
  readOnly,
  onChange,
  onToggleCompare,
  onReset,
  onApply,
}: TweakPanelProps) => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const [open, setOpen] = React.useState(false);
  const visibleGroups = groups.filter((group) => group.visible);
  const hasVisibleGroups = visibleGroups.length > 0;
  useVisualizationTweakPanelCompareReset(open, hasVisibleGroups, comparingOriginal, onToggleCompare);
  if (!hasVisibleGroups) return null;
  const changes = computeTweakDiff(visibleGroups, edits).length;
  const releaseCompare = (): void => onToggleCompare(false);
  const close = (): void => setOpen(false);

  const body = (
    <div className={isMobile
      ? 'flex flex-col gap-4 pe-1'
      : 'flex max-h-[min(60vh,420px)] flex-col gap-4 overflow-y-auto pe-1'}
    >
      {visibleGroups.map((group) => (
        <section key={group.groupId} aria-label={group.title} className="flex flex-col gap-2">
          <h3 dir="auto" className="typography-meta font-medium text-foreground">{group.title}</h3>
          {group.controls.map((control) => (
            <TweakControl
              key={control.id}
              control={control}
              value={controlValue(control, edits)}
              disabled={readOnly}
              onChange={(value) => onChange(control.id, value)}
            />
          ))}
        </section>
      ))}
    </div>
  );

  const footer = (
    <div className="flex items-center justify-end gap-1 border-t border-edge-muted pt-3">
      <Button
        data-tweak-action="compare"
        variant={comparingOriginal ? 'secondary' : 'ghost'}
        size="sm"
        onPointerDown={() => onToggleCompare(true)}
        onPointerUp={releaseCompare}
        onPointerLeave={releaseCompare}
        onPointerCancel={releaseCompare}
        onKeyDown={(event) => { if (event.key === ' ' || event.key === 'Enter') onToggleCompare(true); }}
        onKeyUp={releaseCompare}
        onBlur={releaseCompare}
      >
        {t('chat.visualize.tweak.compare')}
      </Button>
      <Button data-tweak-action="reset" variant="ghost" size="sm" onClick={onReset} disabled={readOnly || changes === 0}>
        {t('chat.visualize.tweak.reset')}
      </Button>
      <Button
        data-tweak-action="apply"
        size="sm"
        onClick={() => {
          const result = onApply();
          if (result === undefined) { close(); return; }
          void Promise.resolve(result).then((outcome) => { if (outcome !== 'rejected') close(); });
        }}
        disabled={readOnly || changes === 0}
      >
        {t('chat.visualize.tweak.apply')}
      </Button>
    </div>
  );

  const trigger = (
    <ToolbarButton
      data-tweak-trigger=""
      label={t('chat.visualize.tweak.open')}
      icon="settings-3"
      pressed={open}
      aria-haspopup="dialog"
      onClick={() => setOpen((value) => !value)}
    />
  );

  if (isMobile) {
    return (
      <>
        {trigger}
        <MobileOverlayPanel
          open={open}
          title={t('chat.visualize.tweak.title')}
          onClose={close}
          contentMaxHeightClassName="max-h-[45vh]"
          footer={footer}
        >
          <p className="px-2 pb-2 typography-meta text-muted-foreground">{t('chat.visualize.tweak.description')}</p>
          {body}
        </MobileOverlayPanel>
      </>
    );
  }

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
        <ButtonTooltip label={t('chat.visualize.tweak.open')} side="bottom">
          <Popover.Trigger
            render={<ToolbarButton data-tweak-trigger="" label={t('chat.visualize.tweak.open')} icon="settings-3" pressed={open} aria-haspopup="dialog" />}
          />
        </ButtonTooltip>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-50">
            <Popover.Popup
              className="tr-glass-popover tr-glass-floating tr-popup-motion flex w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl p-4 outline-none"
              initialFocus={false}
            >
              <div className="flex flex-col gap-1">
                <Popover.Title className="typography-ui-label font-semibold text-foreground">
                  {t('chat.visualize.tweak.title')}
                </Popover.Title>
                <Popover.Description className="typography-meta text-muted-foreground">
                  {t('chat.visualize.tweak.description')}
                </Popover.Description>
              </div>
              {body}
              {footer}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
};
