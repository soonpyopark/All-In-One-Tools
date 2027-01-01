param(
    [Parameter(Mandatory=$true)][string]$DataDir,
    [Parameter(Mandatory=$true)][string]$SourceId
)
$ErrorActionPreference = 'Stop'
$script:OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$DataBase = [IO.Path]::GetFullPath($DataDir)
$SourcePath = Join-Path $DataBase 'dge_sources.json'
$MetaPath = Join-Path $DataBase 'dge_meta.json'
$ContactsPath = Join-Path $DataBase 'dge_contacts.json'
$ContactsBackupPath = Join-Path $DataBase 'dge_contacts.backup.json'
$script:CdpSocket = $null
$script:CdpId = 0
$script:CdpMethod = ''
function Expand-Items($Value) {
    if ($null -eq $Value) { return }
    foreach ($item in $Value) { Write-Output $item }
}

function ConvertFrom-JsonItems([string]$Json) {
    $parsed = $Json | ConvertFrom-Json
    Expand-Items $parsed
}

function Get-AutoStartCommand {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($AutoStartKeyPath, $false)
    if (-not $key) { return '' }
    try {
        return [string]$key.GetValue($AutoStartValueName, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    } finally {
        $key.Dispose()
    }
}

function Get-AutoStartExpectedCommand {
    if (-not $ExecutablePath) { return '' }
    return '"' + $ExecutablePath + '" --autostart'
}

function Test-AutoStartEnabled {
    $expected = Get-AutoStartExpectedCommand
    if (-not $expected) { return $false }
    return [string]::Equals((Get-AutoStartCommand), $expected, [StringComparison]::OrdinalIgnoreCase)
}

function Set-AutoStart([bool]$Enabled) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($AutoStartKeyPath)
    if (-not $key) { throw 'Windows 자동 실행 설정을 열지 못했습니다.' }
    try {
        if ($Enabled) {
            if (-not $ExecutablePath -or -not (Test-Path -LiteralPath $ExecutablePath -PathType Leaf)) {
                throw '포터블 실행 파일 경로를 확인하지 못했습니다.'
            }
            $key.SetValue($AutoStartValueName, (Get-AutoStartExpectedCommand), [Microsoft.Win32.RegistryValueKind]::String)
        } else {
            $key.DeleteValue($AutoStartValueName, $false)
        }
    } finally {
        $key.Dispose()
    }
}

function Send-Cdp($Method, $Params = @{}) {
    $script:CdpMethod = $Method
    $script:CdpId++
    $id = $script:CdpId
    $message = @{ id = $id; method = $Method; params = $Params } | ConvertTo-Json -Depth 20 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($message)
    $segment = [ArraySegment[byte]]::new($bytes)
    $script:CdpSocket.SendAsync($segment, [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    while ($true) {
        $buffer = New-Object byte[] 65536
        $stream = New-Object IO.MemoryStream
        do {
            $part = [ArraySegment[byte]]::new($buffer)
            $received = $script:CdpSocket.ReceiveAsync($part, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
            if ($received.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'Edge 브라우저 연결이 종료되었습니다.' }
            $stream.Write($buffer, 0, $received.Count)
        } while (-not $received.EndOfMessage)
        $response = [Text.Encoding]::UTF8.GetString($stream.ToArray()) | ConvertFrom-Json
        $stream.Dispose()
        if ($response.id -eq $id) {
            if ($response.error) { throw $response.error.message }
            return $response.result
        }
    }
}

function Invoke-PageScript([string]$Expression) {
    $result = Send-Cdp 'Runtime.evaluate' @{ expression = $Expression; returnByValue = $true; awaitPromise = $true }
    if ($result.exceptionDetails) { throw '업무분장 페이지 스크립트 처리 중 오류가 발생했습니다.' }
    return $result.result.value
}

function Get-SourceConfigs {
    if (-not (Test-Path -LiteralPath $SourcePath)) { throw '기관 목록 파일(dge_sources.json)을 찾지 못했습니다.' }
    $json = [IO.File]::ReadAllText($SourcePath, [Text.Encoding]::UTF8)
    return @(ConvertFrom-JsonItems $json)
}

function Get-EdgePageRows {
    param([string]$OnlyId = '')
    $script:CdpMethod = ''
    $Profile = Join-Path $env:TEMP ('dge-phone-book-edge-' + [Guid]::NewGuid().ToString('N'))
    $edgeProcess = $null
    try {
    $edge = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if (-not $edge) { throw 'Microsoft Edge를 찾지 못했습니다.' }
    New-Item -ItemType Directory -Force -Path $Profile | Out-Null
    $activeFile = Join-Path $Profile 'DevToolsActivePort'
    Remove-Item -LiteralPath $activeFile -Force -ErrorAction SilentlyContinue
    $pageConfigs = @(Get-SourceConfigs)
    if ($OnlyId) { $pageConfigs = @($pageConfigs | Where-Object { $_.id -eq $OnlyId }) }
    if (-not $pageConfigs.Count) { throw '갱신할 기관을 찾지 못했습니다.' }
    $firstPageUrl = [string]$pageConfigs[0].url
    $args = '--disable-gpu --disable-extensions --no-first-run --no-default-browser-check --disable-features=Translate --remote-debugging-port=0 --user-data-dir="' + $Profile + '" about:blank'
    $edgeProcess = Start-Process -FilePath $edge -ArgumentList $args -WindowStyle Normal -PassThru
    $port = $null
    for ($i = 0; $i -lt 100; $i++) {
        if (Test-Path $activeFile) { $port = (Get-Content -LiteralPath $activeFile -TotalCount 1); if ($port) { break } }
        Start-Sleep -Milliseconds 300
    }
    if (-not $port) { throw 'Edge 브라우저가 시작되지 않았거나 응답하지 않습니다.' }
    $target = $null
    for ($i = 0; $i -lt 50 -and -not $target; $i++) {
        try {
            $newTargetUrl = "http://127.0.0.1:$port/json/new?" + [Uri]::EscapeDataString($firstPageUrl)
            $createdTarget = Invoke-RestMethod -Method Put -Uri $newTargetUrl -TimeoutSec 3
            if ($createdTarget.type -eq 'page' -and -not [string]::IsNullOrWhiteSpace([string]$createdTarget.webSocketDebuggerUrl)) {
                $target = $createdTarget
            }
        } catch {}
        if (-not $target) { Start-Sleep -Milliseconds 300 }
    }
    if (-not $target) { throw 'Edge에서 교육청 홈페이지 탭을 생성하지 못했습니다.' }
    $webSocketUrl = [string]@($target.webSocketDebuggerUrl)[0]
    if ([string]::IsNullOrWhiteSpace($webSocketUrl)) { throw 'Edge 브라우저 연결 주소를 확인하지 못했습니다.' }
    $script:CdpSocket = [Net.WebSockets.ClientWebSocket]::new()
    $script:CdpSocket.ConnectAsync([Uri]::new($webSocketUrl), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        Send-Cdp 'Page.enable' | Out-Null
        Send-Cdp 'Runtime.enable' | Out-Null
        $extract = @'
(()=>{
 const config=__SOURCE__, agency=config.agency, sourceId=config.id, supportOffice=agency.includes('교육지원청')||!/\/main\//.test(config.url), defaultAreaCode=/\/dggwe\//.test(config.url)?'054':'053';
 const phoneInfo=value=>{const raw=((value||'').match(/(?:0\d{1,2}[-)]\s*)?\d{3,4}-\d{4}/)||[])[0]||'';if(!raw)return null;let normalized=raw.replace(/\)\s*/,'-').replace(/\s/g,'');if(!/^0\d/.test(normalized))normalized=defaultAreaCode+'-'+normalized;return {raw,normalized}};
 const cellText=cell=>{
  const clone=cell.cloneNode(true);
  clone.querySelectorAll('br').forEach(node=>node.replaceWith('\n'));
  clone.querySelectorAll('li').forEach(node=>{node.insertBefore(document.createTextNode('\n◦ '),node.firstChild);node.append(document.createTextNode('\n'))});
  return clone.textContent.replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ').replace(/\n[ \t]+/g,'\n').replace(/\n{2,}/g,'\n').trim();
 };
  const root=document.querySelector('#cntntsView')||document.querySelector('#contents')||document.querySelector('#container')||document.body;
 const depts=[...document.querySelectorAll('#deptNm option')].map(o=>o.textContent.trim()).filter(x=>x&&x!=='부서 선택');
 const heads=[...root.querySelectorAll('h2,h3,h4,h5')], out=[];
  const workTables=[...root.querySelectorAll('table')].filter(table=>/(담\s*당\s*업\s*무|분\s*장\s*업\s*무|업무\s*분장표|전\s*화\s*번\s*호|전\s*화|성\s*명)/.test(table.innerText)&&/\d{3}-\d{4}/.test(table.innerText));
  for(const table of workTables){
  const wrap=table.parentElement, prev=wrap.previousElementSibling, heading=prev?.innerText?.trim()||'';
  const headerCells=[...table.rows].map(row=>[...row.cells].map(cell=>cell.innerText.trim())).find(cells=>cells.some(value=>/담\s*당\s*업\s*무|분\s*장\s*업\s*무|업\s*무\s*내\s*용/.test(value))&&cells.some(value=>/전\s*화|성\s*명/.test(value)))||[];
  const titleColumn=headerCells.findIndex(value=>/직\s*위|직\s*급/.test(value)), personColumn=headerCells.findIndex(value=>/성\s*명|이름/.test(value)), workColumn=headerCells.findIndex(value=>/담\s*당\s*업\s*무|분\s*장\s*업\s*무|업\s*무\s*내\s*용/.test(value)), phoneColumn=headerCells.findIndex(value=>/전\s*화/.test(value));
  const mappedStaff=personColumn>=0&&workColumn>=0, mappedAnonymous=personColumn<0&&titleColumn>=0&&workColumn>=0&&phoneColumn>=0, compactSupport=headerCells.length===2&&workColumn===0&&phoneColumn===1;
  const priorHeads=heads.filter(h=>h.compareDocumentPosition(table)&4); let dept='';
  for(let i=priorHeads.length-1;i>=0;i--)if(depts.includes(priorHeads[i].innerText.trim())){dept=priorHeads[i].innerText.trim();break}
  let group=heading.replace(/\s*\([^)]*층\)\s*/g,'').trim();
  if((!group||group.length>80||/모바일환경|좌우로 이동/.test(group))&&priorHeads.length)group=priorHeads[priorHeads.length-1].innerText.trim();
  if(supportOffice){
   group=group.replace(/\s*[-–]\s*담당업무\s*전화번호.*$/,'').replace(/담당업무\s*전화번호.*$/,'').trim();
   if(!dept)for(let i=priorHeads.length-1;i>=0;i--){const candidate=priorHeads[i].innerText.trim();if(candidate!==group&&/(과|센터|팀)$/.test(candidate)&&!/(담당|과장)$/.test(candidate)){dept=candidate;break}}
  }else if(group.length>80||/직위\s*[（(]급|성명\s*[（(]전화번호|담당업무/.test(group))group='';
  if(/edu\.deti\.or\.kr/.test(config.url)&&(!group||group.length>50||/모바일환경|좌우로 이동/.test(group)))group=config.label||agency;
  let pendingTitle='',pendingName='';
  for(const tr of [...table.rows]){
   const c=[...tr.cells].map(cellText); if(c.length<2)continue;
   if(/직위\s*[（(]급|성명\s*[（(]전화번호|담당업무/.test(c[0])||/성명\s*[（(]전화번호/.test(c[1]))continue;
    if(compactSupport){
     const info=phoneInfo(c[1]);
     if(!info)continue;
     out.push({a:agency,sid:sourceId,d:dept||group||config.label||agency,g:group||dept||config.label||agency,t:group||dept||config.label||agency,n:'',p:info.normalized,w:c[0]});
   }else if(mappedAnonymous){
     const offset=Math.max(0,headerCells.length-c.length), valueAt=index=>index<0?'':(c[Math.max(0,index-offset)]||''), info=phoneInfo(valueAt(phoneColumn));
     if(!info)continue;
     const isLibrary=/library\.daegu\.go\.kr/.test(config.url), title=valueAt(titleColumn).replace(/\s*F\)?\s*(?:0\d{1,2}[-)]?)?\d{3,4}-\d{4}.*$/i,'').replace(/\s+/g,' ').trim(), work=valueAt(workColumn);
     const rowDept=isLibrary&&/과$/.test(group)?group:(dept||config.label||agency), rowGroup=isLibrary?(title||group):(group||dept||config.label||agency);
     out.push({a:agency,sid:sourceId,d:rowDept,g:rowGroup,t:title||group||dept||config.label||agency,n:'',p:info.normalized,w:work});
   }else if(mappedStaff){
     const offset=Math.max(0,headerCells.length-c.length), valueAt=index=>index<0?'':(c[Math.max(0,index-offset)]||'');
     const phoneText=phoneColumn>=0?valueAt(phoneColumn):valueAt(personColumn), info=phoneInfo(phoneText);
     if(!info)continue;
     const title=valueAt(titleColumn).replace(/\s+/g,' ').trim()||pendingTitle, name=valueAt(personColumn).replace(info.raw,'').replace(/\s+/g,' ').trim()||pendingName, work=valueAt(workColumn);
     out.push({a:agency,sid:sourceId,d:dept||config.label||agency,g:group||dept||config.label||agency,t:title||group||dept||config.label||agency,n:name,p:info.normalized,w:work});
     pendingTitle='';pendingName='';
   }else{
     const phoneIndex=c.findIndex(value=>phoneInfo(value));
    if(phoneIndex<0){
     if(c[0].length<=30&&c[1].length<=30&&!/[◦○●•‧∙▪]/.test(c[0]+' '+c[1])&&!/업무/.test(c[0])){pendingTitle=c[0];pendingName=c[1]}
     continue;
    }
     const info=phoneInfo(c[phoneIndex]), phone=info.normalized;
    let title='',name='',work='';
    if(phoneIndex===0){title=pendingTitle;name=pendingName;work=c.slice(1).join(' ')}
     else if(phoneIndex===1){title=c[0];name=c[1].replace(info.raw,'').trim()||pendingName;work=c[2]||''}
     else{title=c[0];name=c[1];work=([...c.slice(2,phoneIndex),c[phoneIndex].replace(info.raw,'').trim(),...c.slice(phoneIndex+1)].filter(Boolean)).join(' ')}
     if(!title)title=pendingTitle||dept||config.label||agency;
     out.push({a:agency,sid:sourceId,d:dept||config.label||agency,g:group||dept||config.label||agency,t:title,n:name,p:phone,w:work});
    pendingTitle='';pendingName='';
   }
  }
 }
 const unique=new Map();
 for(const row of out){
  const libraryPhoneIdentity=/library\.daegu\.go\.kr/.test(config.url)&&row.p;
  const key=libraryPhoneIdentity?`${sourceId}|${row.p}`:row.p?`${row.p}|${row.n}|${row.t}${row.n?'':`|${row.w}`}`:`${row.d}|${row.g}|${row.n}|${row.t}|${row.w}`;
  const score=(row.d==='대구광역시교육청'?0:4)+(row.g.length<=80?2:0)+(row.p?1:0)+(row.n?1:0);
  const old=unique.get(key);if(!old||score>old.score)unique.set(key,{row,score});
 }
  const tables=workTables, sample=tables.slice(0,1).flatMap(t=>[...t.rows].slice(0,8).map(tr=>[...tr.cells].map(td=>td.innerText.trim().slice(0,45))));
  const textPhones=(root.innerText.match(/(?:0\d{1,2}[-)]\s*)?\d{3,4}-\d{4}/g)||[]).length;
 return JSON.stringify({rows:[...unique.values()].map(item=>item.row),stats:{tables:tables.length,tableRows:tables.reduce((n,t)=>n+t.rows.length,0),textPhones,rawRows:out.length,uniqueRows:unique.size,sample}});
})()
'@
        $allRows = @()
        foreach ($pageConfig in $pageConfigs) {
            $pageUrl = [string]$pageConfig.url
            Send-Cdp 'Page.navigate' @{ url = $pageUrl } | Out-Null
            $state = $null
            for ($i = 0; $i -lt 85; $i++) {
                Start-Sleep -Milliseconds 750
                $state = Invoke-PageScript "JSON.stringify({url:location.href,title:document.title,ready:document.readyState,body:(document.body?.innerText||'').slice(0,1200),tables:document.querySelectorAll('table').length,workTables:[...document.querySelectorAll('table')].filter(t=>/(담\s*당\s*업\s*무|분\s*장\s*업\s*무|업무\s*분장표|전\s*화\s*번\s*호|전\s*화|성\s*명)/.test(t.innerText)&&/\d{3}-\d{4}/.test(t.innerText)).length})" | ConvertFrom-Json
                if ($state.workTables -gt 0 -and $state.ready -eq 'complete') { break }
            }
            $script:CdpMethod = ''
            if ($state.url -match '/sso/' -or (($state.body -match '로그인|SSO') -and -not $state.workTables)) { throw "$($pageConfig.agency) 페이지가 업무분장 대신 SSO 화면을 열었습니다. Edge에서 해당 페이지가 열리는지 확인해 주세요." }
            if (-not $state.workTables) { throw "$($pageConfig.agency) 페이지에서 연락처 표를 찾지 못했습니다. 열린 주소: $($state.url)" }
            $sourceJson = ConvertTo-Json -InputObject $pageConfig -Compress -Depth 5
            $sourceExtract = $extract.Replace('__SOURCE__', $sourceJson)
            $json = Invoke-PageScript $sourceExtract
            $parsed = $json | ConvertFrom-Json
            $rows = @(Expand-Items $parsed.rows)
            $script:CdpMethod = ''
            $minimum = if ($pageConfig.minimum) { [int]$pageConfig.minimum } else { 10 }
            if ($rows.Count -lt $minimum) {
                $stats = $parsed.stats | ConvertTo-Json -Depth 5 -Compress
                throw "$($pageConfig.agency)에서 가져온 항목이 예상보다 적습니다 ($($rows.Count)건). 추출 상태: $stats. 기존 자료는 유지됩니다."
            }
            $allRows += $rows
        }
        return @($allRows)
    } finally {
        if ($script:CdpSocket) {
            try { $script:CdpSocket.Dispose() } catch {}
            $script:CdpSocket = $null
        }
        if ($edgeProcess) {
            try { $edgeProcess.WaitForExit(5000) | Out-Null } catch {}
            try { if (-not $edgeProcess.HasExited) { Stop-Process -Id $edgeProcess.Id -Force -ErrorAction SilentlyContinue } } catch {}
        }
        $profileFull = [IO.Path]::GetFullPath($Profile)
        $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
        if ($profileFull.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and $profileFull -match 'dge-phone-book-edge-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $profileFull -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}


try {
    $allSources = @(Get-SourceConfigs)
    $selectedSources = @($allSources | Where-Object { [string]$_.id -eq $SourceId } | Select-Object -First 1)
    if (-not $selectedSources.Count) { throw '갱신할 기관을 찾지 못했습니다. 기관 설정을 저장한 뒤 다시 시도해 주세요.' }
    $rows = @(Get-EdgePageRows -OnlyId $SourceId)
    if (-not (Test-Path -LiteralPath $ContactsPath)) {
        foreach ($candidate in @($ContactsBackupPath, ($ContactsPath + '.tmp'))) {
            if (-not (Test-Path -LiteralPath $candidate)) { continue }
            try {
                $null = @(ConvertFrom-JsonItems ([IO.File]::ReadAllText($candidate, [Text.Encoding]::UTF8)))
                Copy-Item -LiteralPath $candidate -Destination $ContactsPath -Force
                break
            } catch {}
        }
    }
    if (-not (Test-Path -LiteralPath $ContactsPath)) { throw "연락처 자료 파일을 찾지 못했습니다: $ContactsPath" }
    $existing = @(ConvertFrom-JsonItems ([IO.File]::ReadAllText($ContactsPath, [Text.Encoding]::UTF8)))
    $sourceByName = @{}; foreach ($source in $allSources) { $sourceByName[$source.agency] = $source.id }
    $replaceNames = @($selectedSources | ForEach-Object { [string]$_.agency })
    $merged = [Collections.Generic.List[object]]::new()
    foreach ($row in $existing) {
        $sid = [string]$row.sid
        if (-not $sid -and $sourceByName.ContainsKey([string]$row.a)) { $sid = [string]$sourceByName[[string]$row.a] }
        if ($sid -eq $SourceId) { continue }
        if (-not $sid -and [string]$row.a -in $replaceNames) { continue }
        if ($sid -and -not $row.PSObject.Properties['sid']) { $row | Add-Member -NotePropertyName sid -NotePropertyValue $sid }
        $merged.Add($row)
    }
    foreach ($row in $rows) { $merged.Add($row) }
    $utf8 = [Text.UTF8Encoding]::new($false)
    $tempPath = $ContactsPath + '.tmp'
    [IO.File]::WriteAllText($tempPath, (ConvertTo-Json -InputObject @($merged.ToArray()) -Depth 12 -Compress), $utf8)
    $committed = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            if (Test-Path -LiteralPath $ContactsPath) {
                if (Test-Path -LiteralPath $ContactsBackupPath) { Remove-Item -LiteralPath $ContactsBackupPath -Force }
                [IO.File]::Replace($tempPath, $ContactsPath, $ContactsBackupPath, $true)
            } else {
                [IO.File]::Move($tempPath, $ContactsPath)
            }
            $committed = $true
            break
        } catch {
            if ($attempt -ge 3) { throw }
            Start-Sleep -Milliseconds (200 * $attempt)
        }
    }
    if (-not $committed) { throw '연락처 자료 파일 교체에 실패했습니다.' }
    $updatedAt = Get-Date -Format 'yyyy-MM-dd HH:mm'
    $sourceUpdates = @{}
    if (Test-Path -LiteralPath $MetaPath) {
        try {
            $oldMeta = [IO.File]::ReadAllText($MetaPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($oldMeta.sources) { foreach ($property in $oldMeta.sources.PSObject.Properties) { $sourceUpdates[$property.Name] = [string]$property.Value } }
        } catch {}
    }
    $sourceUpdates[$SourceId] = $updatedAt
    [IO.File]::WriteAllText($MetaPath, (@{ lastUpdated = $updatedAt; sources = $sourceUpdates } | ConvertTo-Json -Depth 5 -Compress), $utf8)
    @{ ok = $true; count = $merged.Count; refreshed = $selectedSources[0].agency; updated = $updatedAt } | ConvertTo-Json -Compress
} catch {
    $detail = $_.Exception.Message
    if ($script:CdpMethod) { $detail = "Edge $($script:CdpMethod): $detail" }
    @{ ok = $false; error = $detail } | ConvertTo-Json -Compress
    exit 1
}