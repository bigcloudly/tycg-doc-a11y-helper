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

function Test-IsReparsePoint([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  return $null -ne $item -and [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Stop-OwnedHelper([string]$Root = $InstallRoot, [ref]$Stopped) {
  $scriptPath = Join-Path $Root 'helper\start-helper.ps1'
  $scriptArgument = '(?:^|\s)(?:"{0}"|{0})(?=\s|$)' -f [regex]::Escape($scriptPath)
  $currentSession = (Get-Process -Id $PID).SessionId
  $ownedProcesses = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
    $_.SessionId -eq $currentSession -and $_.CommandLine -match $scriptArgument
  }
  foreach ($process in $ownedProcesses) {
    $running = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if (!$running) { continue }
    Stop-Process -InputObject $running -ErrorAction Stop
    if ($Stopped) { $Stopped.Value = $true }
    if (!$running.WaitForExit(5000)) { throw "助手行程未能及時停止：$Root" }
  }
}

function Test-InstallMarker([string]$Path, [string]$Expected) {
  if ((Test-IsReparsePoint $Path) -or !(Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  $content = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
  return $null -ne $content -and $content.Trim() -ceq $Expected
}

function Test-LegacyInstall {
  if ($legacyRoot.TrimEnd('\') -eq $InstallRoot.TrimEnd('\') -or (Test-IsReparsePoint $legacyRoot)) { return $false }
  return Test-InstallMarker (Join-Path $legacyRoot '.qingxi-install') 'QingxiDocumentHelper'
}

function Remove-Shortcut([string]$Path) {
  if (Test-IsReparsePoint $Path) { Write-Warning "略過重新分析點：$Path"; return }
  if (Test-Path -LiteralPath $Path -PathType Leaf) { Remove-Item -LiteralPath $Path -Force }
}

function Remove-Menu([string]$Path) {
  if (Test-IsReparsePoint $Path) { Write-Warning "略過重新分析點：$Path"; return }
  if (!(Test-Path -LiteralPath $Path -PathType Container)) { return }
  foreach ($name in @('啟動轉檔助手.lnk','重新啟動轉檔助手.lnk','移除本機轉檔助手.lnk','啟動助手.lnk','重新啟動助手.lnk','移除助手.lnk')) {
    Remove-Shortcut (Join-Path $Path $name)
  }
  if (!(Get-ChildItem -LiteralPath $Path -Force) -and !(Test-IsReparsePoint $Path)) {
    [IO.Directory]::Delete($Path, $false)
  }
}

function Remove-LegacyInstall {
  if (!(Test-LegacyInstall)) { return }
  try {
    Remove-Shortcut (Join-Path ([Environment]::GetFolderPath('Startup')) 'QingxiDocumentHelper.lnk')
    Remove-Menu (Join-Path ([Environment]::GetFolderPath('Programs')) '公文助手')
    if (Test-LegacyInstall) { Remove-Item -LiteralPath $legacyRoot -Recurse -Force }
  } catch {
    Write-Warning "舊版清理失敗：$($_.Exception.Message)"
  }
}

function Copy-Component([string]$Name) {
  $componentRoot = Join-Path $sourceRoot $Name
  $componentDest = Join-Path $InstallRoot $Name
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

function Start-Helper([string]$Root = $InstallRoot) {
  $python = Join-Path $Root 'runtime\python.exe'
  & $python -c 'import pypdf'
  if ($LASTEXITCODE -ne 0) { throw 'PDF 元件缺失，請確認 ZIP 已完整解壓縮後重新安裝。' }
  try {
    $ping = Invoke-RestMethod "http://127.0.0.1:$Port/ping" -Method Post -TimeoutSec 2
    if ($ping.ok -and $ping.status -eq 'ready') { return }
  } catch {}
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f (Join-Path $Root 'helper\start-helper.ps1')),'-Port', $Port)
  for ($attempt = 0; $attempt -lt 24; $attempt++) {
    Start-Sleep -Milliseconds 250
    try {
      $ping = Invoke-RestMethod "http://127.0.0.1:$Port/ping" -Method Post -TimeoutSec 1
      if ($ping.ok -and $ping.status -eq 'ready') { return }
    } catch {}
  }
  throw '本機轉檔助手啟動失敗，請查看 helper\helper.log。'
}

function New-Shortcut($Path, $Mode) {
  if (Test-IsReparsePoint $Path) { throw "無法覆寫重新分析點：$Path" }
  $shell = New-Object -ComObject WScript.Shell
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
  if (Test-IsReparsePoint $InstallRoot) { throw "無法移除重新分析點：$InstallRoot" }
  Stop-OwnedHelper
  if (Test-LegacyInstall) {
    Stop-OwnedHelper $legacyRoot
    Remove-LegacyInstall
  }
  Remove-Shortcut $startupLink
  Remove-Menu $menuRoot
  if (!(Test-IsReparsePoint $InstallRoot) -and (Test-InstallMarker $marker 'GuangmingDocumentHelper')) {
    Remove-Item -LiteralPath $InstallRoot -Recurse -Force
  }
  Write-Host '已移除本機轉檔助手（商店版瀏覽器外掛不受影響）。' -ForegroundColor Green
  exit 0
}

Write-Host '[1/4] 檢查解壓縮完整性' -ForegroundColor Cyan
foreach ($req in @('helper\start-helper.ps1','helper\attachment-title.py','helper\convert-office.py','helper\merge-pdfs.py','helper\ocr-image.ps1','runtime\python.exe','converter\program\soffice.exe')) {
  if (!(Test-Path -LiteralPath (Join-Path $sourceRoot $req) -PathType Leaf)) {
    throw "缺少必要檔案 $req，請先將 ZIP 完整解壓縮後再執行「安裝本機轉檔助手.cmd」。"
  }
}

if ((Test-IsReparsePoint $InstallRoot) -or (Test-IsReparsePoint $marker) -or (Test-IsReparsePoint $menuRoot)) {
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
