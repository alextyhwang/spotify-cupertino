# Spotify Cupertino installer for Windows: makes the Spotify desktop app look and feel like a
# native Mac app, and run lighter. Works whether or not you already have Spotify and Spicetify.
#
#   irm https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.ps1 | iex
#
# With options (they work as -Yes or --yes):
#
#   & ([scriptblock]::Create((irm https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.ps1))) --yes
#
# Run with --help for options. Safe to run again: it only changes what is out of date.
# Runs on Windows PowerShell 5.1 and PowerShell 7. Keep this file ASCII: Windows PowerShell reads
# files without a BOM as the ANSI code page.

function Invoke-SpotifyCupertino {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # Windows PowerShell's progress bar slows downloads a lot
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $VERSION = '1.2.0'
  $REPO = 'alextyhwang/spotify-cupertino'
  $TESTED_SPOTIFY = '1.2.71'          # the Spotify version this release was tuned on
  $THEME = 'SpotifyCupertino'
  $SCHEME = 'Glass'
  $OUR_EXTENSIONS = @('spotify-perf.js', 'disable-canvas.js')
  # Overrides exist for testing against a copy of Spotify (see AGENTS.md).
  $STATE_DIR = if ($env:SPOTIFY_CUPERTINO_STATE_DIR) { $env:SPOTIFY_CUPERTINO_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'spotify-cupertino' }
  $TASK_NAME = if ($env:SPOTIFY_CUPERTINO_TASK) { $env:SPOTIFY_CUPERTINO_TASK } else { 'SpotifyCupertino' }
  $SPOTIFY_DIR = if ($env:SPOTIFY_CUPERTINO_SPOTIFY_DIR) { $env:SPOTIFY_CUPERTINO_SPOTIFY_DIR } else { Join-Path $env:APPDATA 'Spotify' }
  $SPOTIFY_EXE = Join-Path $SPOTIFY_DIR 'Spotify.exe'
  $PREFS = Join-Path $env:APPDATA 'Spotify\prefs'
  $STORE_PACKAGE = 'SpotifyAB.SpotifyMusic'
  $ctx = @{ spicetify = $null; source = $null; failed = $false }   # state the helpers share
  # The folder this file is in, when it was run from a file (empty when run through iex).
  $here = if ({}.File) { Split-Path -Parent {}.File } else { $null }

  # Optional extras, fetched from their own projects (never bundled here).
  $ADBLOCK_URL = 'https://raw.githubusercontent.com/rxri/spicetify-extensions/main/adblock/adblock.js'
  $SPICY_LYRICS_URL = 'https://raw.githubusercontent.com/Spikerko/spicy-lyrics/main/builds/spicy-lyrics.mjs'

  # -- Options -----------------------------------------------------------------
  # Accepts PowerShell style (-Yes, -WithSpicyLyrics) and the macOS installer's style (--yes,
  # --with-spicy-lyrics): dashes and case are ignored.
  $action = 'install'; $assumeYes = $false; $launch = $true; $autoReapply = $true; $blockUpdates = $false
  $wantAdblock = $null; $wantLyrics = $null; $wantMarketplace = $null
  $sourceDir = $env:SPOTIFY_CUPERTINO_SOURCE
  $argv = @($args)
  for ($i = 0; $i -lt $argv.Count; $i++) {
    $raw = [string]$argv[$i]
    switch (($raw -replace '-', '').ToLowerInvariant()) {
      { $_ -in 'y', 'yes' } { $assumeYes = $true }
      'withspicylyrics' { $wantLyrics = $true }
      'withmarketplace' { $wantMarketplace = $true }
      'withadblock' { $wantAdblock = $true }
      'withoutspicylyrics' { $wantLyrics = $false }
      'withoutmarketplace' { $wantMarketplace = $false }
      'withoutadblock' { $wantAdblock = $false }
      'blockupdates' { $blockUpdates = $true }
      'noautoreapply' { $autoReapply = $false }
      'nolaunch' { $launch = $false }
      'check' { $action = 'check' }
      'uninstall' { $action = 'uninstall' }
      'reapply' { $action = 'reapply' }
      'source' { $i++; if ($i -ge $argv.Count) { Write-Host "--source needs a folder" -ForegroundColor Red; return 2 }; $sourceDir = [string]$argv[$i] }
      'version' { Write-Host $VERSION; return 0 }
      { $_ -in 'h', 'help' } { $action = 'help' }
      default { Write-Host "Unknown option: $raw (see --help)" -ForegroundColor Red; return 2 }
    }
  }

  # -- Output ------------------------------------------------------------------
  function step([string]$m) { Write-Host '==> ' -NoNewline; Write-Host $m }
  function ok([string]$m) { Write-Host '  + ' -ForegroundColor Green -NoNewline; Write-Host $m }
  function warn([string]$m) { Write-Host '  ! ' -ForegroundColor Yellow -NoNewline; Write-Host $m }
  function bad([string]$m) { Write-Host '  x ' -ForegroundColor Red -NoNewline; Write-Host $m }
  function note([string]$m) { Write-Host "  $m" -ForegroundColor DarkGray }
  # Stops the installer with a message. Never calls exit: run through iex, exit would close the
  # user's PowerShell window.
  function die([string]$m) { throw (New-Object System.Management.Automation.RuntimeException ("SC_DIE:" + $m)) }

  function ask([string]$prompt, [string]$default = 'n') {
    if ($assumeYes) { return ($default -eq 'y') }
    $interactive = $false
    try { $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch {}
    if (-not $interactive) { return ($default -eq 'y') }
    $hint = if ($default -eq 'y') { 'Y/n' } else { 'y/N' }
    $reply = Read-Host "  $prompt [$hint]"
    if (-not $reply) { $reply = $default }
    return ($reply -match '^[Yy]')
  }

  # Runs a program and returns its exit code and output. Builds the command line itself so empty
  # arguments survive (Windows PowerShell 5.1 drops them) and closes stdin so a prompt can't hang.
  function Format-Arg([string]$a) {
    if ($a -eq '') { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    return '"' + (($a -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
  }
  function Invoke-Program([string]$file, [string[]]$arguments) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $file
    $psi.Arguments = (@($arguments) | ForEach-Object { Format-Arg $_ }) -join ' '
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $p.StandardInput.Close()
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    $p.WaitForExit()
    $text = ($out.Result + $err.Result) -replace "\x1b\[[0-9;]*m", ''
    return [pscustomobject]@{ Code = $p.ExitCode; Output = $text.Trim() }
  }

  function Get-Download([string]$url, [string]$path) {
    try { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $path; return $true } catch { return $false }
  }
  function New-TempDir {
    $d = Join-Path ([IO.Path]::GetTempPath()) ('spotify-cupertino-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $d -Force | Out-Null
    return $d
  }

  # -- Spotify -----------------------------------------------------------------
  function Find-Spotify { if (Test-Path -LiteralPath $SPOTIFY_EXE -PathType Leaf) { return $SPOTIFY_EXE }; return $null }
  function Test-StoreSpotify { return (Test-Path (Join-Path $env:LOCALAPPDATA "Packages\$($STORE_PACKAGE)_zpdnekdrzrea0")) }
  function Get-SpotifyVersion {
    try { $v = (Get-Item -LiteralPath $SPOTIFY_EXE).VersionInfo.ProductVersion; if ($v) { return $v.Trim() } } catch {}
    return 'unknown'
  }
  # Only the Spotify being modded: a test copy never touches the user's own Spotify, and back.
  function Get-SpotifyProcesses {
    @(Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object {
      try { $_.Path -and ([IO.Path]::GetFullPath($_.Path) -eq [IO.Path]::GetFullPath($SPOTIFY_EXE)) } catch { $false }
    })
  }
  function Test-SpotifyRunning { return ((Get-SpotifyProcesses).Count -gt 0) }
  function Stop-Spotify {
    if (-not (Test-SpotifyRunning)) { return }
    # Spotify on Windows has no reliable "quit" message (its close button may only hide it in the
    # tray), so end it the way Spicetify does.
    Get-SpotifyProcesses | Stop-Process -Force -ErrorAction SilentlyContinue
    for ($n = 0; $n -lt 20; $n++) { if (-not (Test-SpotifyRunning)) { return }; Start-Sleep -Milliseconds 500 }
  }
  # Opens Spotify minimized so it never takes focus (the user may be in a game). Never waits on it.
  function Start-Spotify {
    $list = @('--minimized')
    if ($env:SPOTIFY_ARGS) { $list += @($env:SPOTIFY_ARGS -split '\s+' | Where-Object { $_ }) }
    Start-Process -FilePath $SPOTIFY_EXE -ArgumentList $list -WindowStyle Minimized | Out-Null
  }

  # The machine's architecture, even from 32-bit PowerShell on 64-bit Windows.
  function Get-Arch {
    $machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    switch ($machine) { 'ARM64' { 'arm64' } 'AMD64' { 'x64' } default { 'x32' } }
  }

  function Install-Spotify {
    step 'Installing Spotify'
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      $null = Invoke-Program (Get-Command winget).Source @('install', '--id', 'Spotify.Spotify', '--exact', '--source', 'winget', '--silent',
        '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity')
      if (Find-Spotify) { ok 'Spotify installed with winget'; return }
      warn 'winget could not install Spotify; downloading from Spotify instead.'
    }
    $file = switch (Get-Arch) { 'arm64' { 'SpotifyFullSetupARM64.exe' } 'x64' { 'SpotifyFullSetupX64.exe' } default { 'SpotifyFullSetup.exe' } }
    $tmp = New-TempDir
    $setup = Join-Path $tmp $file
    if (-not (Get-Download "https://download.scdn.co/$file" $setup)) { die "Couldn't download Spotify from download.scdn.co." }
    # The installer may open Spotify when it finishes; wait for the installer only.
    $p = Start-Process -FilePath $setup -ArgumentList '/silent' -PassThru
    $p.WaitForExit()
    for ($n = 0; $n -lt 30 -and -not (Find-Spotify); $n++) { Start-Sleep -Seconds 1 }
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    if (Find-Spotify) { ok "Spotify installed in $SPOTIFY_DIR" }
  }

  # Spicetify needs Spotify's prefs file, which Spotify writes on its first launch.
  function Confirm-Prefs {
    if (Test-Path -LiteralPath $PREFS) { return }
    step 'Starting Spotify once so it can create its settings'
    Start-Spotify
    for ($n = 0; $n -lt 90 -and -not (Test-Path -LiteralPath $PREFS); $n++) { Start-Sleep -Seconds 1 }
    if (-not (Test-Path -LiteralPath $PREFS)) { die "Spotify didn't create its settings file. Open Spotify once, then run this again." }
    Start-Sleep -Seconds 3
    Stop-Spotify
    ok 'Spotify settings created'
  }

  # -- Spicetify ---------------------------------------------------------------
  function Find-Spicetify {
    if ($env:SPOTIFY_CUPERTINO_SPICETIFY) {
      if (Test-Path -LiteralPath $env:SPOTIFY_CUPERTINO_SPICETIFY) { return $env:SPOTIFY_CUPERTINO_SPICETIFY }
      return $null
    }
    $c = Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    foreach ($p in @((Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'), (Join-Path $env:USERPROFILE 'scoop\shims\spicetify.exe'))) {
      if (Test-Path -LiteralPath $p) { return $p }
    }
    return $null
  }

  function Install-Spicetify {
    step 'Installing Spicetify (the tool that lets Spotify load themes)'
    $tag = $null
    try { $tag = (Invoke-RestMethod -UseBasicParsing -Uri 'https://api.github.com/repos/spicetify/cli/releases/latest').tag_name } catch {}
    if (-not $tag) {
      try {
        $req = [Net.WebRequest]::Create('https://github.com/spicetify/cli/releases/latest')
        $res = $req.GetResponse(); $tag = Split-Path -Leaf $res.ResponseUri.AbsolutePath; $res.Close()
      } catch {}
    }
    if (-not $tag -or $tag -notmatch '^v\d') { die "Couldn't find the latest Spicetify release." }
    $ver = $tag.TrimStart('v')
    $arch = Get-Arch
    $tmp = New-TempDir
    $zip = Join-Path $tmp 'spicetify.zip'
    if (-not (Get-Download "https://github.com/spicetify/cli/releases/download/$tag/spicetify-$ver-windows-$arch.zip" $zip)) { die "Couldn't download Spicetify $ver." }
    $dest = Join-Path $env:LOCALAPPDATA 'spicetify'
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    ok "Spicetify $ver installed in $dest"
    note "To use it yourself, add $dest to your PATH."
  }

  function spice { Invoke-Program $ctx.spicetify @($args) }
  function Get-SpiceCfg { $r = spice -c; if ($r.Code -eq 0 -and $r.Output) { return ($r.Output -split "`r?`n")[-1].Trim() }; return $null }
  function Get-SpiceDir { Split-Path -Parent (Get-SpiceCfg) }
  function Get-CfgValue([string]$key) {
    $cfg = Get-SpiceCfg
    if (-not $cfg -or -not (Test-Path -LiteralPath $cfg)) { return '' }
    foreach ($line in Get-Content -LiteralPath $cfg) {
      if ($line -match ('^' + [regex]::Escape($key) + '\s*=\s*(.*)$')) { return $Matches[1].Trim() }
    }
    return ''
  }
  function Get-List([string]$key) { @((Get-CfgValue $key) -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
  function Test-Ext([string]$e) { return ((Get-List 'extensions') -contains $e) }
  function Add-Ext([string]$e) { if (-not (Test-Ext $e)) { [void](spice config extensions $e) } }
  function Remove-Ext([string]$e) { if (Test-Ext $e) { [void](spice config extensions "$e-") } }
  function Set-Config { $r = spice config @args; if ($r.Code -ne 0) { die "Spicetify couldn't change its settings: $($r.Output)" } }

  # -- Theme files (from this folder, or from the matching GitHub release) ----
  function Get-Sources {
    if ($sourceDir) { $ctx.source = $sourceDir }
    elseif ($here -and (Test-Path -LiteralPath (Join-Path $here 'theme\user.css'))) { $ctx.source = $here }
    if (-not $ctx.source) {
      $tmp = New-TempDir
      $zip = Join-Path $tmp 'sc.zip'
      if (-not (Get-Download "https://github.com/$REPO/releases/download/v$VERSION/spotify-cupertino.zip" $zip)) { die "Couldn't download Spotify Cupertino $VERSION." }
      Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
      $ctx.source = Join-Path $tmp 'spotify-cupertino'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $ctx.source 'theme\user.css'))) { die "Theme files not found in $($ctx.source)" }
    return $ctx.source
  }

  # Spicetify keeps a backup of Spotify's own UI; after a Spotify update it must be retaken.
  function Invoke-ApplyMod {
    $r = spice backup apply -n
    if ($r.Code -eq 0) { return $true }
    if ($r.Output -match '(?i)already|available backup|backup.*exist') {
      if ((spice apply -n).Code -eq 0) { return $true }
    }
    if ((spice restore backup apply -n).Code -eq 0) { return $true }
    Write-Host $r.Output
    return $false
  }

  # -- Re-apply after Spotify updates ------------------------------------------
  # A scheduled task checks Spotify's version at sign-in and every 30 minutes, and re-applies the
  # mod when it changed. It runs in a headless console so no window ever appears (or steals focus
  # from a game), even when Windows Terminal is the default terminal.
  function Install-Agent {
    $scriptFile = Join-Path $STATE_DIR 'reapply.ps1'
    $body = @'
# Re-applies Spotify Cupertino when Spotify updates itself. Installed by spotify-cupertino __VERSION__.
# A scheduled task (__TASK__) runs this at sign-in and every 30 minutes.
$ErrorActionPreference = 'Continue'
$exe = '__EXE__'
$state = '__STATE__'
$sp = Get-Content -LiteralPath (Join-Path $state 'spicetify-path') -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $sp) { $sp = 'spicetify' }
function Get-V { try { (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion } catch { $null } }
$old = Get-Content -LiteralPath (Join-Path $state 'spotify-version') -ErrorAction SilentlyContinue | Select-Object -First 1
$new = Get-V
if (-not $new -or $new -eq $old) { exit 0 }
Start-Sleep -Seconds 20   # let the update finish writing
$new = Get-V
"$(Get-Date -Format s) Spotify $old -> $new, re-applying"
& $sp backup apply -n 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { & $sp restore backup apply -n 2>&1 | Out-Null }
if ($LASTEXITCODE -ne 0) { "$(Get-Date -Format s) Spicetify failed (exit $LASTEXITCODE); will retry"; exit 1 }
Set-Content -LiteralPath (Join-Path $state 'spotify-version') -Value $new
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
  $text = $xml.GetElementsByTagName('text')
  [void]$text.Item(0).AppendChild($xml.CreateTextNode('Spotify Cupertino'))
  [void]$text.Item(1).AppendChild($xml.CreateTextNode('Re-applied after Spotify updated. Restart Spotify to see it.'))
  $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
} catch {}
'@
    $body = $body.Replace('__VERSION__', $VERSION).Replace('__TASK__', $TASK_NAME).Replace('__EXE__', $SPOTIFY_EXE.Replace("'", "''")).Replace('__STATE__', $STATE_DIR.Replace("'", "''"))
    Set-Content -LiteralPath $scriptFile -Value $body -Encoding UTF8
    $log = Join-Path $STATE_DIR 'reapply.log'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
    $psArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"& '$($scriptFile.Replace("'", "''"))' *>> '$($log.Replace("'", "''"))'`""
    if ((Test-Path -LiteralPath $conhost) -and [Environment]::OSVersion.Version.Build -ge 17763) {
      $taskAction = New-ScheduledTaskAction -Execute $conhost -Argument "--headless `"$ps`" $psArgs"
    } else {
      $taskAction = New-ScheduledTaskAction -Execute $ps -Argument $psArgs
    }
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $atLogon = New-ScheduledTaskTrigger -AtLogOn -User $user
    $every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(30) -RepetitionInterval (New-TimeSpan -Minutes 30)
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
      -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -Hidden
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    try {
      Register-ScheduledTask -TaskName $TASK_NAME -Action $taskAction -Trigger @($atLogon, $every) -Settings $settings `
        -Principal $principal -Description "Re-applies Spotify Cupertino after Spotify updates itself." -Force | Out-Null
      ok 'Re-applies itself after Spotify updates'
    } catch {
      warn "Couldn't add the update helper ($($_.Exception.Message)). Run the installer again after Spotify updates."
    }
  }
  function Remove-Agent {
    if (Get-ScheduledTask -TaskName $TASK_NAME -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $TASK_NAME -Confirm:$false -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath (Join-Path $STATE_DIR 'reapply.ps1') -Force -ErrorAction SilentlyContinue
  }

  function Write-StateFile([string]$name, [string]$value) { Set-Content -LiteralPath (Join-Path $STATE_DIR $name) -Value $value -Encoding UTF8 }
  function Read-StateFile([string]$name) {
    $p = Join-Path $STATE_DIR $name
    if (Test-Path -LiteralPath $p) { return ((Get-Content -LiteralPath $p | Select-Object -First 1) -as [string]) }
    return ''
  }

  # -- Install -----------------------------------------------------------------
  function Install-Mod {
    Write-Host "Spotify Cupertino $VERSION" -ForegroundColor White

    if (-not (Find-Spotify)) {
      if (Test-StoreSpotify) {
        warn 'You have the Microsoft Store version of Spotify. Spicetify only works with the version from spotify.com.'
        if (-not (ask 'Replace it with the version from spotify.com? (you will need to sign in again)' 'n')) {
          die 'Uninstall Spotify from the Microsoft Store (Settings > Apps), then run this again.'
        }
        step 'Removing the Microsoft Store version of Spotify'
        $r = Invoke-Program (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') @('-NoProfile', '-Command', "Get-AppxPackage -Name $STORE_PACKAGE | Remove-AppxPackage")
        if ($r.Code -ne 0) { die "Couldn't remove it: $($r.Output)" }
        ok 'Removed'
      } elseif (-not (ask "Spotify isn't installed. Install it now?" 'y')) {
        die 'Spotify is required.'
      }
      Install-Spotify
      if (-not (Find-Spotify)) { die 'Spotify still not found after installing.' }
    }
    $sv = Get-SpotifyVersion
    ok "Spotify $sv ($SPOTIFY_DIR)"
    $probe = Join-Path $SPOTIFY_DIR ('.sc-write-test-' + [Guid]::NewGuid().ToString('N'))
    try { [IO.File]::WriteAllText($probe, ''); Remove-Item -LiteralPath $probe -Force } catch { die "Spotify's files in $SPOTIFY_DIR aren't writable by you. Fix the folder's permissions, then run this again." }
    if (-not $sv.StartsWith($TESTED_SPOTIFY)) {
      note "Tuned on Spotify $TESTED_SPOTIFY. On $sv the layout still applies; a few spacing details may differ."
    }

    $wasRunning = Test-SpotifyRunning
    Confirm-Prefs

    $ctx.spicetify = Find-Spicetify
    if (-not $ctx.spicetify) { Install-Spicetify; $ctx.spicetify = Find-Spicetify; if (-not $ctx.spicetify) { die 'Spicetify still not found after installing.' } }
    ok "Spicetify $((spice -v).Output) ($($ctx.spicetify))"
    [void](spice config)   # creates the config on first run
    Set-Config spotify_path $SPOTIFY_DIR prefs_path $PREFS

    # Optional extras
    if ($null -eq $wantLyrics) { $wantLyrics = ask 'Add Spicy Lyrics (word-by-word lyrics)?' 'n' }
    if ($null -eq $wantMarketplace) { $wantMarketplace = ask 'Add the Spicetify Marketplace (more themes and extensions)?' 'n' }
    if ($null -eq $wantAdblock) { $wantAdblock = ask "Add adblock.js? (against Spotify's terms; at your own risk)" 'n' }

    $src = Get-Sources
    $sdir = Get-SpiceDir
    $themeDir = Join-Path $sdir "Themes\$THEME"
    $extDir = Join-Path $sdir 'Extensions'
    New-Item -ItemType Directory -Force -Path $STATE_DIR, $themeDir, $extDir | Out-Null

    # Remember what was there before, so --uninstall can put it back.
    if (-not (Test-Path -LiteralPath (Join-Path $STATE_DIR 'previous'))) {
      Set-Content -LiteralPath (Join-Path $STATE_DIR 'previous') -Encoding UTF8 -Value @(
        "theme=$(Get-CfgValue current_theme)", "scheme=$(Get-CfgValue color_scheme)", "inject_theme_js=$(Get-CfgValue inject_theme_js)")
    }

    step 'Installing the theme and extensions'
    foreach ($f in 'user.css', 'theme.js', 'color.ini') { Copy-Item -LiteralPath (Join-Path $src "theme\$f") -Destination $themeDir -Force }
    Set-Config current_theme $THEME color_scheme $SCHEME inject_css 1 inject_theme_js 1 replace_colors 1 experimental_features 1
    ok "Theme: $THEME"
    foreach ($e in $OUR_EXTENSIONS) { Copy-Item -LiteralPath (Join-Path $src "extensions\$e") -Destination (Join-Path $extDir $e) -Force; Add-Ext $e }
    ok "Extensions: $($OUR_EXTENSIONS -join ' ')"

    if ($wantLyrics) {
      $other = @(Get-List 'extensions' | Where-Object { $_ -match '(?i)spicy-lyrics' })
      if ($other.Count -gt 0 -and -not (Test-Ext 'spicy-lyrics.mjs')) {
        ok "Spicy Lyrics: already installed ($($other[0])), leaving it as is"
      } else {
        if (-not (Get-Download $SPICY_LYRICS_URL (Join-Path $extDir 'spicy-lyrics.mjs'))) { die "Couldn't download Spicy Lyrics." }
        Add-Ext 'spicy-lyrics.mjs'; ok 'Spicy Lyrics (Spikerko/spicy-lyrics; updates itself)'
      }
    }
    if ($wantAdblock) {
      if (-not (Get-Download $ADBLOCK_URL (Join-Path $extDir 'adblock.js'))) { die "Couldn't download adblock.js." }
      Add-Ext 'adblock.js'; ok 'adblock.js (rxri/spicetify-extensions)'
    }
    if ($wantMarketplace) {
      $appDir = Join-Path $sdir 'CustomApps\marketplace'
      if (Test-Path -LiteralPath $appDir) { ok 'Marketplace: already installed' }
      else {
        $tmp = New-TempDir
        $zip = Join-Path $tmp 'm.zip'
        if (-not (Get-Download 'https://github.com/spicetify/marketplace/releases/latest/download/marketplace.zip' $zip)) { die "Couldn't download the Marketplace." }
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
        New-Item -ItemType Directory -Force -Path (Join-Path $sdir 'CustomApps') | Out-Null
        Move-Item -LiteralPath (Join-Path $tmp 'marketplace-dist') -Destination $appDir
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
        ok 'Marketplace (spicetify/marketplace)'
      }
      if ((Get-List 'custom_apps') -notcontains 'marketplace') { Set-Config custom_apps marketplace }
    }

    step 'Applying to Spotify'
    Stop-Spotify
    if (-not (Invoke-ApplyMod)) { die "Spicetify couldn't apply the mod. An older Spicetify may not support this Spotify: run '$($ctx.spicetify) upgrade', then '$($ctx.spicetify) restore backup apply', and try again." }
    ok 'Applied'

    if ($blockUpdates) {
      if ((spice spotify-updates block).Code -eq 0) { ok "Spotify updates blocked (undo: $($ctx.spicetify) spotify-updates unblock)" } else { warn "Couldn't block updates." }
      Write-StateFile 'blocked-updates' '1'
    }
    Write-StateFile 'version' $VERSION
    Write-StateFile 'spotify-version' (Get-SpotifyVersion)
    Write-StateFile 'spicetify-path' $ctx.spicetify
    if ($autoReapply) { Install-Agent } else { Remove-Agent }

    if ($launch -or $wasRunning) { Start-Spotify; ok 'Spotify opened minimized' }
    Write-Host ''
    Write-Host 'Done.' -ForegroundColor Green -NoNewline
    Write-Host ' Spotify now looks like a Mac app. Pick a player style from your avatar menu > Player style.'
    note 'Check: install.ps1 --check   Remove: install.ps1 --uninstall'
  }

  # -- Check -------------------------------------------------------------------
  function Test-Mod {
    $ctx.failed = $false
    function check([string]$label, [bool]$pass) { if ($pass) { ok $label } else { bad $label; $ctx.failed = $true } }
    Write-Host "Spotify Cupertino $($VERSION): check" -ForegroundColor White
    $app = Find-Spotify
    $label = 'Spotify installed'; if ($app) { $label += " ($(Get-SpotifyVersion))" }
    check $label ([bool]$app)
    $ctx.spicetify = Find-Spicetify
    check 'Spicetify installed' ([bool]$ctx.spicetify)
    if ($ctx.spicetify -and $app) {
      $sdir = Get-SpiceDir
      $xpui = Join-Path $SPOTIFY_DIR 'Apps\xpui'
      $index = Join-Path $xpui 'index.html'
      $indexText = if (Test-Path -LiteralPath $index) { [IO.File]::ReadAllText($index) } else { '' }
      $themeJs = Join-Path $xpui 'extensions\theme.js'
      check "Theme selected ($THEME)" ((Get-CfgValue current_theme) -eq $THEME)
      check 'Theme files present' ((Test-Path -LiteralPath (Join-Path $sdir "Themes\$THEME\user.css")) -and (Test-Path -LiteralPath (Join-Path $sdir "Themes\$THEME\theme.js")))
      foreach ($e in $OUR_EXTENSIONS) { check "Extension enabled: $e" ((Test-Ext $e) -and (Test-Path -LiteralPath (Join-Path $sdir "Extensions\$e"))) }
      check 'Theme applied to Spotify' ((Test-Path -LiteralPath $themeJs) -and $indexText.Contains('extensions/theme.js') -and ([IO.File]::ReadAllText($themeJs)).Contains('gs-sidebar'))
      check 'Extensions applied to Spotify' ($indexText.Contains('extensions/spotify-perf.js'))
    }
    if (Get-ScheduledTask -TaskName $TASK_NAME -ErrorAction SilentlyContinue) {
      check 'Update helper scheduled' ((Get-ScheduledTask -TaskName $TASK_NAME).State -ne 'Disabled')
    } else { note 'Update helper: off' }
    if ($ctx.spicetify) { note "Extensions: $((Get-List 'extensions') -join ' ')" }
    if (-not $ctx.failed) { Write-Host 'All good.' -ForegroundColor Green }
    else { Write-Host 'Something is off; run the installer again.' -ForegroundColor Red }
  }

  # -- Uninstall ---------------------------------------------------------------
  function Uninstall-Mod {
    step 'Removing Spotify Cupertino'
    $app = Find-Spotify
    $ctx.spicetify = Find-Spicetify
    Remove-Agent; ok 'Update helper removed'
    if ($ctx.spicetify) {
      $sdir = Get-SpiceDir
      if (Read-StateFile 'blocked-updates') { [void](spice spotify-updates unblock); ok 'Spotify updates unblocked' }
      foreach ($e in $OUR_EXTENSIONS) { Remove-Ext $e; Remove-Item -LiteralPath (Join-Path $sdir "Extensions\$e") -Force -ErrorAction SilentlyContinue }
      Remove-Item -LiteralPath (Join-Path $sdir "Themes\$THEME") -Recurse -Force -ErrorAction SilentlyContinue
      $prevTheme = ''; $prevScheme = ''; $prevJs = ''
      $prevFile = Join-Path $STATE_DIR 'previous'
      if (Test-Path -LiteralPath $prevFile) {
        foreach ($line in Get-Content -LiteralPath $prevFile) {
          if ($line -match '^theme=(.*)$') { $prevTheme = $Matches[1] }
          elseif ($line -match '^scheme=(.*)$') { $prevScheme = $Matches[1] }
          elseif ($line -match '^inject_theme_js=(.*)$') { $prevJs = $Matches[1] }
        }
      }
      if (-not $prevJs) { $prevJs = '0' }
      if ($prevTheme -and $prevTheme -ne $THEME -and (Test-Path -LiteralPath (Join-Path $sdir "Themes\$prevTheme"))) {
        [void](spice config current_theme $prevTheme color_scheme $prevScheme inject_theme_js $prevJs)
        Stop-Spotify; [void](spice apply -n)
        ok "Restored your previous theme ($prevTheme)"
      } else {
        [void](spice config current_theme '' inject_theme_js 0)
        Stop-Spotify
        if ((Get-List 'extensions').Count -gt 0 -or (Get-List 'custom_apps').Count -gt 0) { [void](spice apply -n); ok 'Theme removed; your other extensions are still applied' }
        # -n: Spicetify's own restart would open Spotify in front; it reopens minimized below.
        else { [void](spice restore -n); ok 'Spotify restored to its original look' }
      }
      note 'Spicetify itself and any extras (Spicy Lyrics, Marketplace, adblock) were left installed.'
    }
    Remove-Item -LiteralPath $STATE_DIR -Recurse -Force -ErrorAction SilentlyContinue
    if ($app) { Start-Spotify; ok 'Spotify reopened minimized' }
  }

  function Show-Usage {
    Write-Host @"
Spotify Cupertino $($VERSION): a native-feeling, lighter Spotify for Windows.

Usage: install.ps1 [options]     (-Yes and --yes both work)

  (no options)          Install or update. Asks about optional extras if run in a terminal.
  --yes, -y             Don't ask anything; extras stay off unless their flag is given.
  --with-spicy-lyrics   Also install Spicy Lyrics (word-by-word lyrics, from Spikerko/spicy-lyrics).
  --with-marketplace    Also install the Spicetify Marketplace (browse more themes/extensions).
  --with-adblock        Also install adblock.js (from rxri/spicetify-extensions). Blocking ads
                        is against Spotify's terms of service; use at your own risk.
  --block-updates       Stop Spotify from updating itself (keeps the mod pinned).
  --no-auto-reapply     Don't add the scheduled task that re-applies the mod after Spotify updates.
  --no-launch           Don't open Spotify when done.
  --check               Verify the install and print a status report (exit code 1 if broken).
  --uninstall           Remove Spotify Cupertino and restore Spotify's own look.
  --version             Print the installer version.
  --help, -h            Show this help.
"@
  }

  try {
    if ($action -eq 'help') { Show-Usage | Out-Host; return 0 }
    if ([Environment]::OSVersion.Platform -ne 'Win32NT') { die 'This installer is for Windows. On a Mac, use install.sh.' }
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($admin -and $action -ne 'check') { die "Don't run this as administrator: Spotify and Spicetify are installed for your user only. Open PowerShell normally and run it again." }
    # Helpers report through the host, so stray pipeline output never mixes into the exit code.
    switch ($action) {
      'install' { Install-Mod | Out-Host; return 0 }
      'check' { Test-Mod | Out-Host; if ($ctx.failed) { return 1 }; return 0 }
      'uninstall' { Uninstall-Mod | Out-Host; return 0 }
      'reapply' {
        $ctx.spicetify = Find-Spicetify
        if (-not $ctx.spicetify) { die 'Spicetify not found' }
        if (Invoke-ApplyMod) { return 0 }; return 1
      }
    }
  } catch {
    $msg = $_.Exception.Message
    if ($msg.StartsWith('SC_DIE:')) { Write-Host 'Error: ' -ForegroundColor Red -NoNewline; Write-Host $msg.Substring(7) }
    else { Write-Host "Error: $msg" -ForegroundColor Red; Write-Host $_.ScriptStackTrace -ForegroundColor DarkGray }
    return 1
  }
}

$scCode = [int](@(Invoke-SpotifyCupertino @args) | Select-Object -Last 1)
# $LASTEXITCODE carries the result. Run from a file, also set the process exit code. Never exit
# when run through iex or [scriptblock]::Create ({}.File is empty there): that would close the
# user's PowerShell window or end the script that ran it.
$global:LASTEXITCODE = $scCode
if ({}.File -and $MyInvocation.InvocationName -ne '.') { exit $scCode }
