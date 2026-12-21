# Lets the OpenCode web page use OpenCode Browse (https://opencode.ai/product/browse) on this computer.
# Run in PowerShell:  irm https://opencode.namprojects.site/browse.ps1 | iex     Stop: Ctrl+C or close the window.
# It starts "browse mcp" and passes messages between it and the page. It listens on 127.0.0.1 only and answers only
# that site, and only with the token kept in ~\.opencode-web. Nothing is installed and nothing starts by itself.
& {
  $ErrorActionPreference = 'Stop'
  $site = if ($env:OPENCODE_WEB) { $env:OPENCODE_WEB } else { 'https://opencode.namprojects.site' }
  $utf8 = New-Object Text.UTF8Encoding $false

  $browse = Join-Path $HOME '.local\bin\browse.exe'
  if (-not (Test-Path $browse)) {
    $found = Get-Command browse.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) {
      Write-Host 'OpenCode Browse is not on this computer yet. Install it, then run this again:' -ForegroundColor Yellow
      Write-Host '  irm https://opencode.ai/browse/install.ps1 | iex'
      return
    }
    $browse = $found.Source
  }

  $folder = Join-Path $HOME '.opencode-web'
  $tokenFile = Join-Path $folder 'browse-token'
  if (-not (Test-Path $tokenFile)) {
    New-Item -ItemType Directory -Force $folder | Out-Null
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    [IO.File]::WriteAllText($tokenFile, (($bytes | ForEach-Object { $_.ToString('x2') }) -join ''))
  }
  $token = [IO.File]::ReadAllText($tokenFile).Trim()
  if ($token -notmatch '^[0-9a-f]{64}$') { throw "$tokenFile is damaged: delete it and run this again." }

  $listener = New-Object Net.HttpListener
  $listener.Prefixes.Add('http://127.0.0.1:19870/')
  try { $listener.Start() } catch {
    Write-Host 'Already running in another window (port 19870 is in use).' -ForegroundColor Yellow
    return
  }

  $process = $null
  try {
    try { [Console]::InputEncoding = $utf8 } catch { } # or .NET sends a byte order mark first
    $start = New-Object Diagnostics.ProcessStartInfo $browse, 'mcp --tools plain'
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.StandardOutputEncoding = $utf8
    $process = [Diagnostics.Process]::Start($start)
    $stdin = $process.StandardInput.BaseStream
    $send = { param($text) $data = $utf8.GetBytes($text + "`n"); $stdin.Write($data, 0, $data.Length); $stdin.Flush() }
    $reply = {
      param($context, $status, $text)
      try {
        $context.Response.StatusCode = $status
        $data = $utf8.GetBytes($text)
        $context.Response.ContentType = 'application/json'
        $context.Response.ContentLength64 = $data.Length
        $context.Response.OutputStream.Write($data, 0, $data.Length)
        $context.Response.Close()
      } catch { } # the page has gone
    }
    & $send '{"jsonrpc":"2.0","id":"start","method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"opencode-web","version":"1"}}}'
    $null = $process.StandardOutput.ReadLine()
    & $send '{"jsonrpc":"2.0","method":"notifications/initialized"}'

    Write-Host "Connected. $site can now use this browser while this window is open." -ForegroundColor Green
    if (-not $env:OPENCODE_WEB_QUIET) { Start-Process "$site/#browse=$token" }

    $waiting = @{} # message id -> the request that waits for its answer
    $request = $listener.GetContextAsync()
    $line = $process.StandardOutput.ReadLineAsync()
    while ($true) {
      $null = [Threading.Tasks.Task]::WaitAny([Threading.Tasks.Task[]]@($request, $line), 500) # wakes up for Ctrl+C
      if ($line.IsCompleted) {
        $text = $line.Result
        if ($null -eq $text) { Write-Host 'browse has stopped.' -ForegroundColor Yellow; break }
        foreach ($id in @($waiting.Keys)) {
          if ($text.Contains("`"id`":`"$id`"")) { & $reply $waiting[$id] 200 $text; $waiting.Remove($id); break }
        }
        $line = $process.StandardOutput.ReadLineAsync()
      }
      if ($request.IsCompleted) {
        $context = $request.Result
        $request = $listener.GetContextAsync()
        $in = $context.Request
        if ($in.Headers['Origin'] -cne $site) { & $reply $context 403 '{}'; continue }
        $context.Response.Headers['Access-Control-Allow-Origin'] = $site
        $context.Response.Headers['Vary'] = 'Origin'
        if ($in.HttpMethod -eq 'OPTIONS') {
          $context.Response.Headers['Access-Control-Allow-Headers'] = 'authorization, content-type'
          $context.Response.Headers['Access-Control-Allow-Private-Network'] = 'true'
          $context.Response.Headers['Access-Control-Max-Age'] = '600'
          & $reply $context 200 '{}'
          continue
        }
        if ($in.Headers['Authorization'] -cne "Bearer $token") { & $reply $context 401 '{}'; continue }
        if ($in.HttpMethod -ne 'POST' -or $in.ContentLength64 -le 0 -or $in.ContentLength64 -gt 1MB) { & $reply $context 400 '{}'; continue }
        $reader = New-Object IO.StreamReader $in.InputStream, $utf8
        $message = $reader.ReadToEnd() -replace '[\r\n]+', ' '
        $id = $in.QueryString['id']
        if ($id -match '^[0-9a-f-]{36}$') { $waiting[$id] = $context; & $send $message }
        else { & $send $message; & $reply $context 200 '{}' }
      }
    }
  } finally {
    $listener.Close()
    if ($process -and -not $process.HasExited) {
      $process.StandardInput.Close()
      if (-not $process.WaitForExit(2000)) { $process.Kill() }
    }
  }
}
