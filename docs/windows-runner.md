# 윈도우 PC를 깃허브 액션 실행기로 쓰기

내 윈도우 PC를 이 저장소의 **실행기(self-hosted runner)** 로 등록하면, 코드를 올릴 때마다 그 PC에서 시험이 자동으로 돕니다. 이 봇은 지금까지 리눅스에서만 시험했으므로, 윈도우에서도 제대로 도는지 확인하는 데 씁니다.

> 확인 범위: 깃허브가 빌려주는 윈도우 PC에서 미리보기(`-DryRun`), 실행기 내려받기·해시 확인·풀기, 등록 옵션이 실행기에 실제로 있는지까지 확인했습니다. 프로그램 설치(`winget`), 드라이버 설치, 실제 등록과 서비스 실행은 확인하지 못했습니다. 처음에는 `-DryRun`으로 무엇을 할지 먼저 확인하세요.

## 한 번에 설치하기

**관리자 권한 PowerShell**을 열고(시작 메뉴 → PowerShell 오른쪽 클릭 → 관리자 권한으로 실행), 저장소 폴더에서 실행합니다.

```powershell
# 무엇을 할지 미리 보기 (아무것도 바꾸지 않음)
powershell -ExecutionPolicy Bypass -File .\scripts\windows-runner-setup.ps1 -Repo caiperjh000-lab/claude-discord-bot -DryRun

# 설치 (필요한 프로그램 + 장치 드라이버 + 실행기 등록)
powershell -ExecutionPolicy Bypass -File .\scripts\windows-runner-setup.ps1 -Repo caiperjh000-lab/claude-discord-bot

# 장치 드라이버는 건너뛰고 설치
powershell -ExecutionPolicy Bypass -File .\scripts\windows-runner-setup.ps1 -Repo caiperjh000-lab/claude-discord-bot -NoDrivers
```

스크립트가 하는 일

| 순서 | 하는 일 |
|---|---|
| 1. 저장소 확인 | 공개 저장소면 멈춥니다 (아래 "안전" 참고) |
| 2. 필요한 프로그램 | Git과 Node.js가 없으면 `winget`으로 설치합니다. 이미 있으면 건너뜁니다 |
| 3. 장치 드라이버 | 윈도우 업데이트에서 이 PC에 맞는 드라이버를 찾아 목록을 보여주고 자동으로 설치합니다. 설치하지 못해도 등록은 계속합니다 (`-NoDrivers`로 건너뜀) |
| 4. 실행기 받기 | 깃허브 공식 배포본의 최신 버전을 받아, 파일 해시가 공지된 값과 같은지 확인하고 `C:\actions-runner`에 풉니다 |
| 5. 등록 | 저장소에 등록하고 윈도우 서비스로 실행합니다 (PC를 켜면 자동으로 시작) |

등록에는 **등록 토큰**이 필요합니다. GitHub CLI(`gh`)에 로그인돼 있으면 스크립트가 알아서 받고, 아니면 받는 방법을 알려주고 입력을 기다립니다. 토큰은 1시간 뒤 만료되고 파일에 저장하지 않습니다.

옵션

| 옵션 | 뜻 |
|---|---|
| `-Repo 소유자/저장소` | 등록할 저장소 (필수) |
| `-NoDrivers` | 장치 드라이버 설치를 건너뜀 (기본은 자동 설치) |
| `-Tools git,node,python,gh` | 설치할 프로그램 (기본: `git,node`) |
| `-Name 이름` | 깃허브에 표시될 실행기 이름 (기본: PC 이름) |
| `-Labels 라벨` | 덧붙일 라벨 (기본: `windows-pc`) |
| `-Dir 폴더` | 설치 폴더 (기본: `C:\actions-runner`) |
| `-DryRun` | 아무것도 바꾸지 않고 할 일만 보여줌 |
| `-NoRegister` | 받아서 풀기까지만 하고 등록은 하지 않음 |
| `-Yes` | 확인 질문 없이 진행 |
| `-Remove` | 등록 해제 |

## 시험 켜기

실행기가 등록되면 `https://github.com/소유자/저장소/settings/actions/runners`에 초록색 **Idle**로 보입니다.

그다음 저장소의 **Settings → Secrets and variables → Actions → Variables**에서 변수를 하나 만듭니다.

- 이름: `WINDOWS_RUNNER`
- 값: `true`

이제 `main`에 코드가 올라올 때마다 내 PC에서 `npm install`과 `npm test`가 돌고, 결과가 저장소의 **Actions** 탭에 나옵니다. 변수를 지우거나 값을 바꾸면 다시 꺼집니다. 변수가 없는 동안에는 작업을 건너뛰므로, 실행기를 등록하기 전에 대기 작업이 쌓이지 않습니다.

## 드라이버 설치에 대해

스크립트는 **윈도우 업데이트가 배포하는 드라이버**만 자동으로 설치합니다. 마이크로소프트가 검증해 배포하는 것이라 출처가 분명하고, 칩셋·랜·오디오·블루투스 같은 대부분의 장치가 여기서 해결됩니다.

- 찾은 드라이버 목록을 보여준 뒤 묻지 않고 설치합니다. 미리 목록만 보려면 `-DryRun`을, 건너뛰려면 `-NoDrivers`를 붙이세요.
- 그래픽 드라이버가 바뀌면 화면이 잠깐 깜빡일 수 있고, 다시 시작이 필요할 수 있습니다.
- 최신 그래픽 드라이버(게임·로컬 AI용)는 제조사가 더 빨리 내놓습니다. NVIDIA는 NVIDIA 앱에서 받으세요. 이 스크립트는 제조사 사이트에서 드라이버를 받아 오지 않습니다 (출처를 확인할 방법이 없는 파일을 자동으로 설치하지 않기 위해서입니다).

## 안전

실행기를 붙이면 **이 저장소에 올라온 워크플로의 코드가 내 PC에서 실행됩니다.** 그래서 이렇게 해 두었습니다.

- **비공개 저장소에만** 등록합니다. 공개 저장소면 스크립트가 멈춥니다. 공개 저장소에서는 다른 사람이 보낸 변경 요청의 코드가 내 PC에서 실행될 수 있고, 깃허브도 비공개 저장소에서만 쓰길 권합니다.
- 워크플로(`.github/workflows/windows-test.yml`)는 `main`에 올릴 때와 직접 실행할 때만 돕니다. 변경 요청(pull request)으로는 돌지 않습니다.
- 실행기는 권한이 낮은 계정(`NETWORK SERVICE`)의 서비스로 돕니다. 내 사용자 계정의 파일에는 닿지 못합니다.
- 받은 실행기 파일의 해시를 깃허브가 공지한 값과 비교하고, 다르면 멈춥니다.
- 저장소의 쓰기 권한은 본인만 갖게 하세요. 깃허브 계정이 도용되면 그 사람이 워크플로를 고쳐 내 PC에서 코드를 실행할 수 있습니다. 깃허브 계정에도 2단계 인증을 켜 두세요.

## 등록 해제

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows-runner-setup.ps1 -Repo caiperjh000-lab/claude-discord-bot -Remove
```

서비스를 내리고 저장소에서 실행기를 지웁니다. `C:\actions-runner` 폴더는 남으니 필요 없으면 직접 지우세요.

## 잘 안 될 때

| 증상 | 확인할 것 |
|---|---|
| `이 시스템에서 스크립트를 실행할 수 없으므로…` | 위 예시처럼 `powershell -ExecutionPolicy Bypass -File …`로 실행하세요 |
| `관리자 권한이 필요합니다` | PowerShell을 관리자 권한으로 다시 여세요 |
| `winget이 없어…` | Microsoft Store에서 "앱 설치 관리자"를 설치(업데이트)하세요 |
| 한글이 깨져 보임 | Windows 터미널을 쓰거나, 먼저 `chcp 65001`을 실행하세요 |
| 등록에 실패 (토큰) | 토큰은 1시간 뒤 만료됩니다. 새로 받아 다시 실행하세요 |
| Actions 탭에서 작업이 계속 대기 | 실행기가 Idle인지, PC가 켜져 있는지 확인하세요 |
| 시험에서 `node`를 찾지 못함 | Node.js를 설치한 뒤 PC를 한 번 다시 시작하세요 (서비스가 새 경로를 읽도록) |
