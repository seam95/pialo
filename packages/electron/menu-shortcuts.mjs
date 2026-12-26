

const MODIFIER_TO_ACCELERATOR = {
  mod: 'CommandOrControl',
  ctrl: 'Control',
  control: 'Control',
  shift: 'Shift',
  alt: 'Alt',
  option: 'Alt',
  meta: 'Super',
  cmd: 'Super',
  command: 'Super',
  super: 'Super',
  win: 'Super',
};

const KEY_TO_ACCELERATOR = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  space: 'Space',
  tab: 'Tab',
  escape: 'Esc',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  comma: ',',
  period: '.',
  plus: 'Plus',
  minus: '-',
  enter: 'Enter',
  '/': '/',
  ';': ';',
  "'": "'",
  '[': '[',
  ']': ']',
  '\\': '\\',
  '`': '`',
  '=': '=',
};

const GRABBING_MODIFIERS = new Set(['CommandOrControl', 'Control', 'Alt', 'Super']);
for (let index = 1; index <= 24; index += 1) {
  KEY_TO_ACCELERATOR[`f${index}`] = `F${index}`;
}

export function convertShortcutComboToAccelerator(combo) {
  if (typeof combo !== 'string') return null;
  const trimmed = combo.trim();
  if (trimmed === '' || trimmed === '__unassigned__') return null;
  if (/\s/.test(trimmed)) return null;
  const parts = trimmed.toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const modifiers = [];
  let key = null;
  for (const part of parts) {
    const modifier = MODIFIER_TO_ACCELERATOR[part];
    if (modifier) {
      if (!modifiers.includes(modifier)) modifiers.push(modifier);
      continue;
    }
    if (key !== null) return null;
    key = part;
  }
  if (key === null) return null;
  let acceleratorKey = null;
  if (/^[a-z0-9]$/.test(key)) acceleratorKey = key.toUpperCase();
  else if (Object.hasOwn(KEY_TO_ACCELERATOR, key)) acceleratorKey = KEY_TO_ACCELERATOR[key];
  if (!acceleratorKey) return null;
  const isFunctionKey = /^F\d+$/.test(acceleratorKey);
  if (!isFunctionKey && !modifiers.some((modifier) => GRABBING_MODIFIERS.has(modifier))) return null;
  return [...modifiers, acceleratorKey].join('+');
}


const MENU_SHORTCUT_IDS = new Set([
  'new_window',
  'open_git_panel',
  'toggle_sidebar',
  'toggle_tools_panel',
  'previous_project',
  'next_project',
  'show_diagnostics',
  'toggle_developer_tools',
  'toggle_memory_debug',
  'zoom_in',
  'zoom_out',
  'zoom_reset',
]);

export function normalizeMenuShortcuts(value) {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([id]) => MENU_SHORTCUT_IDS.has(id)));
}

export function menuAccelerator(shortcuts, id, fallback) {
  if (!Object.hasOwn(shortcuts, id)) return fallback;
  return convertShortcutComboToAccelerator(shortcuts[id]) ?? undefined;
}
