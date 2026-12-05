import React from 'react';

import { Icon } from '@/components/icon/Icon';

export const MODEL_PICKER_NONE_SLOT = 'not-selected';

export const ModelPickerNoneOption: React.FC<{
  optionId: string;
  rowRef: (element: HTMLDivElement | null) => void;
  label: string;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}> = ({ optionId, rowRef, label, selected, disabled, onSelect }) => {
  const pick = () => {
    if (!disabled) onSelect();
  };
  return (
    <div
      ref={rowRef}
      id={optionId}
      role="option"
      aria-selected={selected}
      aria-label={label}
      tabIndex={-1}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 typography-meta text-muted-foreground hover:bg-interactive-hover/50"
      onClick={pick}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        pick();
      }}
    >
      <Icon name="close" className="h-3.5 w-3.5" />
      <span>{label}</span>
      {selected ? <Icon name="check" className="h-4 w-4 text-inherit ms-auto" /> : null}
    </div>
  );
};
