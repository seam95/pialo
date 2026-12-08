import { isString } from '../shared/object-guards.js';

export type ReadOnlyBashDecision = { allowed: true } | { allowed: false; reason: string };

const COMMAND_MAX_LENGTH = 10_000;

const permit: ReadOnlyBashDecision = { allowed: true };

const deny = (reason: string): ReadOnlyBashDecision => ({ allowed: false, reason });

interface LexToken {
  text: string;
  quoted: boolean;
  hasUnquotedGlob: boolean;
}

type LexResult = { kind: 'ok'; segments: LexToken[][] } | { kind: 'deny'; reason: string };

const isDelimiter = (char: string | undefined): boolean => char === '|' || char === '&' || char === ';' || char === '\n';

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
      token ??= { text: '', quoted: true, hasUnquotedGlob: false };
      index += 1;
      const start = index;
      while (index < command.length && command[index] !== "'") index += 1;
      if (index >= command.length) return { kind: 'deny', reason: 'an unclosed single quote' };
      token.text += command.slice(start, index);
      index += 1;
      continue;
    }
    if (char === '"') {
      token ??= { text: '', quoted: true, hasUnquotedGlob: false };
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
      token ??= { text: '', quoted: true, hasUnquotedGlob: false };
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
      if (token !== null && token.text === '2' && !token.quoted) {
        if (command.startsWith('>&1', index) && tailBoundary(command, index + 3)) {
          token = null;
          index += 3;
          continue;
        }
        let cursor = index + 1;
        while (cursor < command.length && (command[cursor] === ' ' || command[cursor] === '\t')) cursor += 1;
        if (command.startsWith('/dev/null', cursor) && tailBoundary(command, cursor + 9)) {
          token = null;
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
    token ??= { text: '', quoted: false, hasUnquotedGlob: false };
    if (char === '*' || char === '?' || char === '[') token.hasUnquotedGlob = true;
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

const isLongOption = (token: LexToken): boolean => token.text.startsWith('--') && token.text.length > 2;
const isShortGroup = (token: LexToken): boolean => token.text.startsWith('-') && token.text.length > 1 && token.text[1] !== '-';

const matchesDeniedLong = (text: string, denied: string, minLen: number): boolean => {
  const name = text.split('=', 1)[0] ?? text;
  return name.length >= minLen && denied.startsWith(name);
};

const deniedOutputOption = (text: string, textconvMinLen: number): boolean =>
  matchesDeniedLong(text, '--output', 3)
  || matchesDeniedLong(text, '--ext-diff', 3)
  || matchesDeniedLong(text, '--textconv', textconvMinLen);

function checkGitOptionTail(tokens: LexToken[], index: number, pagerGuard: boolean, textconvMinLen: number): ReadOnlyBashDecision {
  let pastDoubleDash = false;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) return deny('git has a truncated argument list');
    const text = token.text;
    if (text === '--') {
      pastDoubleDash = true;
      continue;
    }
    if (pastDoubleDash || !text.startsWith('-') || text === '-') continue;
    if (deniedOutputOption(text, textconvMinLen)) return deny(`git option ${text} writes files or runs an external diff`);
    if (matchesDeniedLong(text, '--filters', 3)) return deny('git option --filters runs the configured clean/smudge filters');
    if (pagerGuard && matchesDeniedLong(text, '--open-files-in-pager', 3)) {
      return deny('git grep --open-files-in-pager executes a pager');
    }
    if (isShortGroup(token) && pagerGuard && text.slice(1).includes('O')) {
      return deny('git grep -O executes a pager');
    }
  }
  return permit;
}

const LISTING_VALUE_FLAGS = new Set(['--sort', '--format', '--points-at']);
const LISTING_OPTIONAL_VALUE_FLAGS = new Set(['--contains', '--no-contains', '--merged', '--no-merged']);

function checkStrictListing(
  tokens: LexToken[],
  index: number,
  longFlags: Set<string>,
  shortChars: Set<string>,
  label: string,
): ReadOnlyBashDecision {
  let listing = false;
  let positionals = 0;
  let pastDoubleDash = false;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) return deny(`git ${label} has a truncated argument list`);
    const text = token.text;
    if (pastDoubleDash || (!text.startsWith('-') && text !== '--')) {
      positionals += 1;
      continue;
    }
    if (text === '--') {
      pastDoubleDash = true;
      continue;
    }
    if (isLongOption(token)) {
      const name = text.split('=', 1)[0] ?? text;
      if (!longFlags.has(name)) return deny(`git ${label} ${text} is not allowed`);
      if (name === '--list') listing = true;
      if (!text.includes('=')) {
        if (LISTING_VALUE_FLAGS.has(name)) {
          if (tokens[index + 1] === undefined) return deny(`git ${label} ${name} needs a value`);
          index += 1;
        } else if (LISTING_OPTIONAL_VALUE_FLAGS.has(name)) {
          const value = tokens[index + 1];
          if (value !== undefined && !value.text.startsWith('-')) index += 1;
        }
      }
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
    const text = token.text;
    if (!text.startsWith('-') || text === '-') break;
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
  const subName = sub.text;
  if (subName === 'worktree') {
    const action = tokens[index + 1];
    if (action === undefined || action.text !== 'list') return deny('only git worktree list is allowed');
    return permit;
  }
  if (subName === 'stash') {
    const action = tokens[index + 1];
    if (action === undefined) return deny('a bare git stash changes state');
    const actionName = action.text;
    if (actionName === 'list') return checkGitOptionTail(tokens, index + 2, false, 3);
    if (actionName === 'show') return checkGitOptionTail(tokens, index + 2, false, 3);
    return deny(`git stash ${actionName} changes state`);
  }
  if (subName === 'branch') return checkStrictListing(tokens, index + 1, BRANCH_LONG_FLAGS, BRANCH_SHORT_CHARS, 'branch');
  if (subName === 'tag') return checkStrictListing(tokens, index + 1, TAG_LONG_FLAGS, TAG_SHORT_CHARS, 'tag');
  if (GIT_DIFF_FAMILY.has(subName)) return checkGitOptionTail(tokens, index + 1, false, 7);
  if (GIT_QUERY_FAMILY.has(subName)) return checkGitOptionTail(tokens, index + 1, true, 3);
  return deny(`git ${subName} is not on the read-only allow list`);
}

interface BoundedRule {
  name: string;
  denyShort?: Set<string>;
  denyLong?: (text: string) => boolean;
  valueChars?: Set<string>;
  positionalCheck?: (token: LexToken) => boolean;
}

const prefixDenied = (denied: string, minLen: number): ((text: string) => boolean) => (text) => matchesDeniedLong(text, denied, minLen);

const FIND_DENIED_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls']);

const BOUNDED_RULES = new Map<string, BoundedRule>([
  ['printf', { name: 'printf', denyShort: new Set(['v']) }],
  ['diff', { name: 'diff', denyShort: new Set(['o']), denyLong: prefixDenied('--output', 3) }],
  ['tree', { name: 'tree', denyShort: new Set(['o']), denyLong: prefixDenied('--output', 3) }],
  ['file', { name: 'file', denyShort: new Set(['C']), denyLong: prefixDenied('--compile', 4) }],
  ['date', {
    name: 'date',
    denyShort: new Set(['s', 'f']),
    denyLong: prefixDenied('--set', 3),
    valueChars: new Set(['d', 'r']),
    positionalCheck: (token) => token.text.startsWith('+'),
  }],
  ['tail', { name: 'tail', denyShort: new Set(['f', 'F']), denyLong: prefixDenied('--follow', 3) }],
  ['rg', {
    name: 'rg',
    denyLong: (text) => {
      const name = text.split('=', 1)[0] ?? text;
      return name === '--pre' || name.startsWith('--pre-');
    },
  }],
  ['sort', {
    name: 'sort',
    denyShort: new Set(['o']),
    denyLong: (text) => matchesDeniedLong(text, '--output', 3) || matchesDeniedLong(text, '--compress-program', 4),
  }],
]);

const UNIQ_KNOWN_SHORT = new Set(['c', 'd', 'D', 'i', 'u', 'z']);
const UNIQ_VALUE_SHORT = new Set(['f', 's', 'w', 'W']);
const UNIQ_VALUE_LONG = new Set(['--skip-fields', '--skip-chars', '--check-chars']);
const UNIQ_KNOWN_LONG = new Set([
  '--all-repeated', '--group', '--ignore-case', '--unique', '--zero-terminated', '--count', '--repeated',
  ...UNIQ_VALUE_LONG,
]);

function checkUniq(tokens: LexToken[]): ReadOnlyBashDecision {
  let noMoreOptions = false;
  let positionals = 0;
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny('uniq has a truncated argument list');
    const text = token.text;
    if (positionals > 0) return deny('uniq accepts no arguments after the first file argument');
    if (!noMoreOptions && text === '--') {
      noMoreOptions = true;
      index += 1;
      continue;
    }
    if (!noMoreOptions && isLongOption(token)) {
      const name = text.split('=', 1)[0] ?? text;
      if (!UNIQ_KNOWN_LONG.has(name)) return deny(`uniq option ${text} is not allowed`);
      if (!text.includes('=') && UNIQ_VALUE_LONG.has(name)) {
        if (tokens[index + 1] === undefined) return deny(`uniq option ${name} needs a value`);
        index += 1;
      }
      index += 1;
      continue;
    }
    if (!noMoreOptions && isShortGroup(token)) {
      const chars = text.slice(1);
      for (let cursor = 0; cursor < chars.length; cursor += 1) {
        const char = chars[cursor];
        if (char === undefined) break;
        if (!UNIQ_KNOWN_SHORT.has(char) && !UNIQ_VALUE_SHORT.has(char)) {
          return deny(`uniq option -${char} is not allowed`);
        }
        if (UNIQ_VALUE_SHORT.has(char)) {
          if (chars.slice(cursor + 1).length === 0) {
            if (tokens[index + 1] === undefined) return deny(`uniq option -${char} needs a value`);
            index += 1;
          }
          break;
        }
      }
      index += 1;
      continue;
    }
    if (token.hasUnquotedGlob) return deny('uniq file arguments must not contain unquoted wildcards');
    positionals += 1;
    index += 1;
  }
  return permit;
}

function checkFind(tokens: LexToken[]): ReadOnlyBashDecision {
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) return deny('find has a truncated argument list');
    if (FIND_DENIED_ACTIONS.has(token.text)) {
      return deny(`find action ${token.text} writes files or executes commands`);
    }
    if (token.text.startsWith('-') && token.hasUnquotedGlob) {
      return deny(`find action ${token.text} contains an unquoted wildcard`);
    }
  }
  return permit;
}

function checkBounded(tokens: LexToken[], rule: BoundedRule): ReadOnlyBashDecision {
  let noMoreOptions = false;
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny(`${rule.name} has a truncated argument list`);
    const text = token.text;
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
  const skipBracketClass = (delim: string): boolean => {
    index += 1;
    if (script[index] === '^') index += 1;
    if (script[index] === ']') index += 1;
    while (index < script.length && script[index] !== ']') {
      if (script[index] === '\\' || script[index] === delim) return false;
      index += 1;
    }
    if (index >= script.length) return false;
    index += 1;
    return true;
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
      let closed = false;
      while (index < script.length) {
        const char = script[index];
        if (char === '\\') {
          index += 2;
          continue;
        }
        if (char === '/') {
          closed = true;
          break;
        }
        if (char === '[') {
          if (!skipBracketClass('/')) return deny('an unsupported character class in a sed address');
          continue;
        }
        index += 1;
      }
      if (!closed) return deny('an unterminated sed address');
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
      for (let part = 0; part < 2; part += 1) {
        let closed = false;
        while (index < script.length) {
          const char = script[index];
          if (char === '\\') {
            index += 2;
            continue;
          }
          if (char === delim) {
            closed = true;
            break;
          }
          if (part === 0 && char === '[') {
            if (!skipBracketClass(delim)) return deny('an unsupported character class in a sed substitute pattern');
            continue;
          }
          index += 1;
        }
        if (!closed) return deny('an unterminated sed substitute expression');
        index += 1;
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
  let sawPositional = false;
  const positionals: LexToken[] = [];
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) return deny('sed has a truncated argument list');
    const text = token.text;
    if (noMoreOptions) {
      positionals.push(token);
      index += 1;
      continue;
    }
    if (sawPositional && text.startsWith('-') && text.length > 1) {
      return deny(`sed option ${text} after the script or a file argument is not allowed`);
    }
    if (text === '--') {
      noMoreOptions = true;
      index += 1;
      continue;
    }
    if (isLongOption(token)) {
      if (text === '--quiet' || text === '--silent') {
        quiet = true;
        index += 1;
        continue;
      }
      if (text.startsWith('--expression=')) {
        scripts.push({ text: text.slice('--expression='.length), quoted: true, hasUnquotedGlob: false });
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
    if (isShortGroup(token)) {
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
            scripts.push({ text: rest, quoted: true, hasUnquotedGlob: false });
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
    sawPositional = true;
    index += 1;
  }
  if (!quiet) return deny('sed without -n can stream arbitrary input into the command output');
  if (scripts.length === 0) {
    const script = positionals.shift();
    if (script === undefined) return deny('sed needs a script');
    scripts.push(script);
  }
  for (const script of scripts) {
    const verdict = checkSedScript(script.text);
    if (!verdict.allowed) return verdict;
  }
  return permit;
}

function checkSegment(tokens: LexToken[]): ReadOnlyBashDecision {
  const head = tokens[0];
  if (head === undefined) return deny('an empty command segment');
  const name = head.text;
  if (!head.quoted && ASSIGNMENT_PATTERN.test(name)) return deny('an environment variable assignment');
  if (name.includes('/') || name.includes('\\')) return deny('a command name with a path');
  if (name === 'git') return checkGit(tokens);
  if (name === 'sed') return checkSed(tokens);
  if (name === 'find') return checkFind(tokens);
  if (name === 'uniq') return checkUniq(tokens);
  const rule = BOUNDED_RULES.get(name);
  if (rule !== undefined) return checkBounded(tokens, rule);
  if (PLAIN_COMMANDS.has(name)) return permit;
  return deny(`the command ${name} is not on the read-only allow list`);
}

export function checkReadOnlyBashCommand(command: string): ReadOnlyBashDecision {
  if (!isString(command)) return deny('the command must be a string');
  if (command.length > COMMAND_MAX_LENGTH) return deny('the command exceeds 10,000 characters');
  const trimmed = command.trim();
  if (trimmed.length === 0) return deny('the command is empty');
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
