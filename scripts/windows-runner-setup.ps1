# 윈도우 PC를 이 저장소의 깃허브 액션 실행기(self-hosted runner)로 등록하고,
# 실행에 필요한 프로그램(Git, Node.js)과 장치 드라이버를 자동으로 설치한다.
#
# 쓰는 법 (관리자 권한 PowerShell에서):
#   .\scripts\windows-runner-setup.ps1 -Repo 소유자/저장소
#   .\scripts\windows-runner-setup.ps1 -Repo 소유자/저장소 -NoDrivers    # 장치 드라이버 설치는 건너뜀
#   .\scripts\windows-runner-setup.ps1 -Repo 소유자/저장소 -DryRun       # 무엇을 할지만 보여줌
#   .\scripts\windows-runner-setup.ps1 -Repo 소유자/저장소 -Remove       # 등록 해제
#
# 안전을 위해 지키는 것
#   - 공개 저장소에는 등록하지 않는다 (남이 보낸 코드가 이 PC에서 실행될 수 있어서).
#   - 실행기 파일은 깃허브 공식 배포본만 받고, 받은 파일의 해시가 공지된 값과 같은지 확인한다.
#   - 실행기는 권한이 낮은 계정(NETWORK SERVICE)의 서비스로 등록한다.
#   - 등록 토큰은 파일에 저장하지 않는다 (1시간 뒤 저절로 만료).
#   - 드라이버는 윈도우 업데이트가 배포하는 것만 설치한다.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Repo,                                   # 소유자/저장소 (예: caiperjh000-lab/claude-discord-bot)
    [string]$Token = "",                             # 등록(해제) 토큰. 비우면 gh로 받거나 물어본다
    [string]$Name = $env:COMPUTERNAME,               # 깃허브에 표시될 실행기 이름
    [string]$Labels = "windows-pc",                  # 덧붙일 라벨 (self-hosted, Windows, X64는 자동으로 붙음)
    [string]$Dir = "C:\actions-runner",              # 설치 폴더
    [string[]]$Tools = @("git", "node"),             # 설치할 프로그램: git, node, python, gh
    [switch]$NoDrivers,                              # 장치 드라이버 설치를 건너뜀 (기본: 윈도우 업데이트로 자동 설치)
    [switch]$Drivers,                                # (예전 옵션. 이제 기본으로 설치하므로 붙여도 달라지지 않음)
    [switch]$NoRegister,                             # 받아서 풀기까지만 하고 등록은 하지 않음
    [switch]$Remove,                                 # 등록 해제
    [switch]$AllowPublic,                            # 공개 저장소에도 등록 (권하지 않음)
    [switch]$SkipHashCheck,                          # 해시 확인을 건너뜀 (권하지 않음)
    [switch]$Yes,                                    # 확인 질문 없이 진행
    [switch]$DryRun                                  # 아무것도 바꾸지 않고 할 일만 보여줌
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Say([string]$Text) { Write-Host $Text }
function Step([string]$Text) { Write-Host ""; Write-Host "== $Text" -ForegroundColor Cyan }
function Warn([string]$Text) { Write-Host "[주의] $Text" -ForegroundColor Yellow }
function Fail([string]$Text) { Write-Host "[오류] $Text" -ForegroundColor Red; exit 1 }

function Confirm-Step([string]$Question) {
    if ($Yes -or $DryRun) { return $true }
    $a = Read-Host "$Question [y/N]"
    return ($a -match '^(y|yes|ㅛ|예|네)$')
}

function Test-Admin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-Command([string]$Cmd) {
    return [bool](Get-Command $Cmd -ErrorAction SilentlyContinue)
}

# 설치 뒤에 바뀐 PATH를 이 창에서도 쓰도록 다시 읽는다
function Update-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ";"
}

# ── 입력 확인 ─────────────────────────────────────────
if ($Repo -notmatch '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$') {
    Fail "-Repo는 '소유자/저장소' 꼴이어야 합니다. 예: caiperjh000-lab/claude-discord-bot"
}
if ($Name -notmatch '^[A-Za-z0-9._-]{1,64}$') { Fail "-Name은 영문, 숫자, 점, 밑줄, 하이픈만 쓸 수 있습니다 (64자까지)." }
if ($Labels -and $Labels -notmatch '^[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*$') { Fail "-Labels는 쉼표로 나눈 영문 라벨이어야 합니다. 예: windows-pc,gpu" }
if ($Token -and $Token -notmatch '^[A-Za-z0-9_-]{20,}$') { Fail "-Token 값이 등록 토큰 꼴이 아닙니다." }
$known = @("git", "node", "python", "gh")
# "powershell -File"로 실행하면 git,node 가 한 덩어리로 들어오므로 쉼표로 다시 나눈다
$Tools = @($Tools | ForEach-Object { "$_".Split(",") } | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
foreach ($t in $Tools) { if ($known -notcontains $t) { Fail "-Tools에 쓸 수 있는 것: $($known -join ', ')  (받은 값: $t)" } }
$Dir = [IO.Path]::GetFullPath($Dir)
if ($Dir.Length -gt 40) { Warn "설치 폴더 경로가 깁니다. 윈도우의 경로 길이 제한에 걸리지 않게 C:\actions-runner 같은 짧은 경로를 권합니다." }

if (-not $DryRun -and -not (Test-Admin)) {
    Fail "관리자 권한이 필요합니다. 시작 메뉴에서 PowerShell을 '관리자 권한으로 실행'한 뒤 다시 실행하세요."
}

$repoUrl = "https://github.com/$Repo"
$apiHeaders = @{ "User-Agent" = "windows-runner-setup"; "Accept" = "application/vnd.github+json" }

# ── 토큰 받기 ─────────────────────────────────────────
# kind: registration-token 또는 remove-token
function Get-RunnerToken([string]$Kind) {
    if ($Token) { return $Token }
    if (Test-Command "gh") {
        # 윈도우 PowerShell 5.1은 "Stop" 상태에서 외부 프로그램의 오류 출력을 만나면 멈추므로 잠깐 풀어 둔다
        $t = ""
        $loggedIn = $false
        $oldEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            & gh auth status 2>&1 | Out-Null
            $loggedIn = ($LASTEXITCODE -eq 0)
            if ($loggedIn) {
                Say "gh로 토큰을 받는 중..."
                $out = & gh api -X POST "repos/$Repo/actions/runners/$Kind" --jq ".token" 2>&1
                if ($LASTEXITCODE -eq 0) { $t = ("$($out | Select-Object -Last 1)").Trim() }
            }
        } catch { } finally { $ErrorActionPreference = $oldEap }
        if ($t -match '^[A-Za-z0-9_-]{20,}$') { return $t }
        if ($loggedIn) {
            Warn "gh로 토큰을 받지 못했습니다 (저장소 관리 권한이 필요합니다). 직접 입력을 받습니다."
        }
    }
    Say ""
    Say "토큰이 필요합니다. 브라우저에서 아래 순서로 받으세요 (1시간 동안만 쓸 수 있는 값입니다)."
    Say "  $repoUrl/settings/actions/runners/new"
    Say "  → Windows를 고르면 나오는 'Configure' 칸의 --token 뒤에 있는 값을 복사"
    $secure = Read-Host "토큰 (입력해도 화면에 보이지 않습니다)" -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $plain = "$plain".Trim()
    if ($plain -notmatch '^[A-Za-z0-9_-]{20,}$') { Fail "토큰 꼴이 아닙니다. 복사한 값을 그대로 붙여 넣으세요." }
    return $plain
}

# ── 등록 해제 ─────────────────────────────────────────
if ($Remove) {
    Step "실행기 등록 해제"
    if (-not (Test-Path (Join-Path $Dir "config.cmd"))) { Fail "$Dir 에 실행기가 없습니다." }
    if ($DryRun) { Say "(미리보기) $Dir 의 실행기를 서비스에서 내리고 $Repo 에서 등록을 해제합니다."; exit 0 }
    if (-not (Confirm-Step "$Dir 의 실행기를 $Repo 에서 등록 해제할까요?")) { Say "그만둡니다."; exit 0 }
    $tok = Get-RunnerToken "remove-token"
    Push-Location $Dir
    try {
        & .\config.cmd remove --token $tok
        if ($LASTEXITCODE -ne 0) { Fail "등록 해제에 실패했습니다 (종료 코드 $LASTEXITCODE)." }
    } finally { Pop-Location }
    Say "등록을 해제했습니다. 폴더($Dir)는 남겨 두었습니다. 필요 없으면 직접 지우세요."
    exit 0
}

# ── 1. 저장소가 비공개인지 확인 ───────────────────────
Step "1/5 저장소 확인"
$isPublic = $false
try {
    Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo" -Headers $apiHeaders -TimeoutSec 20 | Out-Null
    $isPublic = $true   # 로그인 없이 보이면 공개 저장소
} catch {
    $code = 0
    try { $code = [int]$_.Exception.Response.StatusCode } catch { }
    if ($code -ne 404) { Warn "저장소 공개 여부를 확인하지 못했습니다 (응답 $code). 비공개 저장소가 맞는지 직접 확인하세요." }
}
if ($isPublic) {
    Warn "$Repo 는 공개 저장소입니다."
    Say "  공개 저장소에 내 PC를 실행기로 붙이면, 다른 사람이 보낸 변경 요청(pull request)의 코드가"
    Say "  이 PC에서 실행될 수 있습니다. 깃허브도 비공개 저장소에서만 쓰길 권합니다."
    if (-not $AllowPublic) { Fail "공개 저장소에는 등록하지 않습니다. 저장소를 비공개로 바꾸거나, 위험을 알고 진행하려면 -AllowPublic 을 붙이세요." }
} else {
    Say "비공개 저장소입니다 (또는 로그인 없이는 보이지 않습니다)."
}

# ── 2. 필요한 프로그램 설치 ───────────────────────────
Step "2/5 필요한 프로그램"
$packages = @{
    git    = @{ Id = "Git.Git";            Cmd = "git";    Name = "Git" }
    node   = @{ Id = "OpenJS.NodeJS.LTS";  Cmd = "node";   Name = "Node.js LTS" }
    python = @{ Id = "Python.Python.3.12"; Cmd = "python"; Name = "Python 3.12" }
    gh     = @{ Id = "GitHub.cli";         Cmd = "gh";     Name = "GitHub CLI" }
}
$need = @()
foreach ($t in $Tools) {
    $p = $packages[$t]
    if (Test-Command $p.Cmd) { Say "  이미 있음: $($p.Name)" } else { $need += $t }
}
if ($need.Count -gt 0) {
    if (-not (Test-Command "winget")) {
        Fail "winget이 없어 자동으로 설치할 수 없습니다. Microsoft Store에서 '앱 설치 관리자'를 설치(업데이트)한 뒤 다시 실행하세요."
    }
    foreach ($t in $need) {
        $p = $packages[$t]
        if ($DryRun) { Say "  (미리보기) 설치할 것: $($p.Name)  [winget: $($p.Id)]"; continue }
        Say "  설치 중: $($p.Name) ..."
        # --scope machine: 서비스 계정도 쓸 수 있게 PC 전체에 설치
        & winget install --id $p.Id --exact --source winget --scope machine --silent --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) {
            Warn "PC 전체 설치에 실패해 일반 설치로 다시 시도합니다."
            & winget install --id $p.Id --exact --source winget --silent --accept-package-agreements --accept-source-agreements
            if ($LASTEXITCODE -ne 0) { Fail "$($p.Name) 설치에 실패했습니다 (종료 코드 $LASTEXITCODE)." }
        }
    }
    Update-Path
    foreach ($t in $need) {
        $p = $packages[$t]
        if (-not $DryRun -and -not (Test-Command $p.Cmd)) { Warn "$($p.Name)을(를) 설치했지만 아직 명령이 보이지 않습니다. PC를 다시 시작하면 보일 수 있습니다." }
    }
}

# ── 3. 장치 드라이버 (윈도우 업데이트) ────────────────
Step "3/5 장치 드라이버"
if ($NoDrivers) {
    Say "건너뜁니다 (-NoDrivers)."
} else { try {
    Say "윈도우 업데이트에서 이 PC에 맞는 드라이버를 찾는 중... (몇 분 걸릴 수 있습니다)"
    $session = New-Object -ComObject Microsoft.Update.Session
    $searcher = $session.CreateUpdateSearcher()
    $found = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
    if ($found.Updates.Count -eq 0) {
        Say "새로 설치할 드라이버가 없습니다."
    } else {
        Say "찾은 드라이버 $($found.Updates.Count)개:"
        foreach ($u in $found.Updates) { Say "  - $($u.Title)" }
        if ($DryRun) {
            Say "(미리보기) 위 드라이버를 설치합니다."
        } else {
            Say "자동으로 설치합니다. (그래픽 드라이버가 바뀌면 화면이 잠깐 깜빡일 수 있습니다)"
            $coll = New-Object -ComObject Microsoft.Update.UpdateColl
            foreach ($u in $found.Updates) {
                if (-not $u.EulaAccepted) { $u.AcceptEula() }
                $coll.Add($u) | Out-Null
            }
            Say "받는 중..."
            $dl = $session.CreateUpdateDownloader()
            $dl.Updates = $coll
            $dl.Download() | Out-Null
            Say "설치하는 중..."
            $inst = $session.CreateUpdateInstaller()
            $inst.Updates = $coll
            $res = $inst.Install()
            # 결과 코드: 2 = 성공, 3 = 일부 성공
            if ($res.ResultCode -eq 2) { Say "드라이버를 모두 설치했습니다." }
            elseif ($res.ResultCode -eq 3) { Warn "일부 드라이버만 설치됐습니다. 설정 → Windows 업데이트 → 업데이트 기록에서 확인하세요." }
            else { Warn "드라이버 설치가 끝나지 않았습니다 (결과 코드 $($res.ResultCode)). 설정 → Windows 업데이트에서 다시 시도하세요." }
            if ($res.RebootRequired) { Warn "드라이버를 적용하려면 PC를 다시 시작해야 합니다. 실행기 등록을 마친 뒤 다시 시작하세요." }
        }
    }
    } catch {
        # 드라이버 설치가 안 돼도 실행기 등록은 계속한다
        Warn "드라이버를 설치하지 못했습니다: $($_.Exception.Message)"
        Say "  설정 → Windows 업데이트 → 고급 옵션 → 선택적 업데이트에서 직접 설치할 수 있습니다. 실행기 등록은 계속합니다."
    }
    Say "참고: 최신 그래픽 드라이버(게임·AI용)는 윈도우 업데이트보다 제조사(NVIDIA 앱 등)가 더 빨리 내놓습니다."
}

# ── 4. 실행기 받기 ────────────────────────────────────
Step "4/5 실행기 받기"
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$configured = Test-Path (Join-Path $Dir ".runner")
if ($configured) {
    Say "$Dir 에 이미 등록된 실행기가 있습니다. 받지 않고 그대로 씁니다."
    Say "다시 등록하려면 먼저 -Remove 로 해제하세요."
} elseif (Test-Path (Join-Path $Dir "config.cmd")) {
    # 지난번에 받기까지만 했거나 등록에서 멈춘 경우: 다시 받지 않는다
    Say "$Dir 에 받아 둔 실행기 파일이 있습니다. 다시 받지 않고 그대로 씁니다."
} else {
    Say "최신 버전을 확인하는 중..."
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/actions/runner/releases/latest" -Headers $apiHeaders -TimeoutSec 30
    $ver = "$($rel.tag_name)".TrimStart("v")
    if ($ver -notmatch '^\d+\.\d+\.\d+$') { Fail "실행기 버전을 읽지 못했습니다." }
    $zipName = "actions-runner-win-$arch-$ver.zip"
    $asset = $rel.assets | Where-Object { $_.name -eq $zipName } | Select-Object -First 1
    if (-not $asset) { Fail "배포 파일 $zipName 을 찾지 못했습니다." }
    $url = "$($asset.browser_download_url)"
    if ($url -notmatch '^https://github\.com/actions/runner/releases/download/') { Fail "받을 주소가 깃허브 공식 배포 주소가 아닙니다: $url" }
    # 배포 공지에 적힌 해시
    $expected = ""
    $m = [regex]::Match("$($rel.body)", [regex]::Escape($zipName) + '\s*(?:<!--[^>]*-->)?\s*([0-9a-fA-F]{64})')
    if ($m.Success) { $expected = $m.Groups[1].Value.ToLower() }
    # 깃허브가 파일마다 따로 알려주는 해시 (있으면 이것도 본다)
    $digestProp = $asset.PSObject.Properties["digest"]
    if ($digestProp -and "$($digestProp.Value)" -match '^sha256:([0-9a-fA-F]{64})$') {
        $digest = $Matches[1].ToLower()
        if ($expected -and $expected -ne $digest) { Fail "공지된 해시와 깃허브가 알려준 파일 해시가 서로 다릅니다. 중단합니다." }
        $expected = $digest
    }
    if (-not $expected -and -not $SkipHashCheck) {
        Fail "배포 공지에서 파일 해시를 찾지 못해 받은 파일을 확인할 수 없습니다. 그래도 진행하려면 -SkipHashCheck 를 붙이세요 (권하지 않음)."
    }
    Say "버전 $ver ($arch)"
    if ($DryRun) {
        Say "(미리보기) $url 을 받아 해시를 확인하고 $Dir 에 풉니다."
    } else {
        if ((Test-Path $Dir) -and (Get-ChildItem -Force $Dir | Select-Object -First 1)) {
            Fail "$Dir 폴더가 비어 있지 않습니다. 다른 폴더를 -Dir 로 지정하거나 폴더를 비운 뒤 다시 실행하세요."
        }
        New-Item -ItemType Directory -Force -Path $Dir | Out-Null
        $zip = Join-Path $env:TEMP $zipName
        Say "받는 중..."
        $old = $ProgressPreference; $ProgressPreference = "SilentlyContinue"   # 진행 막대가 다운로드를 크게 늦춘다
        try { Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -TimeoutSec 600 } finally { $ProgressPreference = $old }
        $actual = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLower()
        if ($expected) {
            if ($actual -ne $expected) {
                Remove-Item -Force $zip
                Fail "받은 파일의 해시가 공지된 값과 다릅니다. 파일이 바뀌었을 수 있어 중단합니다."
            }
            Say "해시 확인 완료."
        } else {
            Warn "해시를 확인하지 않고 진행합니다 (-SkipHashCheck). 받은 파일의 SHA-256: $actual"
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $Dir)
        Remove-Item -Force $zip
        Say "$Dir 에 풀었습니다."
    }
}

# ── 5. 등록하고 서비스로 실행 ─────────────────────────
Step "5/5 등록"
$allLabels = $Labels
if ($DryRun) {
    Say "(미리보기) $Repo 에 '$Name' 이름으로 등록하고(라벨: self-hosted, Windows, $arch, $allLabels), 윈도우 서비스로 실행합니다."
    Say ""
    Say "미리보기라서 아무것도 바꾸지 않았습니다."
    exit 0
}
if ($NoRegister) {
    Say "받기까지만 했습니다 (-NoRegister). 등록하려면 -NoRegister 를 빼고 다시 실행하세요."
    exit 0
}
if (-not $configured) {
    if (-not (Confirm-Step "이 PC를 $Repo 의 실행기로 등록할까요? 등록하면 이 저장소의 워크플로가 이 PC에서 실행됩니다.")) { Say "그만둡니다. 받은 파일은 $Dir 에 있습니다."; exit 0 }
    $tok = Get-RunnerToken "registration-token"
    $cfg = @("--unattended", "--url", $repoUrl, "--token", $tok, "--name", $Name, "--work", "_work", "--replace", "--runasservice")
    if ($allLabels) { $cfg += @("--labels", $allLabels) }
    Push-Location $Dir
    try {
        & .\config.cmd @cfg
        if ($LASTEXITCODE -ne 0) { Fail "등록에 실패했습니다 (종료 코드 $LASTEXITCODE). 토큰이 만료됐다면 새로 받아 다시 실행하세요." }
    } finally { Pop-Location }
    $tok = $null
}

$svc = Get-Service -Name "actions.runner.*" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($svc) {
    if ($svc.Status -ne "Running") { try { Start-Service -Name $svc.Name } catch { Warn "서비스를 시작하지 못했습니다: $($_.Exception.Message)" } }
    $svc = Get-Service -Name $svc.Name
    Say "서비스: $($svc.Name)  상태: $($svc.Status)"
} else {
    Warn "실행기 서비스를 찾지 못했습니다. $Dir 에서 .\run.cmd 로 직접 실행할 수 있습니다."
}

Say ""
Say "끝났습니다."
Say "  확인: $repoUrl/settings/actions/runners 에 '$Name'이(가) Idle(초록색)로 보이면 성공입니다."
Say "  이 저장소의 윈도우 시험을 켜려면: $repoUrl/settings/variables/actions 에서"
Say "    변수 WINDOWS_RUNNER 를 만들고 값을 true 로 넣으세요."
Say "  해제: .\scripts\windows-runner-setup.ps1 -Repo $Repo -Remove"
Say ""
Say "알아둘 점"
Say "  - 이 저장소에 올라온 워크플로의 코드가 이 PC에서 실행됩니다. 저장소를 비공개로 유지하고,"
Say "    쓰기 권한은 본인만 갖도록 하세요."
Say "  - PC가 꺼져 있으면 작업은 대기하다가 실패합니다."
