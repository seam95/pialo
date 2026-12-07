import { isString } from '../shared/object-guards.js';

export type ReadOnlyBashDecision = { allowed: true } | { allowed: false; reason: string };

const COMMAND_MAX_LENGTH = 10_000;

const permit: ReadOnlyBashDecision = { allowed: true };

const deny = (reason: string): ReadOnlyBashDecision => ({ allowed: false, reason });

interface LexToken {
  text: string;
  quoted: boolean;
}

type LexResult = { kind: 'ok'; segments: LexToken[][] } | { kind: 'deny'; reason: string };

const isDelimiter = (char: string | undefined): boolean => char === '|' || char === '&' || char === ';' || char === '\n';

const stderrRedirectBoundary = (command: string, index: number): boolean => {
  if (index - 2 < 0) return true;
  const before = command[index - 2];
  return before === ' ' || before === '\t' || isDelimiter(before);
};

const tailBoundary = (command: string, index: number): boolean => {
  if (index >= command.length) return true;
  const char = command[index];
  return char === ' ' || char === '\t' || isDelimiter(char);
};

function lexSegments(command: string): LexResult {
  const segments: LexToken[][] = [];
  let current: LexToken[] = [];
  let token: LexToken | null = null;
  const endToken = (): void => {
    if (token !== null) {
      current.push(token);
      token = null;
    }
  };
  const endSegment = (): void => {
    endToken();
    segments.push(current);
    current = [];
  };
  let index = 0;
  while (index < command.length) {
    const char = command[index];
    if (char === "'") {
      token ??= { text: '', quoted: true };
      index += 1;
      const start = index;
      while (index < command.length && command[index] !== "'") index += 1;
      if (index >= command.length) return { kind: 'deny', reason: 'an unclosed single quote' };
      token.text += command.slice(start, index);
      index += 1;
      continue;
    }
    if (char === '"') {
      token ??= { text: '', quoted: true };
      index += 1;
      let closed = false;
      while (index < command.length) {
        const inner = command[index];
        if (inner === '\\') {
          const next = command[index + 1];
          if (next === undefined || next === '\n') return { kind: 'deny', reason: 'a dangling escape inside double quotes' };
          if (next !== '"' && next !== '\\' && next !== '$' && next !== '`') {
            token.text += inner;
            index += 1;
            continue;
          }
          token.text += next;
          index += 2;
          continue;
        }
        if (inner === '"') {
          closed = true;
          index += 1;
          break;
        }
        if (inner === '$' || inner === '`') return { kind: 'deny', reason: `an unquoted ${inner === '`' ? 'command substitution' : 'variable expansion'} inside double quotes` };
        token.text += inner;
        index += 1;
      }
      if (!closed) return { kind: 'deny', reason: 'an unclosed double quote' };
      continue;
    }
    if (char === '\\') {
      const next = command[index + 1];
      if (next === undefined || next === '\n') return { kind: 'deny', reason: 'a dangling escape at the end of the command' };
      token ??= { text: '', quoted: true };
      token.text += next;
      index += 2;
      continue;
    }
    if (char === '$') return { kind: 'deny', reason: 'an unquoted variable expansion or command substitution' };
    if (char === '`') return { kind: 'deny', reason: 'a command substitution' };
    if (char === ' ' || char === '\t') {
      endToken();
      index += 1;
      continue;
    }
    if (char === '\n' || char === ';' || char === '|') {
      if (char === '|' && command[index + 1] === '|') {
        endSegment();
        index += 2;
        continue;
      }
      endSegment();
      index += 1;
      continue;
    }
    if (char === '&') {
      if (command[index + 1] === '&') {
        endSegment();
        index += 2;
        continue;
      }
      return { kind: 'deny', reason: 'a background job or redirection to all streams' };
    }
    if (char === '<') return { kind: 'deny', reason: 'an input redirection, heredoc or process substitution' };
    if (char === '>') {
      if (command[index - 1] === '2' && stderrRedirectBoundary(command, index)) {
        if (command.startsWith('>&1', index) && tailBoundary(command, index + 3)) {
          if (token !== null && token.text === '2' && token.quoted === false) token = null;
          index += 3;
          continue;
        }
        let cursor = index + 1;
        while (cursor < command.length && (command[cursor] === ' ' || command[cursor] === '\t')) cursor += 1;
        if (command.startsWith('/dev/null', cursor) && tailBoundary(command, cursor + 9)) {
          if (token !== null && token.text === '2' && token.quoted === false) token = null;
          index = cursor + 9;
          continue;
        }
      }
      return { kind: 'deny', reason: 'an output redirection' };
    }
    if (char === '(' || char === ')' || char === '{' || char === '}') {
      return { kind: 'deny', reason: 'a subshell or brace group' };
    }
    if (char === '#' && token === null) {
      return { kind: 'deny', reason: 'an unquoted comment' };
    }
    token ??= { text: '', quoted: false };
    token.text += char;
    index += 1;
  }
  endToken();
  const last = segments.at(-1);
  if (current.length > 0 || (last !== undefined && last.length > 0)) {
    segments.push(current);
  }
  if (segments.length === 0) return { kind: 'deny', reason: 'an empty command segment' };
  for (const segment of segments) {
    if (segment.length === 0) return { kind: 'deny', reason: 'an empty command segment' };
  }
  return { kind: 'ok', segments };
}

const ASSIGNMENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*=/;

const PLAIN_COMMANDS = new Set([
  'cd', 'pwd', 'ls', 'stat', 'wc', 'head', 'cat', 'nl', 'cut', 'tr', 'comm', 'grep', 'egrep', 'fgrep',
  'which', 'realpath', 'readlink', 'basename', 'dirname', 'du', 'df', 'uname', 'echo', 'test', '[',
  'true', 'false', 'jq',
]);

const GIT_GLOBAL_FLAGS = new Set(['--no-pager', '-P', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--no-optional-locks']);
const GIT_DIFF_FAMILY = new Set(['diff', 'log', 'shortlog', 'show', 'blame', 'whatchanged']);
const GIT_QUERY_FAMILY = new Set([
  'status', 'rev-parse', 'rev-list', 'merge-base', 'describe', 'name-rev', 'ls-files', 'ls-tree',
  'cat-file', 'check-ignore', 'for-each-ref', 'count-objects', 'grep',
]);
const BRANCH_SHORT_CHARS = new Set(['a', 'r', 'v', 'l']);
const TAG_SHORT_CHARS = new Set(['l', 'n', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
const BRANCH_LONG_FLAGS = new Set([
  '--all', '--remotes', '--verbose', '--list', '--show-current', '--contains', '--no-contains',
  '--merged', '--no-merged', '--points-at', '--sort', '--format', '--color', '--no-color', '--abbrev',
]);
const TAG_LONG_FLAGS = new Set([
  '--list', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort',
  '--format', '--color', '--no-color',
]);

const tokenText = (token: LexToken): string => token.text;

const isLongOption = (token: LexToken): boolean => token.text.startsWith('--') && token.text.length > 2;
const isShortGroup = (token: LexToken): boolean => token.text.startsWith('-') && token.text.length > 1 && token.text[1] !== '-';

const deniedOutputOption = (text: string): boolean => text === '--output' || text.startsWith('--output=') || text === '--ext-diff' || text === '--textconv';

function checkGitOptionTail(tokens: LexToken[], index: number, pagerGuard: boolean): ReadOnlyBashDecision {
  let pastDoubleDash = false;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) return deny('git has a truncated argument list');
    const text = tokenText(token);
    if (text === '--') {
      pastDoubleDash = true;
      continue;
    }
    if (pastDoubleDash || !text.startsWith('-') || text === '-') continue;
    if (deniedOutputOption(text)) return deny(`git option ${text} writes files or runs an external diff`);
    if (pagerGuard && (text === '--open-files-in-pager' || text.startsWith('--open-files-in-pager='))) {
      return deny('git grep --open-files-in-pager executes a pager');
    }
    if (isShortGroup(token) && pagerGuard && text.slice(1).includes('O')) {
      return deny('git grep -O executes a pager');
    }
  }
  return permit;
}

function checkStrictListing(tokens: LexToken[], index: number, longFlags: Set<string>, shortChars: Set<string>, label: string): ReadOnlyBashDecision {
  let listing = false;
  let positionals = 0;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) return deny(`git ${label} has a truncated argument list`);
    const text = tokenText(token);
    if (token.quoted || (!text.startsWith('-') && text !== '--')) {
      positionals += 1;
      continue;
    }
    if (text === '--') continue;
    if (isLongOption(token)) {
      const name = text.startsWith('=') === false ? text.split('=', 1)[0] ?? text : text;
      if (!longFlags.has(name) && !longFlags.has(text)) return deny(`git ${label} ${text} is not allowed`);
      if (text === '--list' || name === '--list') listing = true;
      continue;
    }
    if (isShortGroup(token)) {
      for (const char of text.slice(1)) {
        if (!shortChars.has(char)) return deny(`git ${label} option -${char} is not allowed`);
        if (char === 'l') listing = true;
      }
      continue;
    }
    return deny(`git ${label} ${text} is not allowed`);
  }
  if (positionals > 0 && !listing) {
    return deny(`git ${label} would create or change a ref; pass --list to filter`);
  }
  return permit;
}

function checkGit(tokens: LexToken[]): ReadOnlyBashDecision {
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny('git has a truncated argument list');
    const text = tokenText(token);
    if (token.quoted || !text.startsWith('-') || text === '-') break;
    if (text === '--') break;
    if (text === '-C') {
      const value = tokens[index + 1];
      if (value === undefined) return deny('git -C needs a directory argument');
      index += 2;
      continue;
    }
    if (GIT_GLOBAL_FLAGS.has(text)) {
      index += 1;
      continue;
    }
    return deny(`git global argument ${text} is not allowed`);
  }
  const sub = tokens[index];
  if (sub === undefined) return deny('git needs a read-only subcommand');
  const subName = tokenText(sub);
  if (subName === 'worktree') {
    const action = tokens[index + 1];
    if (action === undefined || tokenText(action) !== 'list') return deny('only git worktree list is allowed');
    return permit;
  }
  if (subName === 'stash') {
    const action = tokens[index + 1];
    if (action === undefined) return deny('a bare git stash changes state');
    const actionName = tokenText(action);
    if (actionName === 'list') return permit;
    if (actionName === 'show') return checkGitOptionTail(tokens, index + 2, false);
    return deny(`git stash ${actionName} changes state`);
  }
  if (subName === 'branch') return checkStrictListing(tokens, index + 1, BRANCH_LONG_FLAGS, BRANCH_SHORT_CHARS, 'branch');
  if (subName === 'tag') return checkStrictListing(tokens, index + 1, TAG_LONG_FLAGS, TAG_SHORT_CHARS, 'tag');
  if (GIT_DIFF_FAMILY.has(subName)) return checkGitOptionTail(tokens, index + 1, false);
  if (GIT_QUERY_FAMILY.has(subName)) return checkGitOptionTail(tokens, index + 1, true);
  return deny(`git ${subName} is not on the read-only allow list`);
}

interface BoundedRule {
  name: string;
  denyShort?: Set<string>;
  denyLong?: (text: string) => boolean;
  valueChars?: Set<string>;
  positionalLimit?: number;
  positionalCheck?: (token: LexToken) => boolean;
}

const longOptionIs = (...names: string[]) => (text: string): boolean => {
  const name = text.split('=', 1)[0] ?? text;
  return names.includes(name) || names.includes(text);
};

const FIND_DENIED_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls']);

const BOUNDED_RULES = new Map<string, BoundedRule>([
  ['printf', { name: 'printf', denyShort: new Set(['v']) }],
  ['diff', { name: 'diff', denyShort: new Set(['o']), denyLong: longOptionIs('--output') }],
  ['tree', { name: 'tree', denyShort: new Set(['o']), denyLong: longOptionIs('--output') }],
  ['file', { name: 'file', denyShort: new Set(['C']), denyLong: longOptionIs('--compile') }],
  ['date', {
    name: 'date',
    denyShort: new Set(['s']),
    denyLong: longOptionIs('--set'),
    valueChars: new Set(['d', 'f', 'r']),
    positionalCheck: (token) => token.text.startsWith('+'),
  }],
  ['tail', { name: 'tail', denyShort: new Set(['f', 'F']), denyLong: longOptionIs('--follow') }],
  ['rg', { name: 'rg', denyLong: longOptionIs('--pre', '--pre-glob') }],
  ['sort', { name: 'sort', denyShort: new Set(['o']), denyLong: longOptionIs('--output', '--compress-program') }],
  ['uniq', {
    name: 'uniq',
    denyShort: new Set([]),
    valueChars: new Set(['f', 's', 'w', 'W']),
    positionalLimit: 1,
    denyLong: (text) => {
      const name = text.split('=', 1)[0] ?? text;
      const known = ['--all-repeated', '--group', '--ignore-case', '--unique', '--zero-terminated', '--count', '--repeated', '--skip-fields', '--skip-chars', '--check-chars'];
      return !known.includes(name);
    },
  }],
  ['find', { name: 'find', denyShort: new Set([]), denyLong: (text) => FIND_DENIED_ACTIONS.has(text) }],
]);

const UNIQ_KNOWN_SHORT = new Set(['c', 'd', 'D', 'i', 'u', 'z']);

function checkBounded(tokens: LexToken[]): ReadOnlyBashDecision {
  const head = tokens[0];
  if (head === undefined) return permit;
  const rule = BOUNDED_RULES.get(tokenText(head));
  if (rule === undefined) return permit;
  let noMoreOptions = false;
  let positionals = 0;
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny(`${rule.name} has a truncated argument list`);
    const text = tokenText(token);
    if (rule.name === 'find' && FIND_DENIED_ACTIONS.has(text)) {
      return deny(`find action ${text} writes files or executes commands`);
    }
    if (!noMoreOptions && text === '--') {
      noMoreOptions = true;
      index += 1;
      continue;
    }
    if (!noMoreOptions && isLongOption(token)) {
      if (rule.denyLong?.(text)) return deny(`${rule.name} option ${text} is not allowed`);
      index += 1;
      continue;
    }
    if (!noMoreOptions && isShortGroup(token)) {
      const chars = text.slice(1);
      for (let cursor = 0; cursor < chars.length; cursor += 1) {
        const char = chars[cursor];
        if (char === undefined) break;
        if (rule.name === 'uniq' && !UNIQ_KNOWN_SHORT.has(char) && !rule.valueChars?.has(char)) {
          return deny(`uniq option -${char} is not allowed`);
        }
        if (rule.denyShort?.has(char)) return deny(`${rule.name} option -${char} is not allowed`);
        if (rule.valueChars?.has(char)) {
          const rest = chars.slice(cursor + 1);
          if (rest.length > 0) {
            cursor = chars.length;
          } else if (tokens[index + 1] === undefined) {
            return deny(`${rule.name} option -${char} needs a value`);
          } else {
            index += 1;
          }
          break;
        }
      }
      index += 1;
      continue;
    }
    if (rule.name === 'find') {
      positionals += 1;
      index += 1;
      continue;
    }
    positionals += 1;
    if (rule.positionalLimit !== undefined && positionals > rule.positionalLimit) {
      return deny(`${rule.name} accepts at most ${rule.positionalLimit} file argument(s)`);
    }
    if (rule.positionalCheck !== undefined && !rule.positionalCheck(token)) {
      return deny(`${rule.name} only accepts output-format arguments starting with +`);
    }
    index += 1;
  }
  return permit;
}

function checkSedScript(script: string): ReadOnlyBashDecision {
  let index = 0;
  const digitAt = (position: number): boolean => {
    const code = script.charCodeAt(position);
    return code >= 0x30 && code <= 0x39;
  };
  const skipDigits = (): void => {
    while (index < script.length && digitAt(index)) index += 1;
  };
  while (true) {
    while (index < script.length && (script[index] === ' ' || script[index] === '\t' || script[index] === ';' || script[index] === '\n')) index += 1;
    if (index >= script.length) return permit;
    const head = script[index];
    if (head === '$') {
      index += 1;
    } else if (digitAt(index)) {
      skipDigits();
      while (index < script.length && (script[index] === ',' || script[index] === '~' || script[index] === '+')) {
        index += 1;
        if (index < script.length && script[index] === '$') index += 1;
        else skipDigits();
      }
    } else if (head === '/') {
      index += 1;
      while (index < script.length && script[index] !== '/') {
        if (script[index] === '\\') index += 1;
        index += 1;
      }
      if (index >= script.length) return deny('an unterminated sed address');
      index += 1;
    }
    while (index < script.length && script[index] === '!') index += 1;
    const command = script[index];
    if (command === 'p' || command === 'd' || command === '=') {
      index += 1;
      continue;
    }
    if (command === 'q') {
      index += 1;
      skipDigits();
      continue;
    }
    if (command === 's') {
      index += 1;
      const delim = script[index];
      if (delim === undefined || /[A-Za-z0-9\\]/.test(delim)) return deny('a bad sed substitute delimiter');
      index += 1;
      let parts = 1;
      while (parts < 3) {
        let closed = false;
        while (index < script.length) {
          if (script[index] === '\\') {
            index += 2;
            continue;
          }
          if (script[index] === delim) {
            closed = true;
            break;
          }
          index += 1;
        }
        if (!closed) break;
        index += 1;
        parts += 1;
      }
      while (index < script.length) {
        const flag = script[index];
        if (flag === undefined || !/[gpI0-9]/.test(flag)) break;
        index += 1;
      }
      if (index < script.length && script[index] !== ' ' && script[index] !== '\t' && script[index] !== ';' && script[index] !== '\n') {
        return deny(`the sed flag ${script[index]} is not allowed`);
      }
      continue;
    }
    return deny(`the sed command ${command} is not allowed`);
  }
}

function checkSed(tokens: LexToken[]): ReadOnlyBashDecision {
  let quiet = false;
  const scripts: LexToken[] = [];
  let noMoreOptions = false;
  const positionals: LexToken[] = [];
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny('sed has a truncated argument list');
    const text = tokenText(token);
    if (!noMoreOptions && !token.quoted && text === '--') {
      noMoreOptions = true;
      index += 1;
      continue;
    }
    if (!noMoreOptions && isLongOption(token)) {
      if (text === '--quiet' || text === '--silent') {
        quiet = true;
        index += 1;
        continue;
      }
      if (text.startsWith('--expression=')) {
        scripts.push({ text: text.slice('--expression='.length), quoted: true });
        index += 1;
        continue;
      }
      if (text === '--expression') {
        const value = tokens[index + 1];
        if (value === undefined) return deny('sed --expression needs a script');
        scripts.push(value);
        index += 2;
        continue;
      }
      return deny(`sed option ${text} writes files or is not allowed`);
    }
    if (!noMoreOptions && isShortGroup(token)) {
      const chars = text.slice(1);
      for (let cursor = 0; cursor < chars.length; cursor += 1) {
        const char = chars[cursor];
        if (char === 'n') {
          quiet = true;
          continue;
        }
        if (char === 'E' || char === 'r') {
          continue;
        }
        if (char === 'e') {
          const rest = chars.slice(cursor + 1);
          if (rest.length > 0) {
            scripts.push({ text: rest, quoted: true });
            cursor = chars.length;
            continue;
          }
          const value = tokens[index + 1];
          if (value === undefined) return deny('sed -e needs a script');
          scripts.push(value);
          index += 1;
          continue;
        }
        return deny(`sed option -${char} writes files or is not allowed`);
      }
      index += 1;
      continue;
    }
    positionals.push(token);
    index += 1;
  }
  if (!quiet) return deny('sed without -n can stream arbitrary input into the command output');
  if (scripts.length === 0) {
    const script = positionals.shift();
    if (script === undefined) return deny('sed needs a script');
    scripts.push(script);
  }
  for (const script of scripts) {
    const verdict = checkSedScript(tokenText(script));
    if (!verdict.allowed) return verdict;
  }
  return permit;
}

function checkSegment(tokens: LexToken[]): ReadOnlyBashDecision {
  const head = tokens[0];
  if (head === undefined) return deny('an empty command segment');
  const name = tokenText(head);
  if (!head.quoted && ASSIGNMENT_PATTERN.test(name)) return deny('an environment variable assignment');
  if (name.includes('/') || name.includes('\\')) return deny('a command name with a path');
  if (name === 'git') return checkGit(tokens);
  if (name === 'sed') return checkSed(tokens);
  if (BOUNDED_RULES.has(name)) return checkBounded(tokens);
  if (PLAIN_COMMANDS.has(name)) return permit;
  return deny(`the command ${name} is not on the read-only allow list`);
}

export function checkReadOnlyBashCommand(command: string): ReadOnlyBashDecision {
  if (!isString(command)) return deny('the command must be a string');
  const trimmed = command.trim();
  if (trimmed.length === 0) return deny('the command is empty');
  if (trimmed.length > COMMAND_MAX_LENGTH) return deny('the command exceeds 10,000 characters');
  for (let index = 0; index < command.length; index += 1) {
    const code = command.charCodeAt(index);
    if (code === 0 || code === 0x0d || (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) {
      return deny('the command contains control characters');
    }
  }
  const lexed = lexSegments(trimmed);
  if (lexed.kind === 'deny') return deny(lexed.reason);
  for (const segment of lexed.segments) {
    const verdict = checkSegment(segment);
    if (!verdict.allowed) return verdict;
  }
  return permit;
}
