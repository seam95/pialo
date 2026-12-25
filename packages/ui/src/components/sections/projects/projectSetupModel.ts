
import type { IconName } from '@/components/icon/icons';
import type {
  PialoProjectAction,
  ProjectSetup,
  ProjectSetupSource,
} from '@/lib/pialoConfig';
import { PROJECT_ACTION_ICON_MAP } from '@/lib/projectActions';

const ACTION_ICONS_BY_KEY: Readonly<Record<string, IconName>> = PROJECT_ACTION_ICON_MAP;

export const projectActionIconName = (icon: string | null | undefined): IconName => ACTION_ICONS_BY_KEY[icon || 'play'] ?? 'play';

export type ProjectActionPlatform = NonNullable<PialoProjectAction['platforms']>[number];

export const PROJECT_ACTION_PLATFORMS: Array<{ value: ProjectActionPlatform; label: string }> = [
  { value: 'macos', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
  { value: 'windows', label: 'Windows' },
];

export type ProjectActionEntry = {
  action: PialoProjectAction;
  source: ProjectSetupSource;
  hidden: boolean;
};

export const listProjectActions = (setup: ProjectSetup): ProjectActionEntry[] => {
  const personalIds = new Set(setup.personal.projectActions.map((action) => action.id));
  const hidden = new Set(setup.personal.hiddenSharedActionIds);
  return [
    ...setup.shared.projectActions
      .filter((action) => !personalIds.has(action.id))
      .map((action) => ({ action, source: 'shared' as const, hidden: hidden.has(action.id) })),
    ...setup.personal.projectActions.map((action) => ({ action, source: 'personal' as const, hidden: false })),
  ];
};

export const canWriteShared = (setup: ProjectSetup): boolean => setup.shared.status !== 'invalid';

export type ProjectSetupWriters = {
  personalActions: (actions: PialoProjectAction[]) => Promise<boolean>;
  sharedActions: (actions: PialoProjectAction[]) => Promise<boolean>;
  hiddenSharedActionIds: (ids: string[]) => Promise<boolean>;
  personalCommands: (commands: string[]) => Promise<boolean>;
  sharedCommands: (commands: string[]) => Promise<boolean>;
};

const withoutSource = (action: PialoProjectAction): PialoProjectAction => {
  const copy = { ...action };
  delete copy.source;
  return copy;
};

const upsert = (actions: PialoProjectAction[], action: PialoProjectAction): PialoProjectAction[] => {
  const clean = withoutSource(action);
  return actions.some((entry) => entry.id === clean.id)
    ? actions.map((entry) => (entry.id === clean.id ? clean : entry))
    : [...actions, clean];
};

const removeAction = (actions: PialoProjectAction[], id: string): PialoProjectAction[] => (
  actions.filter((entry) => entry.id !== id)
);

export const saveProjectAction = async (
  setup: ProjectSetup,
  write: ProjectSetupWriters,
  action: PialoProjectAction,
  from: ProjectSetupSource | null,
  to: ProjectSetupSource,
): Promise<boolean> => {
  const written = to === 'shared'
    ? await write.sharedActions(upsert(setup.shared.projectActions, action))
    : await write.personalActions(upsert(setup.personal.projectActions, action));
  if (!written || from === null || from === to) return written;
  return from === 'shared'
    ? write.sharedActions(removeAction(setup.shared.projectActions, action.id))
    : write.personalActions(removeAction(setup.personal.projectActions, action.id));
};

export const deleteProjectAction = async (
  setup: ProjectSetup,
  write: ProjectSetupWriters,
  entry: ProjectActionEntry,
): Promise<boolean> => {
  if (entry.source === 'personal') {
    return write.personalActions(removeAction(setup.personal.projectActions, entry.action.id));
  }
  if (!(await write.sharedActions(removeAction(setup.shared.projectActions, entry.action.id)))) return false;
  if (entry.hidden) {
    await write.hiddenSharedActionIds(setup.personal.hiddenSharedActionIds.filter((id) => id !== entry.action.id));
  }
  return true;
};

export const setSharedActionHidden = (
  setup: ProjectSetup,
  write: ProjectSetupWriters,
  id: string,
  hidden: boolean,
): Promise<boolean> => {
  const rest = setup.personal.hiddenSharedActionIds.filter((entry) => entry !== id);
  return write.hiddenSharedActionIds(hidden ? [...rest, id] : rest);
};

type SetupCommandEntry = {
  command: string;
  source: ProjectSetupSource;
  index: number;
  skipped: boolean;
};

const commandsOf = (setup: ProjectSetup, source: ProjectSetupSource): string[] => (
  (source === 'shared' ? setup.shared : setup.personal).setupWorktree
);

const writeCommands = (write: ProjectSetupWriters, source: ProjectSetupSource, commands: string[]): Promise<boolean> => (
  source === 'shared' ? write.sharedCommands(commands) : write.personalCommands(commands)
);

export const listSetupCommands = (setup: ProjectSetup): SetupCommandEntry[] => {
  const skipped = setup.personal.setupWorktreeMode === 'replace';
  return [
    ...commandsOf(setup, 'shared').map((command, index) => ({ command, source: 'shared' as const, index, skipped })),
    ...commandsOf(setup, 'personal').map((command, index) => ({ command, source: 'personal' as const, index, skipped: false })),
  ];
};

export const editSetupCommand = (
  setup: ProjectSetup,
  write: ProjectSetupWriters,
  entry: SetupCommandEntry,
  text: string,
): Promise<boolean> => {
  const next = text.trim();
  const commands = commandsOf(setup, entry.source);
  return writeCommands(
    write,
    entry.source,
    next ? commands.map((command, index) => (index === entry.index ? next : command)) : commands.filter((_command, index) => index !== entry.index),
  );
};

export const addSetupCommand = (setup: ProjectSetup, write: ProjectSetupWriters, text: string): Promise<boolean> => (
  writeCommands(write, 'personal', [...commandsOf(setup, 'personal'), text.trim()])
);

export const removeSetupCommand = (setup: ProjectSetup, write: ProjectSetupWriters, entry: SetupCommandEntry): Promise<boolean> => (
  editSetupCommand(setup, write, entry, '')
);

export const moveSetupCommand = async (
  setup: ProjectSetup,
  write: ProjectSetupWriters,
  entry: SetupCommandEntry,
): Promise<boolean> => {
  const to: ProjectSetupSource = entry.source === 'shared' ? 'personal' : 'shared';
  if (!(await writeCommands(write, to, [...commandsOf(setup, to), entry.command]))) return false;
  return removeSetupCommand(setup, write, entry);
};
