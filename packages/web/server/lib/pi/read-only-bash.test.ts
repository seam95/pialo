import { describe, expect, test } from 'vitest';

import { checkReadOnlyBashCommand } from './read-only-bash.js';

const allows = (command: string): void => {
  const decision = checkReadOnlyBashCommand(command);
  expect(decision, command).toEqual({ allowed: true });
};

const rejects = (command: string, pattern?: RegExp): void => {
  const decision = checkReadOnlyBashCommand(command);
  expect(decision.allowed, command).toBe(false);
  if (pattern !== undefined && !decision.allowed) expect(decision.reason, command).toMatch(pattern);
};

describe('read-only bash allow list', () => {
  test('allows plain read-only git and helper commands', () => {
    allows('git status --short');
    allows('git diff 64395e2..HEAD');
    allows('git diff --stat -- packages/web');
    allows('cd /repo/wt && git log --oneline -20');
    allows('git -C /repo show HEAD:package.json | head -n 40');
    allows('wc -l packages/web/server/lib/pi/subagents-host.ts');
    allows('git diff 2>&1 | rg "export"');
    allows('git branch --show-current');
    allows("git branch --list 'feat/*'");
    allows('git worktree list');
    allows('git stash list');
  });

  test('allows bounded read-only helpers', () => {
    allows("sed -n '1,80p' file.ts");
    allows("sed -E -n 's/a/b/p' file.ts");
    allows("sed -n '/write/p' file.ts");
    allows("find packages/web -name '*.ts' -maxdepth 3");
    allows('sort -u');
    allows('uniq -c input.txt');
    allows("printf '%s\\n' ok");
    allows("date '+%Y-%m-%d'");
    allows("date -d '2024-01-01'");
    allows('diff -u a.ts b.ts 2>/dev/null');
  });

  test('allows || between read-only segments', () => {
    allows('git status || git log -1');
    allows('test -f x || echo missing');
  });

  test('allows legitimate options that share a prefix with denied flags', () => {
    allows('git diff --text HEAD');
    allows('git diff --exit-code HEAD~');
    allows('rg --pretty foo');
    allows('git branch --contains HEAD');
    allows("git '--no-pager' status");
    allows("sed -n '/[a-z]/p' f.ts");
    allows("sed -n 's/[0-9]/x/p' f.ts");
    allows("sed -n '/[]]/p' f.ts");
    allows("sed -n 's/[]]/x/g' f.ts");
    allows('uniq --skip-fields 1 input.txt');
    allows("uniq 'u*.txt'");
  });

  test('rejects whitespace padding that hides an oversized command', () => {
    rejects(`${' '.repeat(10_001)}git status`);
  });
});

describe('read-only bash lexical gates', () => {
  test('rejects comments, control characters and unterminated quotes', () => {
    rejects("echo # '\nrm -rf /tmp/x #'");
    rejects('echo hi\r');
    rejects('echo hi\0');
    rejects("echo 'unterminated");
    rejects('echo "unterminated');
    rejects('echo dangling\\');
    rejects(`echo ${'x'.repeat(10_001)}`);
    rejects('echo \u0001');
    rejects("echo $'ansi'");
    rejects('echo $"localized"');
  });

  test('rejects redirections outside the stderr exceptions', () => {
    rejects('git diff > /tmp/out');
    rejects('echo hi >> a.txt');
    rejects('cat a 1>b');
    rejects('git diff >| /tmp/out');
    rejects('foo2>/dev/null');
    rejects('12>/dev/null');
    rejects('2>/dev/null.txt');
    rejects('2>&10');
    rejects('2>&1');
    rejects('git diff < input');
    rejects('cat <<EOF');
    rejects('cat <<< word');
    rejects('echo &> all');
  });

  test('allows the stderr exceptions with word boundaries', () => {
    allows('git diff 2>&1');
    allows('git diff 2> /dev/null');
    allows('git show HEAD 2>/dev/null | head -n 5');
  });

  test('rejects injection, expansion and command names with paths', () => {
    rejects('echo $(rm -rf /)');
    rejects('echo `id`');
    rejects('cat <(whoami)');
    rejects('grep pat >(count)');
    rejects('(rm -rf /)');
    rejects('{ rm a; }');
    rejects('git diff &');
    rejects("echo $'foo'");
    rejects('echo "${X@P}"');
    rejects('echo "${X:=1}"');
    rejects('echo "${X}"');
    rejects('echo $HOME');
    rejects('$CMD status');
    rejects('/usr/bin/rm a');
    rejects('./script.sh');
    rejects('GIT_EXTERNAL_DIFF=evil git diff');
    rejects('PATH=/tmp git status');
  });

  test('rejects compound commands with any illegal segment', () => {
    rejects('git status && rm -rf /tmp/x');
    rejects('git diff | tee /tmp/x');
    rejects('git status || node -e "1"');
    rejects('git status; bun test');
  });

  test('rejects quoted options that would bypass the option gates', () => {
    rejects("git log '--output=/tmp/evil.patch' HEAD");
    rejects("git diff '--output' /tmp/evil.patch HEAD");
    rejects("git grep '-O' pattern");
    rejects("git grep '--open-files-in-pager=sh' pattern");
    rejects("git show '--ext-diff' HEAD~");
    rejects("git diff '--textconv' HEAD~");
    rejects("git stash show '--output=/tmp/x.patch'");
    rejects("find . '-delete'");
    rejects("find . '-exec' rm '{}' ';'");
    rejects("sort '-o' /tmp/evil.txt in.txt");
    rejects("tree '-o' /tmp/evil.txt");
    rejects("file '-C' magic");
    rejects("rg '--pre' sh report.txt");
    rejects("tail '-f' app.log");
    rejects("date '-s' '2020-01-01'");
    rejects("printf '-v' PATH /tmp/evil");
  });

  test('rejects long-option prefix abbreviations of denied flags', () => {
    rejects("git grep --open='touch /tmp/pwn' a");
    rejects('git grep --open-files-in-p=sh a');
    rejects('git diff --o=/tmp/p');
    rejects('git diff --e');
    rejects('git diff --textc');
    rejects('git log --out=/tmp/p HEAD');
    rejects('sort --out=/tmp/pwn a.txt');
    rejects('sort --compress-p=gzip a.txt');
    rejects('file --comp -m mymagic');
    rejects('tree --out=/tmp/evil.txt');
    rejects('tail --fol app.log');
    rejects('date --se=2020-01-01');
    rejects("date -f '+%Y' '+2020'");
    rejects('rg --pre=sh foo');
    rejects('rg --pre-g="*.rs" foo');
  });
});

describe('read-only bash git gates', () => {
  test('rejects dangerous global git arguments', () => {
    rejects('git -c core.pager=evil diff');
    rejects('git --exec-path=/tmp status');
    rejects('git --git-dir=/tmp/x status');
    rejects('git --work-tree=/tmp/x status');
    rejects('git --config-env=foo status');
  });

  test('rejects output, external diff and textconv flags', () => {
    rejects('git diff --output=/tmp/p');
    rejects('git diff --output /tmp/p');
    rejects('git diff --ext-diff');
    rejects('git diff --textconv');
    rejects('git log --output /tmp/p');
    rejects('git show --ext-diff HEAD');
  });

  test('rejects pager-hungry grep flags', () => {
    rejects('git grep -nOsh foo');
    rejects('git grep --open-files-in-pager=sh foo');
    rejects('git grep --open-files-in-pager foo');
  });

  test('rejects config, remote and every write or network subcommand', () => {
    rejects('git config --list');
    rejects('git remote -v');
    rejects('git remote show origin');
    rejects('git remote -v remove origin');
    rejects('git commit -m x');
    rejects('git reset --hard');
    rejects('git push origin main');
    rejects('git checkout -b other');
    rejects('git merge other');
    rejects('git rebase main');
  });

  test('rejects branch and tag mutations while allowing listing', () => {
    rejects('git branch new-branch');
    rejects('git branch -v new-branch');
    rejects('git branch -aD old');
    rejects('git branch --no-list x');
    rejects("git branch --list '--no-list' '-D' main");
    rejects("git branch --list '--no-list' created-branch");
    rejects('git tag v1');
    rejects('git tag -d v1');
    rejects('git tag -a v1 -m x');
    rejects("git tag --list '--no-list' '-d' v1");
    allows('git tag --list');
    allows('git tag -l "v*"');
  });

  test('restricts worktree and stash to read-only subactions', () => {
    rejects('git worktree add /tmp/x');
    rejects('git worktree remove /tmp/x');
    rejects('git stash');
    rejects('git stash push');
    rejects('git stash pop');
    rejects('git stash list -p --output=/tmp/pwn');
    rejects('git stash list --ext-diff');
    rejects('git cat-file --filters HEAD:a.txt');
    rejects('git cat-file --t HEAD:a.txt');
    rejects('git cat-file --filter HEAD:a.txt');
    allows('git stash list');
    allows('git stash show');
    allows('git worktree list --porcelain');
  });
});

describe('read-only bash helper gates', () => {
  test('rejects output-writing helper options', () => {
    rejects('uniq in.txt /tmp/out');
    rejects('echo hi | uniq - /tmp/out');
    rejects('tree -o /tmp/out');
    rejects('tree -Lo /tmp/out');
    rejects('tree --output /tmp/out');
    rejects('file -C magic.mgc');
    rejects('file --compile');
    rejects("date -s '2020-01-01'");
    rejects('date --set=2020-01-01');
    rejects('date 01010000');
    rejects('sort -o out.txt in.txt');
    rejects('sort -uo out.txt');
    rejects('sort --compress-program=gzip in.txt');
    rejects('diff --output=/tmp/x a.ts b.ts');
    rejects('rg --pre=sh foo');
    rejects('rg --pre-glob="*.rs" foo');
    rejects('tail -qf app.log');
    rejects('tail -qF app.log');
    rejects('tail --follow=name app.log');
    rejects('printf -v PATH /tmp/evil && git status');
    rejects("printf -v X '$(id)'");
  });

  test('rejects find and sed write or execution commands', () => {
    rejects('find . -delete');
    rejects('find . -exec rm {} \\;');
    rejects('find . -okdir rm {} \\;');
    rejects('find . -fprint /tmp/x');
    rejects("sed -ni 's/a/b/p' f");
    rejects("sed -nf evil.sed f");
    rejects('sed --in-place "s/a/b/" f');
    rejects("sed -n 's|a|b|e' f");
    rejects("sed -n '1{w /tmp/x}' f");
    rejects('sed -n -e1w/tmp/x f');
    rejects("sed 's/a/b/p' f");
    rejects("sed -n 'y/ab/cd/' f");
    rejects("sed -n 's#[#]#p;/#w ./pwn' f");
    rejects("sed -n '/[/s!a]!b!p; /w ./pwn' f");
    rejects("sed -n 's#[^]X#]#g;s,x,#g;w /tmp/pwn,' f");
    rejects("sed -n 'w /tmp/pwn' -e '1p' f");
    rejects("sed -n '1p' f -i");
    rejects("sed -n 's/a/b' f");
  });

  test('rejects uniq output and wildcard file arguments', () => {
    rejects('uniq in.txt -c');
    rejects('uniq in.txt -f1');
    rejects('uniq u*.txt');
    rejects('find . -delet?');
  });

  test('rejects commands outside the allow list', () => {
    rejects("node -e '1'");
    rejects('bun test');
    rejects('rm foo');
    rejects('tee out');
    rejects('python script.py');
    rejects('make');
  });

  test('rejects malformed input', () => {
    rejects('   ');
    rejects('git');
  });
});
