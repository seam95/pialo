import * as React from 'react';

import type { TweakControlDefinition, TweakTargetSnapshot, TweakValue } from '@pialo/contracts';

import { ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';

import { computeTweakDiff } from './tweakDiff';

export interface TweakPanelProps {
  groups: readonly TweakTargetSnapshot[];
  edits: Readonly<Record<string, TweakValue>>;
  comparingOriginal: boolean;
  readOnly: boolean;
  onChange: (controlId: string, value: TweakValue) => void;
  onToggleCompare: (comparing: boolean) => void;
  onReset: () => void;
  onApply: () => void;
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

const normalizeColor = (value: TweakValue): string => {
  if (!isStringValue(value)) return String(value);
  const text = value.trim();
  const short = /^#([0-9a-fA-F]{3})$/.exec(text);
  if (short?.[1] !== undefined) {
    return `#${[...short[1]].map((channel) => channel + channel).join('')}`.toLowerCase();
  }
  const full = /^#([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(text);
  if (full?.[1] !== undefined) return `#${full[1]}`.toLowerCase();
  return value;
};

const TweakControl = ({ control, value, disabled, onChange }: TweakControlProps) => {
  if (control.kind === 'range') {
    return (
      <input
        type="range"
        aria-label={control.label}
        min={control.min ?? 0}
        max={control.max ?? 100}
        step={control.step ?? 1}
        value={isNumberValue(value) ? value : Number(control.value)}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-foreground"
      />
    );
  }
  if (control.kind === 'color') {
    return (
      <input
        type="color"
        aria-label={control.label}
        value={normalizeColor(isStringValue(value) ? value : control.value)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="size-8 cursor-pointer rounded border border-edge bg-transparent"
      />
    );
  }
  if (control.kind === 'toggle') {
    return (
      <input
        type="checkbox"
        aria-label={control.label}
        checked={value === true}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-foreground"
      />
    );
  }
  const options = control.options ?? [];
  return (
    <select
      aria-label={control.label}
      value={isStringValue(value) ? value : String(control.value)}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="rounded-md border border-edge bg-background px-2 py-1 typography-meta text-foreground"
    >
      {options.map((option) => (
        <option key={option} value={option}>{option}</option>
      ))}
    </select>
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
  const [open, setOpen] = React.useState(false);
  const visibleGroups = groups.filter((group) => group.visible);
  if (visibleGroups.length === 0) return null;
  const changes = computeTweakDiff(groups, edits).length;
  const releaseCompare = (): void => onToggleCompare(false);

  return (
    <>
      <ToolbarTooltipButton
        label={t('chat.visualize.tweak.open')}
        icon="settings-3"
        pressed={open}
        onClick={() => setOpen(true)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[min(32rem,100%)]">
          <DialogHeader>
            <DialogTitle>{t('chat.visualize.tweak.title')}</DialogTitle>
            <DialogDescription>{t('chat.visualize.tweak.description')}</DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60vh] flex-col gap-5 overflow-auto pe-1">
            {visibleGroups.map((group) => (
              <section key={group.groupId} aria-label={group.title} className="flex flex-col gap-2">
                <h3 className="typography-meta font-medium text-foreground">{group.title}</h3>
                {group.controls.map((control) => (
                  <label key={control.id} className="flex items-center justify-between gap-3 typography-meta text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">{control.label}</span>
                    <TweakControl
                      control={control}
                      value={controlValue(control, edits)}
                      disabled={readOnly}
                      onChange={(value) => onChange(control.id, value)}
                    />
                  </label>
                ))}
              </section>
            ))}
          </div>
          <DialogFooter>
            <Button
              variant={comparingOriginal ? 'secondary' : 'ghost'}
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
            <Button variant="ghost" onClick={onReset} disabled={readOnly || changes === 0}>
              {t('chat.visualize.tweak.reset')}
            </Button>
            <Button onClick={onApply} disabled={readOnly || changes === 0}>
              {t('chat.visualize.tweak.apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
