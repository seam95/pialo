import React from 'react';
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '@/components/icon/Icon';
import { SettingsCheckboxRow } from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import {
  WORK_STATUS_ITEM_IDS,
  WORK_STATUS_ITEM_LABEL_KEYS,
  areAllWorkStatusItemsHidden,
  isWorkStatusItemVisible,
  sanitizeWorkStatusItemOrder,
  type WorkStatusItemId,
} from './sections';
import { useWorkStatusHiddenSections } from './useWorkStatusSectionLayout';

const useItemLabel = () => {
  const { t } = useI18n();
  return React.useCallback((itemId: WorkStatusItemId): string => t(WORK_STATUS_ITEM_LABEL_KEYS[itemId]), [t]);
};

const SortableItemRow: React.FC<{
  itemId: WorkStatusItemId;
  label: string;
  checked: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onChange: (checked: boolean) => void;
  onMove: (delta: -1 | 1) => void;
}> = ({ itemId, label, checked, canMoveUp, canMoveDown, onChange, onMove }) => {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: itemId });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-work-status-dialog-row={itemId}
      className={cn('relative flex items-center gap-1', isDragging && 'z-10 opacity-60')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' && canMoveUp && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
          onMove(-1);
        } else if (event.key === 'ArrowDown' && canMoveDown && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
          onMove(1);
        }
      }}
    >
      <Button
        ref={setActivatorNodeRef}
        variant="ghost"
        size="icon"
        {...attributes}
        {...listeners}
        aria-label={t('chat.workStatus.sections.reorder', { label })}
        className="size-7 shrink-0 touch-none select-none cursor-grab text-muted-foreground hover:bg-transparent active:cursor-grabbing"
      >
        <Icon name="draggable" className="size-4" />
      </Button>
      <SettingsCheckboxRow
        settingsItem={`chat.work-status.section.${itemId}`}
        checked={checked}
        onChange={onChange}
        label={label}
        ariaLabel={label}
        className="min-w-0 flex-1"
      />
      <div className="flex shrink-0 items-center">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!canMoveUp}
          aria-label={t('chat.workStatus.moveUp')}
          className="size-6 text-muted-foreground"
          onClick={() => onMove(-1)}
        >
          <Icon name="arrow-up" className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!canMoveDown}
          aria-label={t('chat.workStatus.moveDown')}
          className="size-6 text-muted-foreground"
          onClick={() => onMove(1)}
        >
          <Icon name="arrow-down" className="size-3.5" />
        </Button>
      </div>
    </div>
  );
};

export const WorkStatusSectionsDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
}> = ({ open, onOpenChange }) => {
  const { t } = useI18n();
  const { hidden, setSectionVisible, setHiddenSections } = useWorkStatusHiddenSections();
  const storedOrder = useUIStore((state) => state.workStatusSectionOrder);
  const explicitOrder = useUIStore((state) => state.workStatusSectionOrderExplicit);
  const setSectionOrder = useUIStore((state) => state.setWorkStatusSectionOrder);
  const itemLabel = useItemLabel();
  const itemOrder = React.useMemo(
    () => sanitizeWorkStatusItemOrder(storedOrder, explicitOrder),
    [storedOrder, explicitOrder],
  );
  const dragging = React.useRef(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const moveItem = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= itemOrder.length || from === to) return;
    setSectionOrder(arrayMove(itemOrder, from, to));
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    dragging.current = false;
    if (!over || active.id === over.id) return;
    const from = itemOrder.findIndex((id) => id === active.id);
    const to = itemOrder.findIndex((id) => id === over.id);
    moveItem(from, to);
  };

  const accessibility = React.useMemo(() => {
    const position = (activeId: string | number, overId: string | number = activeId) => {
      const item = itemOrder.find((id) => id === activeId);
      if (!item) return undefined;
      return t('chat.workStatus.sections.position', {
        label: itemLabel(item),
        position: itemOrder.findIndex((id) => id === overId) + 1,
        count: itemOrder.length,
      });
    };
    const announcements: Announcements = {
      onDragStart: ({ active }) => position(active.id),
      onDragOver: ({ active, over }) => (over ? position(active.id, over.id) : undefined),
      onDragEnd: ({ active, over }) => (over ? position(active.id, over.id) : t('chat.workStatus.sections.dragCancelled')),
      onDragCancel: () => t('chat.workStatus.sections.dragCancelled'),
    };
    return {
      screenReaderInstructions: { draggable: t('chat.workStatus.sections.dragInstructions') },
      announcements,
    };
  }, [itemLabel, itemOrder, t]);

  const noneVisible = areAllWorkStatusItemsHidden(hidden);
  const handleResetDefault = () => {
    setSectionOrder([...WORK_STATUS_ITEM_IDS]);
    setHiddenSections([]);
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen, details) => {
      if (!nextOpen && details.reason === 'escape-key' && dragging.current) {
        details.cancel();
        return;
      }
      dragging.current = false;
      onOpenChange(nextOpen);
    }}>
      <DialogContent className="max-w-md" data-work-status-popup>
        <DialogHeader>
          <DialogTitle>{t('chat.workStatus.sections.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('chat.workStatus.sections.dialogDescription')}</DialogDescription>
        </DialogHeader>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => { dragging.current = true; }}
          onDragCancel={() => { dragging.current = false; }}
          onDragEnd={handleDragEnd}
          accessibility={accessibility}
        >
          <SortableContext items={itemOrder} strategy={verticalListSortingStrategy}>
            <div className="flex flex-col">
              {itemOrder.map((itemId, index) => (
                <SortableItemRow
                  key={itemId}
                  itemId={itemId}
                  label={itemLabel(itemId)}
                  checked={isWorkStatusItemVisible(hidden, itemId)}
                  canMoveUp={index > 0}
                  canMoveDown={index < itemOrder.length - 1}
                  onChange={(checked) => setSectionVisible(itemId, checked)}
                  onMove={(delta) => moveItem(index, index + delta)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        <div className="flex items-center justify-between border-t pt-3">
          {noneVisible ? (
            <span className="text-xs text-destructive">{t('chat.workStatus.sections.noneWarning')}</span>
          ) : <span />}
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={handleResetDefault}
            className="normal-case text-muted-foreground hover:text-foreground"
          >
            {t('chat.workStatus.resetOrder')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
