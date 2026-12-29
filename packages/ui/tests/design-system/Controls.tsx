import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { MobileSheetRow } from '@/components/ui/MobileSheetList';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsChipGroup';

const BUTTON_VARIANTS = [
  { variant: 'default', label: 'default' },
  { variant: 'destructive', label: 'destructive' },
  { variant: 'info', label: 'info' },
  { variant: 'neutral', label: 'neutral' },
  { variant: 'outline', label: 'outline' },
  { variant: 'chip', label: 'chip' },
  { variant: 'secondary', label: 'secondary' },
  { variant: 'ghost', label: 'ghost' },
  { variant: 'link', label: 'link' },
] satisfies ReadonlyArray<{ variant: NonNullable<React.ComponentProps<typeof Button>['variant']>; label: string }>;

const BUTTON_SIZES = [
  { size: 'xs', label: 'xs' },
  { size: 'sm', label: 'sm' },
  { size: 'default', label: 'default' },
  { size: 'lg', label: 'lg' },
] satisfies ReadonlyArray<{ size: NonNullable<React.ComponentProps<typeof Button>['size']>; label: string }>;

const SELECT_OPTIONS = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma', disabled: true },
];

const CHIP_OPTIONS = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma', disabled: true },
];

const ButtonExample: React.FC = () => {
  const [loading, setLoading] = React.useState(false);
  const [clicks, setClicks] = React.useState(0);

  return (
    <div data-example="buttons" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {BUTTON_VARIANTS.map((item) => (
          <Button
            key={item.variant}
            id={`example-button-${item.variant}`}
            variant={item.variant}
            aria-pressed={item.variant === 'chip' ? true : undefined}
          >
            {item.label}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {BUTTON_SIZES.map((item) => (
          <Button key={item.size} id={`example-button-size-${item.size}`} size={item.size}>
            {item.label}
          </Button>
        ))}
        <Button id="example-button-size-icon" size="icon" aria-label="Icon size">
          <Icon name="more" className="size-4" />
        </Button>
        <Button id="example-button-size-icon-sm" size="icon-sm" aria-label="Small icon size">
          <Icon name="more" className="size-4" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button id="example-button-hover" variant="default">Hover and press</Button>
        <Button
          id="example-button-disabled"
          variant="outline"
          disabled
          onClick={() => setClicks((count) => count + 1)}
        >
          Disabled
        </Button>
        <output data-example-status="button-clicks">{clicks}</output>
        <Button
          id="example-button-loading"
          variant="secondary"
          disabled={loading}
          aria-busy={loading}
          onClick={() => setLoading(true)}
        >
          {loading ? <Spinner aria-hidden /> : <Icon name="check" className="size-4" />}
          <span>Save changes</span>
        </Button>
      </div>
    </div>
  );
};

const InputExample: React.FC = () => (
  <div data-example="inputs" className="space-y-3">
    <Button id="example-input-anchor" size="sm" variant="outline">Before input</Button>
    <div className="grid gap-3">
      <label htmlFor="example-input-default" className="typography-micro text-muted-foreground">
        Default
        <Input id="example-input-default" placeholder="Default input" className="mt-1" />
      </label>
      <label htmlFor="example-input-compact" className="typography-micro text-muted-foreground">
        Compact
        <Input id="example-input-compact" inputSize="compact" placeholder="Compact input" className="mt-1" />
      </label>
      <label htmlFor="example-input-invalid" className="typography-micro text-muted-foreground">
        Invalid
        <Input id="example-input-invalid" aria-invalid="true" placeholder="Invalid input" className="mt-1" />
      </label>
      <label htmlFor="example-input-disabled" className="typography-micro text-muted-foreground">
        Disabled
        <Input id="example-input-disabled" disabled placeholder="Disabled input" className="mt-1" />
      </label>
    </div>
  </div>
);

const SelectExample: React.FC = () => {
  const [value, setValue] = React.useState('alpha');
  const label = SELECT_OPTIONS.find((option) => option.value === value)?.label ?? value;

  return (
    <div data-example="select" className="space-y-2">
      <span id="example-select-label" className="typography-micro text-muted-foreground">Select</span>
      <Select value={value} onValueChange={setValue}>
        <SelectTrigger id="example-select" className="w-52" aria-labelledby="example-select-label">
          <SelectValue>{(current) => SELECT_OPTIONS.find((option) => option.value === current)?.label ?? label}</SelectValue>
        </SelectTrigger>
        <SelectContent portalToBody>
          {SELECT_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              <span data-option-value={option.value}>{option.label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

const MenuExample: React.FC = () => {
  const [selected, setSelected] = React.useState('none');

  return (
    <div data-example="menu" className="space-y-2">
      <div className="h-[230px] w-[300px] rounded-lg bg-background p-8">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button id="example-menu-trigger" size="sm" variant="outline">Open menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent portalToBody>
            <DropdownMenuItem onSelect={() => setSelected('one')}>
              <span data-menu-item="one">One</span>
            </DropdownMenuItem>
            <DropdownMenuItem disabled>
              <span data-menu-item="two">Two</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setSelected('three')}>
              <span data-menu-item="three">Three</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <output data-example-status="menu-selected">{selected}</output>
    </div>
  );
};

const ChipExample: React.FC = () => {
  const [value, setValue] = React.useState('alpha');

  return (
    <div data-example="chip-group">
      <SettingsChipGroup value={value} onChange={setValue} aria-label="Example choice" options={CHIP_OPTIONS} />
    </div>
  );
};

const SheetRowsExample: React.FC = () => {
  const [selected, setSelected] = React.useState('alpha');

  return (
    <div data-example="sheet-rows" className="max-w-xs rounded-lg border border-edge-muted">
      <MobileSheetRow selected={selected === 'alpha'} onClick={() => setSelected('alpha')}>Alpha</MobileSheetRow>
      <MobileSheetRow selected={selected === 'beta'} onClick={() => setSelected('beta')}>Beta</MobileSheetRow>
      <MobileSheetRow disabled>Disabled</MobileSheetRow>
    </div>
  );
};

const TooltipExample: React.FC = () => (
  <div data-example="tooltip">
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button id="example-tooltip-trigger" size="sm" variant="outline">Card tooltip</Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" surface="card">Tooltip details</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>
);

const VisualFixtures: React.FC = () => (
  <div data-example="visual-fixtures" className="space-y-3">
    <div data-visual="form-controls" className="w-[560px] space-y-3 rounded-lg bg-background p-4 text-foreground">
      <div className="flex items-center gap-2">
        <Button id="visual-button-save" size="sm">Save</Button>
        <Button id="visual-button-cancel" size="sm" variant="outline">Cancel</Button>
        <Input id="visual-input-search" inputSize="compact" className="w-44" aria-label="Search" placeholder="Search" />
        <Input id="visual-input-disabled" inputSize="compact" className="w-44" disabled aria-label="Disabled" placeholder="Disabled" />
      </div>
      <div className="flex items-center gap-2">
        <span className="typography-meta text-muted-foreground">Project actions</span>
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label="Project action options">
          <Icon name="more" className="size-4" />
        </Button>
        <span className="typography-meta text-muted-foreground">Worktrees</span>
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label="Worktree command options">
          <Icon name="more" className="size-4" />
        </Button>
      </div>
    </div>
  </div>
);

export const Controls: React.FC = () => (
  <section data-example="controls" className="space-y-8">
    <h2 className="typography-settings-page-title text-foreground">Controls</h2>
    <VisualFixtures />
    <ButtonExample />
    <InputExample />
    <SelectExample />
    <MenuExample />
    <ChipExample />
    <SheetRowsExample />
    <TooltipExample />
  </section>
);
