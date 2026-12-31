param(
  [ValidateSet('Install','Start','Restart','Uninstall')][string]$Action = 'Install',
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'GuangmingDocumentHelper'),
  [int]$Port = 17630
)
$ErrorActionPreference = 'Stop'
trap {
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.MessageBox]::Show($_.Exception.Message, '公文小助手・本機轉檔助手：操作未完成') | Out-Null
  Write-Error $_ -ErrorAction Continue
  exit 1
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$sourceRoot = Split-Path $PSScriptRoot -Parent
$marker = Join-Path $InstallRoot '.guangming-install'
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'GuangmingDocumentHelper.lnk'
$menuRoot = Join-Path ([Environment]::GetFolderPath('Programs')) '公文小助手'

$legacyRoot = Join-Path $env:LOCALAPPDATA 'QingxiDocumentHelper'

function Test-HasReparsePointInPath([string]$Path) {
  $current = [IO.Path]::GetFullPath($Path)
  $paths = New-Object 'System.Collections.Generic.Stack[string]'
  while ($current) {
    $paths.Push($current)
    $current = [IO.Path]::GetDirectoryName($current)
  }
  foreach ($entry in $paths) {
    try {
      $item = Get-Item -LiteralPath $entry -Force -ErrorAction Stop
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $true }
    } catch [Management.Automation.ItemNotFoundException] { return $false }
  }
  return $false
}

function Test-TreeHasReparsePoint([string]$Root) {
  if (!(Test-Path -LiteralPath $Root -PathType Container)) { return $false }
  foreach ($item in (Get-ChildItem -LiteralPath $Root -Recurse -Force)) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $true }
  }
  return $false
}

function Get-OwnedHelper([string]$Root) {
  $scriptPath = Join-Path $Root 'helper\start-helper.ps1'
  $scriptArgument = '(?:^|\s)(?:"{0}"|{0})(?=\s|$)' -f [regex]::Escape($scriptPath)
  $currentSession = (Get-Process -Id $PID).SessionId
  $ownedProcesses = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
    $_.SessionId -eq $currentSession -and $_.CommandLine -match $scriptArgument
  }
  return $ownedProcesses
}

function Test-OwnedHelperRunning([string]$Root) {
  return [bool](Get-OwnedHelper $Root)
}

function Stop-OwnedHelper([string]$Root = $InstallRoot, [ref]$Stopped) {
  foreach ($process in (Get-OwnedHelper $Root)) {
    $running = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if (!$running) { continue }
    Stop-Process -InputObject $running -ErrorAction Stop
    if ($Stopped) { $Stopped.Value = $true }
    if (!$running.WaitForExit(5000)) { throw "助手行程未能及時停止：$Root" }
  }
}

function Test-InstallMarker([string]$Path, [string]$Expected) {
  if ((Test-HasReparsePointInPath $Path) -or !(Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  $content = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
  return $null -ne $content -and $content.Trim() -ceq $Expected
}

function Test-LegacyInstall {
  if ($legacyRoot.TrimEnd('\') -eq $InstallRoot.TrimEnd('\') -or (Test-HasReparsePointInPath $legacyRoot)) { return $false }
  return Test-InstallMarker (Join-Path $legacyRoot '.qingxi-install') 'QingxiDocumentHelper'
}

function Test-OwnedShortcut([string]$ShortcutPath, [string]$OwnerRoot) {
  if (Test-HasReparsePointInPath $ShortcutPath) { return $false }
  try {
    $shell = New-Object -ComObject WScript.Shell
    $arguments = $shell.CreateShortcut($ShortcutPath).Arguments
    $scripts = @('installer\install-converter.ps1')
    if ($OwnerRoot -eq $legacyRoot) { $scripts += @('installer\manage.ps1','manage.ps1') }
    foreach ($script in $scripts) {
      $target = [regex]::Escape((Join-Path $OwnerRoot $script))
      if ($arguments -match ('(?:^|\s)-File\s+(?:"{0}"|{0})(?=\s|$)' -f $target)) { return $true }
    }
  } catch {}
  return $false
}

function Remove-Shortcut([string]$Path, [string]$OwnerRoot = $InstallRoot) {
  if (Test-HasReparsePointInPath $Path) { Write-Warning "略過重新分析點：$Path"; return }
  if (!(Test-Path -LiteralPath $Path)) { return }
  if (!(Test-OwnedShortcut $Path $OwnerRoot)) { Write-Warning "保留非本安裝器捷徑：$Path"; return }
  Remove-Item -LiteralPath $Path -Force
}

function Remove-Menu([string]$Path, [string]$OwnerRoot = $InstallRoot) {
  if (Test-HasReparsePointInPath $Path) { Write-Warning "略過重新分析點：$Path"; return }
  if (!(Test-Path -LiteralPath $Path -PathType Container)) { return }
  foreach ($name in @('啟動轉檔助手.lnk','重新啟動轉檔助手.lnk','移除本機轉檔助手.lnk','啟動助手.lnk','重新啟動助手.lnk','移除助手.lnk')) {
    Remove-Shortcut (Join-Path $Path $name) $OwnerRoot
  }
  if (!(Get-ChildItem -LiteralPath $Path -Force) -and !(Test-HasReparsePointInPath $Path)) {
    [IO.Directory]::Delete($Path, $false)
  }
}

function Remove-Components([string]$Root, [string]$MarkerPath, [string]$Expected) {
  if (!(Test-InstallMarker $MarkerPath $Expected)) { return }
  foreach ($name in @('helper','installer','runtime','converter')) {
    $path = Join-Path $Root $name
    if ((Test-HasReparsePointInPath $path) -or (Test-TreeHasReparsePoint $path)) {
      Write-Warning "略過含重新分析點的元件：$path"
      continue
    }
    if (Test-Path -LiteralPath $path -PathType Container) {
      Remove-Item -LiteralPath $path -Recurse -Force
    }
  }
  if (!(Test-InstallMarker $MarkerPath $Expected)) { return }
  Remove-Item -LiteralPath $MarkerPath -Force
  if (!(Test-HasReparsePointInPath $Root) -and !(Get-ChildItem -LiteralPath $Root -Force)) {
    [IO.Directory]::Delete($Root, $false)
  }
}

function Remove-LegacyInstall {
  if (!(Test-LegacyInstall)) { return }
  try {
    Remove-Shortcut (Join-Path ([Environment]::GetFolderPath('Startup')) 'QingxiDocumentHelper.lnk') $legacyRoot
    Remove-Menu (Join-Path ([Environment]::GetFolderPath('Programs')) '公文助手') $legacyRoot
    Remove-Components $legacyRoot (Join-Path $legacyRoot '.qingxi-install') 'QingxiDocumentHelper'
  } catch {
    Write-Warning "舊版清理失敗：$($_.Exception.Message)"
  }
}

function Copy-Component([string]$Name) {
  $componentRoot = Join-Path $sourceRoot $Name
  $componentDest = Join-Path $InstallRoot $Name
  foreach ($path in @($componentRoot, $componentDest)) {
    if ((Test-HasReparsePointInPath $path) -or (Test-TreeHasReparsePoint $path)) {
      throw "元件含重新分析點：$path"
    }
  }
  New-Item -ItemType Directory -Path $componentDest -Force | Out-Null
  $files = @(Get-ChildItem -LiteralPath $componentRoot -File -Recurse -Force)
  $lastReport = [DateTime]::MinValue
  for ($i = 0; $i -lt $files.Count; $i++) {
    $file = $files[$i]
    $rel = $file.FullName.Substring($componentRoot.Length).TrimStart('\')
    $dest = Join-Path $componentDest $rel
    New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force | Out-Null
    if (([DateTime]::Now - $lastReport).TotalSeconds -ge 1 -or $i -eq 0) {
      Write-Host ("  {0}：{1}%（{2}/{3}）" -f $Name, [int]($i * 100 / [Math]::Max(1, $files.Count)), $i, $files.Count)
      $lastReport = [DateTime]::Now
    }
    Copy-Item -LiteralPath $file.FullName -Destination $dest -Force
  }
  Write-Host ("  {0}：100%（{1} 個檔案）" -f $Name, $files.Count)
}

function Get-VerifiedListeners([string]$Root) {
  $listeners = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique)
  if (!$listeners.Count) { return @() }

  $owned = @{}
  foreach ($helper in (Get-OwnedHelper $Root)) {
    $owned[$helper.ProcessId] = $helper.CreationDate
  }
  $processes = @{}
  foreach ($process in (Get-CimInstance Win32_Process)) {
    $processes[$process.ProcessId] = $process
  }
  $verified = foreach ($listener in $listeners) {
    $current = $listener
    $p = $processes[$listener]
    while (!$owned.ContainsKey($current) -or $owned[$current] -ne $processes[$current].CreationDate) {
      $child = $processes[$current]
      $parent = if ($child) { $processes[$child.ParentProcessId] }
      if (!$parent -or $parent.CreationDate -ge $child.CreationDate) {
        throw "連接埠 $Port 已被其他程式佔用，請先關閉佔用程式後再試。"
      }
      $current = $parent.ProcessId
    }
    "$($p.ProcessId):$($p.CreationDate.Ticks)"
  }
  return $verified | Sort-Object
}

function Test-HelperReady([string]$Root, [int]$Timeout) {
  $before = @(Get-VerifiedListeners $Root)
  if (!$before.Count) { return $false }

  try {
    $ping = Invoke-RestMethod "http://127.0.0.1:$Port/ping" -Method Post -TimeoutSec $Timeout
  } catch {
    return $false
  }
  if (!($ping.ok -and $ping.status -eq 'ready')) { return $false }
  $after = @(Get-VerifiedListeners $Root)
  return $after.Count -gt 0 -and ($before -join ',') -eq ($after -join ',')
}

function Start-Helper([string]$Root = $InstallRoot) {
  if (Test-HelperReady $Root 2) { return }
  $python = Join-Path $Root 'runtime\python.exe'
  & $python -c 'import pypdf'
  if ($LASTEXITCODE -ne 0) { throw 'PDF 元件缺失，請確認 ZIP 已完整解壓縮後重新安裝。' }
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f (Join-Path $Root 'helper\start-helper.ps1')),'-Port', $Port)
  for ($attempt = 0; $attempt -lt 24; $attempt++) {
    Start-Sleep -Milliseconds 250
    if (Test-HelperReady $Root 1) { return }
  }
  throw '本機轉檔助手啟動失敗，請查看 helper\helper.log。'
}

function New-Shortcut($Path, $Mode) {
  if (Test-HasReparsePointInPath $Path) { throw "無法覆寫重新分析點：$Path" }
  $shell = New-Object -ComObject WScript.Shell
  if ((Test-Path -LiteralPath $Path) -and !(Test-OwnedShortcut $Path $InstallRoot)) {
    throw "捷徑名稱衝突，拒絕覆寫：$Path"
  }
  $link = $shell.CreateShortcut($Path)
  $link.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $link.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $InstallRoot 'installer\install-converter.ps1') + '" -Action ' + $Mode
  $link.WorkingDirectory = $InstallRoot
  $link.WindowStyle = 7
  $link.Save()
}

if ($Action -eq 'Start') { Start-Helper; Write-Host '本機轉檔助手已啟動。' -ForegroundColor Green; exit 0 }
if ($Action -eq 'Restart') { Stop-OwnedHelper; Start-Helper; Write-Host '本機轉檔助手已重新啟動。' -ForegroundColor Green; exit 0 }
if ($Action -eq 'Uninstall') {
  if (!(Test-InstallMarker $marker 'GuangmingDocumentHelper')) {
    Write-Warning '安裝標記無效，已停止解除安裝。'
    exit 1
  }
  Stop-OwnedHelper
  if (Test-LegacyInstall) {
    Stop-OwnedHelper $legacyRoot
    Remove-LegacyInstall
  }
  Remove-Shortcut $startupLink
  Remove-Menu $menuRoot
  Remove-Components $InstallRoot $marker 'GuangmingDocumentHelper'
  Write-Host '已移除本機轉檔助手（商店版瀏覽器外掛不受影響）。' -ForegroundColor Green
  exit 0
}

Write-Host '[1/4] 檢查解壓縮完整性' -ForegroundColor Cyan
foreach ($req in @('helper\start-helper.ps1','helper\attachment-title.py','helper\convert-office.py','helper\merge-pdfs.py','helper\ocr-image.ps1','runtime\python.exe','converter\program\soffice.exe')) {
  if (!(Test-Path -LiteralPath (Join-Path $sourceRoot $req) -PathType Leaf)) {
    throw "缺少必要檔案 $req，請先將 ZIP 完整解壓縮後再執行「安裝本機轉檔助手.cmd」。"
  }
}

if ((Test-HasReparsePointInPath $InstallRoot) -or (Test-HasReparsePointInPath $marker) -or (Test-HasReparsePointInPath $menuRoot)) {
  throw '安裝目錄、標記或開始功能表為重新分析點，已停止安裝。'
}
if ((Test-Path -LiteralPath $InstallRoot -PathType Container) -and
    (Get-ChildItem -LiteralPath $InstallRoot -Force) -and
    !(Test-InstallMarker $marker 'GuangmingDocumentHelper')) {
  throw "安裝目錄非空且缺少有效的 .guangming-install 標記，拒絕接管：$InstallRoot"
}
$upgrade = Test-LegacyInstall
Write-Host '[2/4] 複製轉檔元件（約需 20–40 秒）' -ForegroundColor Cyan
Stop-OwnedHelper
New-Item -ItemType Directory -Path $InstallRoot -Force | Out-Null
'GuangmingDocumentHelper' | Set-Content -LiteralPath $marker -Encoding ASCII
foreach ($part in @('helper','installer','runtime','converter')) {
  Copy-Component $part
}

Write-Host '[3/4] 建立開機自動啟動與開始功能表捷徑' -ForegroundColor Cyan
New-Item -ItemType Directory -Path $menuRoot -Force | Out-Null
New-Shortcut $startupLink 'Start'
New-Shortcut (Join-Path $menuRoot '啟動轉檔助手.lnk') 'Start'
New-Shortcut (Join-Path $menuRoot '重新啟動轉檔助手.lnk') 'Restart'
New-Shortcut (Join-Path $menuRoot '移除本機轉檔助手.lnk') 'Uninstall'

Write-Host '[4/4] 啟動本機轉檔助手並驗證連線' -ForegroundColor Cyan
$legacyStopped = $false
try {
  if ($upgrade -and (Test-LegacyInstall)) {
    Stop-OwnedHelper $legacyRoot ([ref]$legacyStopped)
  }
  Start-Helper
} catch {
  if ($legacyStopped) {
    try {
      Stop-OwnedHelper $InstallRoot
      if (Test-LegacyInstall) { Start-Helper $legacyRoot }
    } catch {
      Write-Warning "舊版重新啟動失敗：$($_.Exception.Message)"
    }
  }
  throw
}
if ($upgrade) { Remove-LegacyInstall }

Write-Host ''
Write-Host '======================================================' -ForegroundColor Green
Write-Host '本機轉檔助手安裝完成！' -ForegroundColor Green
Write-Host '請直接回 Chrome 使用已從商店安裝的「公文小助手」，' -ForegroundColor Green
Write-Host '按「一鍵下載」時將自動將 Word／Excel 轉為 ODF 與 PDF。' -ForegroundColor Green
Write-Host '（不需手動載入未封裝擴充功能）' -ForegroundColor Green
Write-Host '======================================================' -ForegroundColor Green
