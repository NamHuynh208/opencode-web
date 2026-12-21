// Commands the agent cannot run itself, since a web page has no shell: each becomes a script in the project's
// .opencode/run/, which the user starts. Its output goes to a file beside it, and a .done file holds its exit code.
export const RUN_DIR = '.opencode/run';

export function platform(nav = globalThis.navigator) {
  const name = nav?.userAgentData?.platform || nav?.platform || '';
  return /Win/i.test(name) ? 'windows' : /Mac/i.test(name) ? 'mac' : 'linux';
}

// What the user can paste into a terminal opened in the project, should the script file not start by double-click.
export const terminalLine = (id, os) => (os === 'windows' ? `powershell -NoProfile -ExecutionPolicy Bypass -File .opencode\\run\\${id}.ps1` : `bash .opencode/run/${id}.sh`);

// Files to write in RUN_DIR, by name.
export function scripts(id, command, os) {
  const shown = command.split(/\r?\n/);
  if (os === 'windows') {
    const quote = (text) => `'${text.replace(/'/g, "''")}'`;
    const ps1 = [
      // Windows PowerShell 5.1 reads a script as UTF-8 only with the byte order mark.
      '\ufeff$ErrorActionPreference = \'Continue\'',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      '$OutputEncoding = [Text.Encoding]::UTF8',
      'Set-Location -LiteralPath (Split-Path (Split-Path $PSScriptRoot))',
      `$log = Join-Path $PSScriptRoot '${id}.log'`,
      "[IO.File]::WriteAllText($log, '')",
      ...shown.map((line) => `Write-Host ${quote(`> ${line}`)} -ForegroundColor Cyan`),
      '$global:LASTEXITCODE = 0',
      '& {',
      command,
      // A program's stderr comes as error records: only their text, not PowerShell's five lines around it.
      '} 2>&1 | ForEach-Object { if ($_ -is [Management.Automation.ErrorRecord]) { $_.Exception.Message } else { $_ } } | Out-String -Stream -Width 200 | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $log -Value $_ -Encoding UTF8 }',
      '$code = $LASTEXITCODE',
      `Set-Content -LiteralPath (Join-Path $PSScriptRoot '${id}.done') -Value $code -Encoding ASCII`,
      "Write-Host ''",
      "Read-Host \"Xong (mã thoát $code). Kết quả đã gửi cho AI. Nhấn Enter để đóng\"",
    ].join('\r\n');
    return {
      [`${id}.ps1`]: ps1 + '\r\n',
      [`${id}.cmd`]: `@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0${id}.ps1"\r\n`,
    };
  }
  const sh = [
    '#!/usr/bin/env bash',
    'cd "$(dirname "$0")/../.." || exit 1',
    ...shown.map((line) => `printf '%s\\n' ${`'> ${line.replace(/'/g, "'\\''")}'`}`),
    '{',
    command,
    `} 2>&1 | tee ${RUN_DIR}/${id}.log`,
    `echo "\${PIPESTATUS[0]}" > ${RUN_DIR}/${id}.done`,
  ].join('\n');
  return { [`${id}.sh`]: sh + '\n' };
}
