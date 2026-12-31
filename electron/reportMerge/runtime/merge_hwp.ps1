# HWP/HWPX 병합 (한글 COM). All In One Tools 수정본 이식.
# 인자: -PayloadPath <utf8 json>
# JSON: { "files": ["..."], "output": "...", "dll": "..." }
param(
  [Parameter(Mandatory = $true)]
  [string]$PayloadPath
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-JsonResult($obj) {
  $json = ($obj | ConvertTo-Json -Compress -Depth 5)
  [Console]::Out.WriteLine($json)
}

function Register-FilePathChecker([string]$dll) {
  if (-not $dll -or -not (Test-Path -LiteralPath $dll)) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $dll = Join-Path $scriptDir 'FilePathCheckerModule.dll'
  }
  if (-not (Test-Path -LiteralPath $dll)) { return }
  $paths = @(
    'HKCU:\Software\HNC\HwpAutomation\Modules',
    'HKCU:\Software\Hnc\HwpUserAction\Modules'
  )
  foreach ($regPath in $paths) {
    try {
      if (-not (Test-Path $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
      }
      Set-ItemProperty -Path $regPath -Name 'FilePathCheckerModule' -Value $dll -ErrorAction SilentlyContinue
      New-ItemProperty -Path $regPath -Name 'FilePathCheckerModule' -Value $dll -PropertyType String -Force -ErrorAction SilentlyContinue | Out-Null
    } catch {}
  }
}

function Open-HangulDocument($hwp, [string]$filePath) {
  $full = [System.IO.Path]::GetFullPath($filePath)
  $opts = 'lock:false;forceopen:true;suspendpassword:true;'

  try {
    $r = $hwp.Open($full, '', $opts)
    if ($r -eq $true) { return $true }
  } catch {}

  try {
    $r = $hwp.Open($full, 'HWP', $opts)
    if ($r -eq $true) { return $true }
  } catch {}

  try {
    $r = $hwp.Open($full, 'HWPX', $opts)
    if ($r -eq $true) { return $true }
  } catch {}

  try {
    $r = $hwp.Open($full)
    if ($r -eq $true) { return $true }
  } catch {}

  try {
    $hwp.HAction.GetDefault('FileOpen', $hwp.HParameterSet.HFileOpenSave.HSet)
    $hwp.HParameterSet.HFileOpenSave.filename = $full
    $r = $hwp.HAction.Execute('FileOpen', $hwp.HParameterSet.HFileOpenSave.HSet)
    if ($r -eq $true) { return $true }
  } catch {}

  # 일부 버전은 반환값이 비어도 문서가 열려 있음
  try {
    if ($hwp.XHwpDocuments.Count -gt 0) { return $true }
  } catch {}

  return $false
}

try {
  if (-not (Test-Path -LiteralPath $PayloadPath)) {
    throw "페이로드 파일이 없습니다: $PayloadPath"
  }
  $raw = [System.IO.File]::ReadAllText($PayloadPath, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) { throw '입력이 비어 있습니다.' }
  $payload = $raw | ConvertFrom-Json
  $files = @($payload.files)
  $output = [string]$payload.output
  $dll = [string]$payload.dll

  if ($files.Count -lt 1) { throw '병합할 파일이 없습니다.' }
  if ([string]::IsNullOrWhiteSpace($output)) { throw '출력 경로가 없습니다.' }

  $resolved = @()
  foreach ($f in $files) {
    if (-not (Test-Path -LiteralPath $f)) { throw "파일을 찾을 수 없습니다: $f" }
    $resolved += [System.IO.Path]::GetFullPath($f)
  }
  $files = $resolved
  $output = [System.IO.Path]::GetFullPath($output)

  Register-FilePathChecker $dll

  $hwp = $null
  try {
    $hwp = New-Object -ComObject HWPFrame.HwpObject
  } catch {
    throw "HANCOM_COM: 한글 자동화 객체를 만들지 못했습니다. 한컴 한글을 한 번 실행해 초기 설정을 완료했는지 확인해 주세요."
  }

  try {
    try { [void]$hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') } catch {}

    try {
      if ($hwp.XHwpWindows.Count -gt 0) {
        $hwp.XHwpWindows.Item(0).Visible = $false
      }
    } catch {
      try { $hwp.XHwpWindows.Active_XHwpWindow.Visible = $false } catch {}
    }

    $firstName = [System.IO.Path]::GetFileName($files[0])
    if (-not (Open-HangulDocument $hwp ([string]$files[0]))) {
      throw "문서를 열지 못했습니다: $firstName (암호 보호·다른 프로그램에서 사용 중·한글 보안 모듈을 확인해 주세요.)"
    }

    for ($i = 1; $i -lt $files.Count; $i++) {
      $next = [string]$files[$i]
      $nextName = [System.IO.Path]::GetFileName($next)

      try {
        $hwp.HAction.GetDefault('MoveDocEnd', $hwp.HParameterSet.HSelectionOpt.HSet)
        [void]$hwp.HAction.Execute('MoveDocEnd', $hwp.HParameterSet.HSelectionOpt.HSet)
      } catch {
        try { [void]$hwp.HAction.Run('MoveDocEnd') } catch {}
      }

      $hwp.HAction.GetDefault('InsertFile', $hwp.HParameterSet.HInsertFile.HSet)
      $hwp.HParameterSet.HInsertFile.filename = $next
      try { $hwp.HParameterSet.HInsertFile.KeepSection = 1 } catch {}
      try { $hwp.HParameterSet.HInsertFile.KeepCharshape = 1 } catch {}
      try { $hwp.HParameterSet.HInsertFile.KeepParashape = 1 } catch {}
      try { $hwp.HParameterSet.HInsertFile.KeepStyle = 1 } catch {}
      try { $hwp.HParameterSet.HInsertFile.FileOpenDialog = 0 } catch {}

      $ok = $false
      try {
        $ok = [bool]$hwp.HAction.Execute('InsertFile', $hwp.HParameterSet.HInsertFile.HSet)
      } catch {
        $ok = $false
      }
      if (-not $ok) {
        try {
          [void]$hwp.Insert($next)
          $ok = $true
        } catch {
          throw "삽입에 실패했습니다: $nextName"
        }
      }
    }

    $outDir = [System.IO.Path]::GetDirectoryName($output)
    if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
      [void][System.IO.Directory]::CreateDirectory($outDir)
    }
    if (Test-Path -LiteralPath $output) {
      Remove-Item -LiteralPath $output -Force
    }

    $ext = [System.IO.Path]::GetExtension($output).ToLowerInvariant()
    $format = if ($ext -eq '.hwp') { 'HWP' } else { 'HWPX' }
    $saved = $false
    try {
      $saved = [bool]$hwp.SaveAs($output, $format, 'lock:false')
    } catch {
      try { $saved = [bool]$hwp.SaveAs($output, $format, '') } catch {
        try { $saved = [bool]$hwp.SaveAs($output) } catch {
          throw "저장에 실패했습니다: $([System.IO.Path]::GetFileName($output))"
        }
      }
    }
    if (-not $saved -and -not (Test-Path -LiteralPath $output)) {
      throw "저장에 실패했습니다: $([System.IO.Path]::GetFileName($output))"
    }
    if (-not (Test-Path -LiteralPath $output) -or ((Get-Item -LiteralPath $output).Length -le 0)) {
      throw "저장 파일이 비어 있거나 만들어지지 않았습니다."
    }

    Write-JsonResult @{ ok = $true; output = $output }
  }
  finally {
    try { $hwp.Clear(1) } catch {}
    try { $hwp.Quit() } catch {}
    try {
      [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($hwp)
    } catch {}
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
  exit 0
}
catch {
  $msg = [string]$_.Exception.Message
  if ([string]::IsNullOrWhiteSpace($msg)) { $msg = [string]$_ }
  $msg = ($msg -replace "[\r\n]+", ' ').Trim()
  Write-JsonResult @{ ok = $false; error = $msg }
  exit 1
}
