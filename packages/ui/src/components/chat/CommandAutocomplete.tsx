import React from 'react';
import { cn } from '@/lib/utils';
import { useChatSessionSelection } from './chatColumnSession';
import { isCommandOfferedInComposer, selectAvailableSkillsForDirectory, selectCatalogLoadedForDirectory, selectCommandsForDirectory, usePiCatalogRevision } from '@/stores/piCatalog';
import { useComposerConfigDirectory } from '@/hooks/useComposerConfigDirectory';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { useMobileAutocompleteMaxHeight } from './useMobileAutocompleteMaxHeight';
import { mergeCommandAutocompleteItems, rankCommandAutocompleteItems } from './commandAutocompleteItems';
import { AutocompleteLoadingRow, AutocompleteRowDetail } from './composer/ui/AutocompleteRowParts';
import { useAutocompleteSelectionScroll } from './composer/ui/useAutocompleteSelectionScroll';
import { useHeightMorph } from '@/lib/motion/useSizeMorph';
import { loadPiCatalog } from '@/hooks/usePiCatalog';
import { createPiRetry } from '@/lib/timing/pi-timers';



type CommandSource = 'pialo' | 'builtin' | 'extension' | 'prompt' | 'skill';

export interface CommandInfo {
  id: string;
  name: string;
  source: CommandSource;
  description?: string;
  searchAliases?: string[];
  model?: string;
  isBuiltIn?: boolean;
}

export interface CommandAutocompleteHandle {
  handleKeyDown: (key: string) => void;
}

interface CommandAutocompleteProps {
  searchQuery: string;
  inlineSkills?: boolean;
  onCommandSelect: (command: CommandInfo) => void;
  onClose: () => void;
  style?: React.CSSProperties;
}

export const CommandAutocomplete = React.forwardRef<CommandAutocompleteHandle, CommandAutocompleteProps>(({
  searchQuery,
  inlineSkills = false,
  onCommandSelect,
  onClose,
  style,
}, ref) => {
  const { t } = useI18n();
  const currentSessionId = useChatSessionSelection().sessionId;
  const hasSession = Boolean(currentSessionId);
  const isMobile = useUIStore((state) => state.isMobile);
  const canUseReviewHandoffFlow = hasSession && !isMobile;

  const effectiveDirectory = useEffectiveDirectory();
  const commandsTarget = useComposerConfigDirectory(effectiveDirectory);
  const catalogRevision = usePiCatalogRevision();
  const targetDirectory = commandsTarget?.status === 'resolved' ? commandsTarget.directory : null;
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const commandsWithMetadata = React.useMemo(() => selectCommandsForDirectory(targetDirectory), [catalogRevision, targetDirectory]);
  const [catalogLoadFailed, setCatalogLoadFailed] = React.useState(false);
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const selectedIndexRef = React.useRef(0);
  const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const { listRef, onKeyboardNavigate } = useAutocompleteSelectionScroll(selectedIndex, itemRefs);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  useHeightMorph(containerRef);
  const mobileMaxHeight = useMobileAutocompleteMaxHeight(containerRef, style?.maxHeight === undefined);
  const ignoreClickRef = React.useRef(false);
  const pointerStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const pointerMovedRef = React.useRef(false);

  React.useEffect(() => {
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target || !containerRef.current) {
        return;
      }
      if (containerRef.current.contains(target)) {
        return;
      }
      onClose();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [onClose]);

  React.useEffect(() => {
    if (!targetDirectory) {
      setCatalogLoadFailed(false);
      return;
    }
    setCatalogLoadFailed(false);
    const retry = createPiRetry({
      run: () => loadPiCatalog(targetDirectory, currentSessionId ?? undefined),
      onSettled: () => setCatalogLoadFailed(false),
      onFailed: () => setCatalogLoadFailed(true),
      delayMs: 1000,
      maxRetries: 2,
    });
    return retry.cancel;
  }, [currentSessionId, targetDirectory]);

  const inlineSkillNames = React.useMemo(
    () => {
      void catalogRevision;
      return new Set(selectAvailableSkillsForDirectory(targetDirectory ?? undefined).map((skill) => skill.name));
    },
    [catalogRevision, targetDirectory],
  );
  const commandsLoading = Boolean(targetDirectory)
    && !catalogLoadFailed
    && !selectCatalogLoadedForDirectory(targetDirectory);

  const allCommands = React.useMemo<CommandInfo[]>(() => {
    const inlineCandidates = commandsWithMetadata.filter((cmd) => !inlineSkills || (
      cmd.source === 'skill'
      && cmd.name.startsWith('skill:')
      && inlineSkillNames.has(cmd.name.slice('skill:'.length))
    ));
    const customCommands: CommandInfo[] = inlineCandidates.filter(isCommandOfferedInComposer).map((cmd, index) => ({
      id: `pi:${cmd.name}:${cmd.model ?? ''}:${index}`,
      name: cmd.name,
      source: cmd.source ?? 'extension',
      description: cmd.description,
      model: cmd.model ?? undefined,
      isBuiltIn: cmd.isBuiltIn === true || cmd.name === 'init' || cmd.name === 'review',
    }));

    const builtInCommands: CommandInfo[] = inlineSkills ? [] : [
      ...(hasSession
        ? [
            { id: 'pialo:undo', name: 'undo', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.undoDescription'), isBuiltIn: true },
            { id: 'pialo:redo', name: 'redo', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.redoDescription'), isBuiltIn: true },
            { id: 'pialo:timeline', name: 'timeline', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.timelineDescription'), isBuiltIn: true },
            { id: 'pialo:compact', name: 'compact', source: 'builtin' as const, description: t('chat.commandAutocomplete.command.compactDescription'), isBuiltIn: true },
          ]
        : []
      ),
      ...(hasSession
        ? [{ id: 'pialo:btw', name: 'btw', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.btwDescription') }]
        : []
      ),
      ...(hasSession
        ? [{ id: 'pialo:fork', name: 'fork', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.forkDescription') }]
        : []
      ),
      ...(hasSession
        ? [{ id: 'pialo:clone', name: 'clone', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.cloneDescription') }]
        : []
      ),
      { id: 'pialo:plan', name: 'plan', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.planDescription') },
      ...(canUseReviewHandoffFlow
        ? [{ id: 'pialo:handoff-review', name: 'handoff-review', source: 'pialo' as const, description: t('chat.commandAutocomplete.command.handoffReviewDescription') }]
        : []
      ),
    ];
    return mergeCommandAutocompleteItems(builtInCommands, customCommands);
  }, [hasSession, canUseReviewHandoffFlow, commandsWithMetadata, inlineSkills, inlineSkillNames, t]);
  const commands = React.useMemo(
    () => rankCommandAutocompleteItems(allCommands, searchQuery),
    [allCommands, searchQuery],
  );

  React.useEffect(() => {
    setSelectedIndex(0);
  }, [commands]);

  React.useEffect(() => {
    selectedIndexRef.current = selectedIndex;
  }, [selectedIndex]);

  React.useImperativeHandle(ref, () => ({
    handleKeyDown: (key: string) => {
      const total = commands.length;
      if (key === 'Escape') {
        onClose();
        return;
      }

      if (total === 0) {
        return;
      }

      if (key === 'ArrowDown') {
        onKeyboardNavigate();
        setSelectedIndex((prev) => (prev + 1) % total);
        return;
      }

      if (key === 'ArrowUp') {
        onKeyboardNavigate();
        setSelectedIndex((prev) => (prev - 1 + total) % total);
        return;
      }

      if (key === 'Enter' || key === 'Tab') {
        const safeIndex = ((selectedIndexRef.current % total) + total) % total;
        const command = commands[safeIndex];
        if (command) {
          onCommandSelect(command);
        }
      }
    }
  }), [commands, onClose, onCommandSelect, onKeyboardNavigate]);


  return (
    <div
      ref={containerRef}
      className="absolute z-dropdown min-w-0 w-full max-w-[560px] max-h-64 tr-glass-popover tr-glass-floating rounded-lg bottom-full mb-2 inset-s-0 flex flex-col"
      style={mobileMaxHeight !== undefined ? { ...style, maxHeight: mobileMaxHeight } : style}
    >
      <ScrollableOverlay ref={listRef} preventOverscroll outerClassName="flex-1 min-h-0" className="p-1">
          <div>
            {commands.map((command, index) => {
              return (
                <button
                  type="button"
                  tabIndex={-1}
                  key={command.id}
                  ref={(el) => { itemRefs.current[index] = el; }}
                  className={cn(
                    "flex items-center gap-2 px-2 py-1.5 cursor-pointer rounded-md typography-ui-label",
                    index === selectedIndex && "bg-interactive-selection"
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerDown={(event) => {
                    if (event.pointerType !== 'touch') {
                      return;
                    }
                    pointerStartRef.current = { x: event.clientX, y: event.clientY };
                    pointerMovedRef.current = false;
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType !== 'touch' || !pointerStartRef.current) {
                      return;
                    }
                    const dx = event.clientX - pointerStartRef.current.x;
                    const dy = event.clientY - pointerStartRef.current.y;
                    if (Math.hypot(dx, dy) > 6) {
                      pointerMovedRef.current = true;
                    }
                  }}
                  onPointerUp={(event) => {
                    if (event.pointerType !== 'touch') {
                      return;
                    }
                    const didMove = pointerMovedRef.current;
                    pointerStartRef.current = null;
                    pointerMovedRef.current = false;
                    if (didMove) {
                      return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    ignoreClickRef.current = true;
                    onCommandSelect(command);
                  }}
                  onPointerCancel={() => {
                    pointerStartRef.current = null;
                    pointerMovedRef.current = false;
                  }}
                  onClick={() => {
                    if (ignoreClickRef.current) {
                      ignoreClickRef.current = false;
                      return;
                    }
                    onCommandSelect(command);
                  }}
                  onMouseMove={() => {
                    setSelectedIndex(index);
                  }}
                >
                  <span className="max-w-[60%] shrink-0 truncate font-medium">/{command.name}</span>
                  <AutocompleteRowDetail
                    scope={command.source === 'builtin' ? 'pi' : command.source}
                    description={command.description}
                  />
                </button>
              );
            })}
            {commands.length === 0 && (
              commandsLoading ? (
                <AutocompleteLoadingRow />
              ) : (
                <div className="px-2 py-1.5 typography-ui-label text-muted-foreground">
                  {t('chat.commandAutocomplete.empty')}
                </div>
              )
            )}
          </div>
      </ScrollableOverlay>
      {!isMobile && (
        <div className="px-3 py-1.5 border-t typography-meta text-muted-foreground">
          {t('chat.autocomplete.keyboardHint')}
        </div>
      )}
    </div>
  );
});

CommandAutocomplete.displayName = 'CommandAutocomplete';
