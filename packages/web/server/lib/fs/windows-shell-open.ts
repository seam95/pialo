import nodeChildProcess from 'node:child_process';

export interface WindowsShellOpenOptions {
  targetPath: string;
  mode: 'open' | 'reveal';
  spawn: typeof nodeChildProcess.spawn;
  env?: NodeJS.ProcessEnv;
}

const hasControlCharacter = (value: string): boolean => {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

const STOCK_EXPLORER_DELEGATE_EXECUTE = '{11dbb47c-a525-400b-9e80-a54615a090c0}';

export const WINDOWS_OPEN_FOLDER_COMMAND = `
$target = $env:PIALO_OPEN_TARGET
Start-Process -FilePath $target -ErrorAction Stop
try {
  $explorer = "$env:windir\\explorer.exe"
  foreach ($class in 'Directory', 'Folder') {
    $key = "Registry::HKEY_CLASSES_ROOT\\$class\\shell"
    $verb = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).'(default)'
    if ($class -eq 'Directory' -and $verb -ieq 'none' -and -not (Test-Path -LiteralPath "$key\\open")) { continue }
    if ([string]::IsNullOrWhiteSpace($verb) -or $verb -ieq 'none') { $verb = 'open' }
    $handler = Get-ItemProperty -LiteralPath "$key\\$verb\\command" -ErrorAction Stop
    if ($handler.'(default)'.Trim(' "') -ine $explorer) { exit 0 }
    if ($handler.DelegateExecute -and $handler.DelegateExecute -ine '${STOCK_EXPLORER_DELEGATE_EXECUTE}') { exit 0 }
  }
  Add-Type -Namespace Pialo -Name NativeWindow -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
'@
  $shell = New-Object -ComObject Shell.Application
  $normalized = [System.IO.Path]::GetFullPath($target).TrimEnd('\\')
  $hidden = @($shell.Windows() | Where-Object {
    try { $_.FullName -ieq $explorer -and ([System.Uri]$_.LocationURL).LocalPath.TrimEnd('\\') -ieq $normalized } catch { $false }
  } | Where-Object { -not [Pialo.NativeWindow]::IsWindowVisible([IntPtr]$_.HWND) } | Select-Object -First 1)
  if ($hidden) { $shell.Open($target) }
} catch { exit 0 }
exit 0
`.trim();

export const openWindowsShellTarget = async ({
  targetPath,
  mode,
  spawn,
  env = process.env,
}: WindowsShellOpenOptions) => {
  if (mode === 'reveal' && (targetPath.includes('"') || hasControlCharacter(targetPath))) {
    throw new Error('Target path contains unsupported characters for reveal');
  }
  await new Promise<void>((resolve, reject) => {
    let child;
    try {
      child = mode === 'reveal'
        ? spawn('explorer.exe', [`/select,"${targetPath}"`], {
            windowsHide: true,
            windowsVerbatimArguments: true,
            stdio: 'ignore',
            env,
          })
        : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_OPEN_FOLDER_COMMAND], {
            windowsHide: true,
            stdio: 'ignore',
            env: { ...env, PIALO_OPEN_TARGET: targetPath },
          });
    } catch (error) {
      reject(error);
      return;
    }
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0 || (mode === 'reveal' && code === 1)) {
        resolve();
        return;
      }
      reject(new Error(`Explorer launch failed with code ${code ?? 'unknown'}`));
    });
  });
};
