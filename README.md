# Claude Code 디스코드 에이전트

디스코드에서 메시지를 보내면, PC에 로그인된 Claude Code(구독 계정)가 작업하고 결과를 답장합니다. Node.js로 만들었습니다.

Claude Code **2.1.331**에서 실제로 실행해 확인했습니다. 2.1.259 이상이 필요합니다 (`claude --version`, 업데이트는 `claude update`).

> 이전 Python 버전은 [`python` 브랜치](https://github.com/caiperjh000-lab/claude-discord-bot/tree/python)에 남아 있습니다.

## 설치

순서는 **① 디스코드 봇 만들기 → ② 내 OS에 맞게 설치 → ③ 설정 → ④ 실행**입니다.

필요한 것 (모든 OS 공통)

- Node.js 20.12 이상 (22 LTS 권장)
- Git
- Claude Code 2.1.259 이상, 그리고 Claude Code를 쓸 수 있는 구독 계정 (Pro, Max 등)

> 확인 범위: Claude Code를 부르는 부분(작업, 검토, 중재, 요약, 예약, 권한 제한)은 Linux에서 실제 Claude Code로 돌려서 확인했습니다. 디스코드에 접속하는 부분은 실제 서버에 연결해 보지 못했고, Windows와 macOS에서도 직접 돌려보지 못했습니다.

### ① 디스코드 봇 만들기 (공통)

1. https://discord.com/developers/applications → **New Application** → 왼쪽 **Bot** 메뉴
2. **Reset Token**으로 토큰을 발급하고 복사해 둡니다. (다시 볼 수 없으니 바로 저장)
3. 같은 화면에서 **Message Content Intent**를 켭니다.
4. **OAuth2 → URL Generator**에서 `bot`을 선택하고, 권한은 `Send Messages`, `Read Message History`만 고릅니다.
5. 생성된 URL로 본인 서버에 봇을 초대합니다.
6. 본인 사용자 ID 확인: 디스코드 **설정 → 고급 → 개발자 모드** 켜기 → 내 프로필 우클릭 → **ID 복사**

### ② OS별 설치

<details>
<summary><b>Windows</b></summary>

PowerShell에서 실행합니다. 관리자 권한은 필요 없습니다. Claude Code는 **공식 설치 프로그램**으로 설치합니다.

> 시작하기 전에 **Windows 보안 → 바이러스 및 위협 방지 → 검사 옵션 → 전체 검사**를 먼저 돌리세요. PC에 정보 탈취형 악성코드가 있으면 `.env`에 넣는 봇 토큰이 유출될 수 있습니다.

```powershell
# 1. Node.js, Git 설치 (이미 있으면 건너뛰기). 설치 후 PowerShell을 새로 여세요.
winget install OpenJS.NodeJS.LTS
winget install Git.Git

# 2. Claude Code 공식 설치 후 로그인 (설치 후 PowerShell을 새로 여세요)
irm https://claude.ai/install.ps1 | iex
claude auth login
claude auth status          # loggedIn: true 확인

# 3. 봇 내려받기
git clone https://github.com/caiperjh000-lab/claude-discord-bot.git
cd claude-discord-bot

# 4. 패키지 설치
npm install

# 5. 설정 파일과 작업 폴더
copy .env.example .env
git init $HOME\claude-workspace
notepad .env                # DISCORD_BOT_TOKEN, ALLOWED_USER_IDS 두 값을 채우고 저장 (③ 설정 참고)

# 6. 실행
npm start
```

`로그인: 봇이름`이 보이면 성공입니다. 디스코드에서 봇에게 DM으로 `!help`를 보내 보세요.

- `npm install -g`로 설치한 Claude Code는 `claude.cmd` 배치 파일이라 봇이 직접 실행하지 못합니다. 그 경우 `.env`의 `CLAUDE_BIN`에 `claude.exe`의 전체 경로를 넣으세요. (`where.exe claude`로 확인)
- `npm`이 실행 정책 때문에 막히면 한 번만 실행: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
- WSL을 쓴다면 아래 **Linux** 방법을 WSL 터미널 안에서 그대로 따르세요.

</details>

<details>
<summary><b>macOS</b></summary>

터미널에서 실행합니다. [Homebrew](https://brew.sh)가 있다고 가정합니다.

```bash
# 1. Node.js, Git 설치 (이미 있으면 건너뛰기)
brew install node git

# 2. Claude Code 설치 후 로그인
curl -fsSL https://claude.ai/install.sh | bash
claude auth login
claude auth status          # loggedIn: true 확인

# 3. 봇 내려받기
git clone https://github.com/caiperjh000-lab/claude-discord-bot.git
cd claude-discord-bot

# 4. 패키지 설치
npm install

# 5. 설정 파일과 작업 폴더
cp .env.example .env
chmod 600 .env
git init ~/claude-workspace
open -e .env                # ③ 설정 참고
```

- `claude`를 찾지 못한다고 나오면 터미널을 새로 여세요.

</details>

<details>
<summary><b>Linux (Ubuntu / Debian)</b></summary>

```bash
# 1. Node.js 22, Git 설치
#    (apt 기본 저장소의 nodejs는 버전이 낮을 수 있어 NodeSource 저장소를 씁니다)
sudo apt update
sudo apt install -y git curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version              # v20.12 이상인지 확인

# 2. Claude Code 설치 후 로그인
curl -fsSL https://claude.ai/install.sh | bash
claude auth login
claude auth status          # loggedIn: true 확인

# 3. 봇 내려받기
git clone https://github.com/caiperjh000-lab/claude-discord-bot.git
cd claude-discord-bot

# 4. 패키지 설치
npm install

# 5. 설정 파일과 작업 폴더
cp .env.example .env
chmod 600 .env
git init ~/claude-workspace
nano .env                   # ③ 설정 참고
```

- 화면이 없는 서버라서 브라우저 로그인이 안 되면, `claude setup-token`으로 구독 토큰을 만들어 `.env`에 `CLAUDE_CODE_OAUTH_TOKEN=토큰` 한 줄을 추가하세요. 이 토큰도 봇 토큰처럼 비밀입니다.
- `claude`를 찾지 못한다고 나오면 터미널을 새로 열거나 `~/.local/bin`이 PATH에 있는지 확인하세요.

</details>

설치 명령이 바뀌었을 수 있으니, 안 되면 [Claude Code 설치 문서](https://code.claude.com/docs/en/setup)와 [Node.js 내려받기](https://nodejs.org/ko/download)를 확인하세요.

### ③ 설정 (공통)

`.env`에서 아래 두 값만 채우면 실행됩니다. 나머지는 기본값으로 둬도 됩니다.

```ini
DISCORD_BOT_TOKEN=①에서 복사한 봇 토큰
ALLOWED_USER_IDS=①에서 복사한 내 사용자 ID
```

- `WORKING_DIR`: Claude가 작업할 폴더. 기본값은 홈 폴더의 `claude-workspace`입니다. 다른 프로젝트 폴더를 쓰려면 그 경로로 바꾸세요. **git 저장소여야** 검토 기능이 제대로 동작합니다.
- 봇 폴더와 작업 폴더는 서로 다른 폴더로 두세요.
- `.env`는 봇 폴더에서 실행할 때 자동으로 읽힙니다.

### ④ 실행

봇 폴더에서 실행합니다.

```bash
npm start
```

`로그인: 봇이름` 로그가 보이면 성공입니다. 디스코드에서 봇에게 DM으로 `!help`를 보내 보세요. 끌 때는 `Ctrl+C`를 누릅니다.

Claude Code와 디스코드 없이 돌아가는 단위 시험도 있습니다.

```bash
npm test
```

문제가 생기면

| 증상 | 확인할 것 |
|---|---|
| `DISCORD_BOT_TOKEN이 비어 있습니다` | 봇 폴더에 `.env`가 있는지, 봇 폴더에서 실행했는지 |
| `ALLOWED_USER_IDS가 비어 있습니다` | `.env`에 사용자 ID를 넣었는지 |
| `'claude' 실행 파일을 찾을 수 없습니다` | 터미널을 새로 열었는지, `claude --version`이 되는지 |
| `Cannot find package 'discord.js'` | 봇 폴더에서 `npm install`을 했는지 |
| `Used disallowed intents` 오류로 종료 | 개발자 포털에서 **Message Content Intent**를 켰는지 |
| 봇이 메시지에 반응하지 않음 | DM이나 멘션으로 보냈는지, 내 ID가 `ALLOWED_USER_IDS`에 있는지 |
| 답장이 인증 오류 | `claude auth status`로 로그인 상태 확인 |

## 사용법

- 봇에게 DM, 멘션, 또는 `ALLOWED_CHANNEL_IDS` 채널에 메시지
- `!reset` 세션 초기화 (결정을 기다리는 중재 내용은 남김) · `!reset all` 그것까지 전부 초기화
- `!cancel` 작업 중단 · `!status` 상태 · `!usage` 사용량 · `!system` PC 상태 · `!help` 명령어 목록
- `!context` 컨텍스트가 얼마나 찼는지 · `!compact [남길 내용]` 요약 후 새로 시작
- 같은 채널에서는 대화가 이어집니다.
- 작업하는 동안과 답변을 보내는 동안 채널에 **"○○ 님이 입력하고 있어요"** 표시가 떠 있고, 답변을 다 보내면 사라집니다. 검토처럼 중간 결과를 여러 번 올리는 작업, 긴 답변을 여러 조각으로 보낼 때, 예약 작업에서도 마찬가지입니다.
- 작업 중에는 Claude가 **지금 무엇을 하고 있는지** 상태 메시지로 보여줍니다. (아래 "진행 상황 표시" 참고)
- **이미지**를 첨부하면 Claude가 열어 봅니다. (아래 "이미지 첨부" 참고)

### 결과 보고

작업이 끝나면 봇이 **묻지 않아도 먼저 결과를 답장으로 올립니다.** 답장 형태라 휴대폰에 알림이 옵니다.

보고는 정해진 양식 없이 그때 상황에 맞게 씁니다 (`REPORT_GUIDE`, 기본 켜짐).

- 첫 줄에 결과부터: 됐는지, 안 됐는지, 일부만 됐는지
- 간단한 일은 한두 줄, 여러 단계를 거친 일은 짧은 목록
- 설치·실행은 무엇을 했는지와 확인한 결과
- 실패하면 무엇이 안 됐는지, 원인, 다음에 할 수 있는 조치
- 요청이 모호하면 추측해서 만들지 않고 먼저 물음
- 확인하지 못한 것은 확인하지 못했다고 밝힘
- 항상 존댓말로 답함

봇은 `ALLOWED_TOOLS`에 적힌 셸 명령 목록을 Claude에게 알려줍니다. 그래서 Claude는 허용된 명령으로 결과를 확인하고, 한 명령이 거부됐다고 다른 허용된 명령까지 포기하지 않습니다.

### 진행 상황 표시

Claude가 도구를 쓰기 시작하면 봇이 상태 메시지를 하나 올리고, 단계가 늘 때마다 **그 메시지를 고쳐서** 보여줍니다 (`PROGRESS`, 기본 켜짐). 새 메시지를 계속 보내지 않으므로 알림이 쌓이지 않습니다.

```
⚙️ 작업 중 · 4단계 · 38초
읽기: src/app.js
수정: src/app.js
실행: npm test
```

- 최근 5단계와 지금까지의 단계 수, 걸린 시간을 보여줍니다. 약 3초에 한 번까지만 고칩니다.
- 작업이 끝나면 상태 메시지를 **지우고** 결과를 답장으로 올립니다.
- 도구를 쓰지 않고 바로 답하는 질문에는 나타나지 않습니다.
- 오너의 작업과 예약 작업에 표시합니다. 리뷰어·중재자의 검토 과정은 표시하지 않습니다.
- 실행한 명령이 채널에 그대로 보입니다. 다른 사람이 있는 채널에서 쓰기 꺼려지면 `PROGRESS=off`로 끄세요.

### 설치와 명령 실행 허용하기

기본 설정에서는 셸 명령을 쓸 수 없습니다. "express 설치해줘", "테스트 돌려줘" 같은 일을 시키려면 `.env`의 `ALLOWED_TOOLS`에 허용할 명령을 추가합니다.

```ini
ALLOWED_TOOLS=Read,Edit,Write,Glob,Grep,Bash(npm install *),Bash(npm test),Bash(pip install *)
```

| 설정 | 동작 |
|---|---|
| 셸 없음 (기본값) | 명령을 실행하지 못하고, 무엇을 허용해야 하는지 안내함 |
| `Bash(명령 *)`로 특정 명령만 허용 | 허용한 명령만 실행. 작업 폴더 밖에 쓰는 명령은 거부 |
| `Bash` 전체 허용 | 모든 명령 실행. **작업 폴더 제한이 풀리므로 권하지 않음** |

- 허용 여부는 명령 단위로 검사합니다. 조회만 하는 명령(버전 확인 등)과 작업 폴더 안의 파일 작업은 목록에 없어도 실행됩니다.
- 관리자 비밀번호나 확인 창이 필요한 설치(`sudo apt install`, Windows의 관리자 권한 설치)는 봇이 입력할 수 없어서 실패합니다. 프로젝트 안에 설치하는 것(npm, pip 등)에 맞는 기능입니다.
- 설치가 오래 걸리면 `TIMEOUT_SEC`(기본 900초)를 늘리세요.
- 디스코드 계정이 곧 이 PC에서 명령을 실행하는 열쇠가 됩니다. 필요한 명령만 허용하세요.

### 채팅에서 허용·거부하기 (선택)

허용할 명령을 미리 다 적어 두기 어렵다면, 목록에 없는 명령이 필요할 때마다 디스코드에서 물어보게 할 수 있습니다. **기본은 꺼져 있습니다.**

```ini
APPROVALS=on
APPROVAL_TIMEOUT_SEC=300
```

Claude가 허용 목록에 없는 명령을 실행하려 하면 봇이 명령 전체와 **[허용] [거부]** 버튼을 올립니다.

```
🔐 승인 요청 · Bash
pip install requests
설명: Install requests package
[허용] [거부]
```

| 상황 | 결과 |
|---|---|
| 허용을 누름 | 그 명령을 **한 번** 실행 (다음에 같은 명령이 나오면 다시 물음) |
| 거부를 누름 | 실행하지 않고, 거부됐다고 보고 |
| 5분(`APPROVAL_TIMEOUT_SEC`) 동안 누르지 않음 | 거부 |
| `!cancel`로 작업을 중단 | 요청을 닫고 거부 |
| `ALLOWED_USER_IDS`에 없는 사람이 누름 | 무시 (그 사람에게만 안내가 보임) |
| 명령이 너무 길어 화면에 다 보여줄 수 없음 (1,500자 초과) | 묻지 않고 거부 |

- `ALLOWED_TOOLS`에 적은 명령은 예전처럼 묻지 않고 바로 실행됩니다.
- `.env` 읽기처럼 `DENY_RULES`로 막아 둔 것은 **묻지도 않고** 거부됩니다. 허용 버튼으로도 풀 수 없습니다.
- **직접 지시한 작업에서만** 묻습니다. 예약 작업은 지켜보는 사람이 없으므로 묻지 않고 거부하고, 리뷰어·중재자는 원래대로 읽기 전용입니다.
- 승인을 기다리는 동안에는 작업 시간 제한(`TIMEOUT_SEC`)이 흐르지 않습니다.
- 허용·거부·시간 초과는 누가 눌렀는지와 함께 `audit.log`에 남습니다.

> **켜기 전에 꼭 알아둘 점**
> 이 기능을 켜면 **작업 폴더 밖을 건드리는 명령도 '허용' 한 번이면 실행됩니다.** 즉 허용된 디스코드 계정이 이 PC에서 무엇이든 실행할 수 있는 열쇠가 됩니다. 디스코드 계정이 도용되면 도용한 사람이 Claude에게 지시하고 스스로 허용을 누를 수 있습니다.
> - 2단계 인증을 켠 본인 계정만 `ALLOWED_USER_IDS`에 두세요.
> - 무엇을 하는 명령인지 모르겠으면 거부하세요. 화면에 보이는 명령이 그대로 실행됩니다.
> - 계정이 이상하다 싶으면 봇부터 끄세요.

### 이미지 첨부

png, jpg, gif, webp를 지원합니다.

```
(스크린샷 첨부) 이 오류 화면 보고 원인 찾아줘
(시안 첨부) !review 이 디자인대로 버튼 색 바꿔줘
```

- 이미지는 작업 폴더의 `.discord-attachments/`에 저장되고, Claude가 직접 열어 봅니다. 글 없이 이미지만 보내면 무엇인지 설명합니다.
- `!review`에서는 리뷰어와 중재자도 같은 이미지를 볼 수 있습니다.
- 확장자만 이미지인 파일은 내용을 확인해서 거부합니다. 크기와 개수는 `ATTACH_MAX_MB`, `ATTACH_MAX_FILES`로 제한합니다.
- 저장된 이미지는 `ATTACH_KEEP_HOURS`(기본 24시간) 뒤에 지워지고, git 변경 내역에는 잡히지 않습니다.

이미지 외의 첨부(음성, 문서 등)는 처리하지 않고, 지원하지 않는다고 알려줍니다.

### PC 상태와 원격 접속

`!system`은 봇이 돌아가는 PC의 CPU, 메모리, 디스크, 가동 시간을 보여줍니다. NVIDIA 그래픽카드가 있으면 사용률과 온도도 나옵니다.

밖에서 PC에 접속하고(Tailscale, SSH, RustDesk) 자원 사용 기록을 보는(Beszel) 방법, 부팅할 때 봇을 자동으로 켜는 방법은 [docs/remote-access.md](docs/remote-access.md)에 정리했습니다.

### 오너 · 리뷰어 · 중재자

```
!review 로그인 함수에 입력 검증 추가해줘
```

| 역할 | 권한 | 하는 일 | 설정 |
|---|---|---|---|
| 오너 | **쓰기·수정 가능** | 작업하고, 지적받으면 고침 | `ALLOWED_TOOLS`, `MODEL` |
| 리뷰어 | 읽기 전용 | 봇이 넘겨준 변경 내역(git diff)과 실제 파일로 검토 | `REVIEW_TOOLS`, `REVIEW_MODEL` |
| 중재자 | 읽기 전용 | 합의가 안 될 때 최종 판정 | `ARBITER_TOOLS`, `ARBITER_MODEL` |

흐름

검토·수정 횟수는 **정해 두지 않습니다.** 진전이 있는 동안에는 리뷰어가 승인할 때까지 계속하고, 진전이 멈췄을 때 중재자가 개입합니다.

1. 오너가 작업
2. 리뷰어가 검토 → 승인하면 끝
3. 지적이 있으면 오너가 수정 → 리뷰어가 **앞선 지적이 해결됐는지** 다시 검토 → 남은 지적이 있으면 또 수정. 지적이 줄어드는 동안에는 이 과정을 계속합니다.
4. 오너가 파일을 고치지 않고 **반박만 하면**, 리뷰어가 자기가 낸 지적과 오너의 반박을 함께 보고 **답변**합니다.
   - 반박이 타당하면 지적을 철회하고 승인 → 끝
   - 타당하지 않으면 근거를 들어 지적을 유지 → 오너가 그 답변을 보고 고칠 기회를 한 번 더 가짐
5. **중재 조건**에 걸리면 중재자가 개입해서 판정

중재 조건 (`ARBITER_WHEN`)

| 조건 | 설정 이름 | 뜻 |
|---|---|---|
| 진전 없음 | `no_progress` (또는 `진전없음`) | 오너가 고쳤는데 리뷰어의 앞선 지적이 하나도 해결되지 않음 |
| 반박 되풀이 | `rebuttal` (또는 `반박`) | 리뷰어가 반박에 답했는데도 오너가 다시 고치지 않고 거부함 |
| 되돌아감 | `loop` (또는 `되돌아감`) | 오너의 수정으로 파일이 이전에 검토받았던 상태로 되돌아감 |
| 안전 상한 | (항상 켜짐) | 수정·반박이 `REVIEW_ROUNDS`회에 이름 |

```ini
ARBITER_WHEN=no_progress,rebuttal,loop   # 기본값: 세 조건 모두
ARBITER_WHEN=진전없음,반박                # 한글로 적어도 됨. 되돌아감은 중재하지 않음
```

- 목록에서 뺀 조건은 중재를 부르지 않고 검토·수정을 그대로 이어갑니다. 그래도 안전 상한에 이르면 중재합니다.
- 지금 켜진 조건은 `!status`에서 볼 수 있습니다.
- 반박 되풀이와 되돌아감은 작업 폴더가 git 저장소일 때만 감지됩니다.

중재자 판정

| 판정 | 뜻 | 그 뒤에 일어나는 일 |
|---|---|---|
| `ACCEPT` | 오너가 맞다 | 오너의 작업을 그대로 확정 |
| `FIX` | 고쳐야 할 것이 있다 | 중재자가 고른 항목만 오너가 수정 → 판정대로 됐는지 확인 → 빠진 항목이 있으면 **반영될 때까지** 다시 수정 |
| `ESCALATE` | 코드만 봐서는 결정할 수 없다 | 파일을 건드리지 않고 사람에게 넘김 |

최종 수정 확인 (`VERIFY_FINAL_FIX`, 기본 켜짐)

- `FIX` 뒤에 읽기 전용 에이전트가 중재자가 지정한 항목이 실제 파일에 반영됐는지 확인합니다. 오너의 보고가 아니라 파일을 봅니다.
- 반영됐으면 `✅ 최종 수정 확인 (DONE)`, 아니면 `⚠️ 최종 수정 확인 (NOT_DONE)`과 함께 빠진 항목을 알려줍니다.
- 빠진 항목이 있으면 그 확인 결과를 오너에게 넘겨 **마저 고치게 하고 다시 확인**합니다. 모두 반영되면 끝납니다.
- 오너가 파일을 하나도 바꾸지 않았으면(진전 없음) 확인 호출 없이 바로 경고하고 멈춥니다. 이때는 `남은 항목 고쳐줘`라고 보내면 오너가 이어서 고칩니다.

판정을 오너에게 알려주기

- `ACCEPT`와 `ESCALATE`에서는 오너가 호출되지 않아 판정 내용을 모릅니다. 그래서 판정문을 메모로 남겨 두었다가, 같은 채널의 **다음 작업 요청 앞에 붙여서** 오너에게 전합니다. 최종 수정 확인이 `NOT_DONE`일 때도 같은 방식으로 전합니다.
- 따로 호출하지 않으므로 추가 호출은 없고, 다음 요청의 입력이 메모 길이만큼 늘어납니다.
- 덕분에 `ESCALATE` 뒤에 "세전 금액이야. 포함하는 걸로 해줘"처럼 결정만 짧게 보내도 오너가 무엇에 대한 답인지 압니다.
- 메모는 한 번 전달되면 지워지고, `!compact`를 해도 유지됩니다. 예약 작업은 세션을 이어가지 않으므로 메모를 남기지 않습니다.
- `!reset`을 했을 때는 메모의 종류에 따라 다릅니다.

  | 메모 | `!reset` | `!reset all` |
  |---|---|---|
  | 결정이나 후속 조치를 기다리는 것 (`ESCALATE`, 최종 수정 `NOT_DONE`) | **남김** | 버림 |
  | 알아두면 되는 것 (`ACCEPT`) | 버림 | 버림 |

  남긴 메모에는 그때의 원래 요청도 함께 적혀 있어서, `!reset`으로 대화가 지워진 뒤에 결정만 짧게 보내도 오너가 무슨 작업 얘기인지 압니다. 다음 요청이 그 내용과 관계없으면 오너는 메모를 무시합니다.
- 메모는 `NOTE_TTL_HOURS`(기본 24시간)가 지나면 전달되지 않고 버려집니다. 0으로 두면 버리지 않습니다.

무한 루프 방지 (안전 상한)

횟수를 정해 두지 않는 대신, 끝나지 않는 경우에 대비한 넉넉한 상한만 둡니다. 평소에는 여기에 닿기 전에 승인되거나 중재로 넘어갑니다.

| 설정 | 기본값 | 뜻 |
|---|---|---|
| `REVIEW_ROUNDS` | 5 | 오너가 고치거나 반박한 횟수가 여기에 이르면, 진전이 있더라도 중재로 넘김 |
| `FINAL_FIX_ROUNDS` | 3 | 중재 뒤 최종 수정을 이만큼 했는데도 빠진 항목이 남으면 멈추고 알림 |

중재 판정 자체는 한 번입니다. 상한을 올리면 더 끈질기게 맞추지만, 수정·검토마다 Claude를 한 번씩 더 실행하므로 사용량도 그만큼 늘어납니다. 걱정되면 `DAILY_RUN_LIMIT`으로 하루 실행 횟수를 제한하세요.

읽기 전용 보장 (실제 Claude Code에서 확인함)

- 리뷰어·중재자에게는 `Read`, `Glob`, `Grep`만 불러옵니다. 쓰기 도구와 셸은 **아예 존재하지 않습니다.**
- 추가로 `Edit`, `Write` 등을 금지 규칙으로 막고, 승인이 필요한 요청은 모두 자동 거부(`dontAsk`)합니다.
- `REVIEW_TOOLS`·`ARBITER_TOOLS`에 쓰기 도구나 범위 없는 `Bash`를 넣으면 봇이 시작을 거부합니다.
- 작업 폴더가 git 저장소면, 리뷰어·중재자 실행 전후를 비교해서 파일이 바뀌었을 때 경고합니다.

`REVIEW_MODE=always`로 두면 모든 작업에 검토가 붙습니다. 검토·수정·중재마다 Claude를 한 번 더 실행하므로 사용량이 2~4배 들고, 지적이 여러 번 이어지면 그보다 더 듭니다.
작업 폴더를 git 저장소로 만들어 두세요. 변경 감지, 검토 생략, 읽기 전용 확인이 모두 git 기준입니다.
리뷰어는 커밋되지 않은 변경 전체를 봅니다. 작업을 맡기기 전에 기존 변경을 커밋해 두면 검토가 정확해집니다.

### 스케줄러

```
!schedule 09:00 테스트 돌리고 실패한 것만 알려줘     # 매일
!schedule 평일 18:30 오늘 변경사항 요약해줘
!schedule 월,수,금 08:00 !review 의존성 업데이트 확인  # 예약 + 검토
!schedule list
!schedule del 2
```

- 예약을 만든 채널에 결과가 올라옵니다.
- 시간은 `TIMEZONE`(기본 Asia/Seoul) 기준이고, 봇이 켜져 있어야 실행됩니다.
- 예약 작업도 그 채널 세션을 이어서 씁니다. 독립적으로 돌리려면 예약 전용 채널을 따로 만드세요.
- **겹치면 건너뜁니다.** 예약 시각이 됐는데 같은 채널의 앞선 예약 작업이 아직 끝나지 않았으면, 이번 예약은 실행하지 않고 "건너뛰었어요"라고 알립니다. 밀린 작업이 줄줄이 쌓여 한꺼번에 도는 일을 막기 위해서입니다.
  - 같은 시각에 걸어 둔 예약들은 건너뛰지 않고 차례로 모두 실행합니다.
  - 직접 지시한 작업이 돌고 있을 때는 건너뛰지 않고, 그 작업이 끝난 뒤에 실행합니다.
  - 예전처럼 기다렸다가 모두 실행하게 하려면 `SCHEDULE_OVERLAP=queue`로 바꾸세요.

### 컨텍스트 관리

Claude Code는 오래 쓰면 대화, 연 파일, 지침이 계속 쌓여서 둔해집니다. 이 두 개로 관리하세요.

```
!context
!compact 결정 사항과 수정한 파일만 남겨
!compact --show          # 요약 내용도 보기
```

- `!context`: 컨텍스트가 몇 % 찼는지, 매 요청마다 읽히는 `CLAUDE.md` 크기를 보여줍니다.
- `!compact`: 남길 기준을 같이 적으면 그 기준으로 요약하고 새 세션으로 넘어갑니다. 안 하면 기준을 넘었을 때 봇이 자동으로 요약합니다.
- 컨텍스트가 `CONTEXT_WARN_PCT`(기본 70%)를 넘으면 답장 아래에 정리하라는 안내가 붙습니다.

### 토큰 절약

| 기능 | 설정 | 설명 |
|---|---|---|
| 필요한 도구만 불러오기 | `MINIMAL_TOOLS` | 적힌 도구만 불러오고 MCP·브라우저 도구는 제외. 테스트 환경에서 요청당 기본 입력이 약 42k → 약 7k 토큰으로 줄었음 (환경마다 다름) |
| 용도별 모델 | `MODEL`, `REVIEW_MODEL`, `ARBITER_MODEL`, `SCHEDULE_MODEL` | 리뷰어는 sonnet이 기본. 단순 예약 작업은 `SCHEDULE_MODEL=haiku` 추천 |
| 세션 자동 압축 | `COMPACT_AFTER_RUNS`, `COMPACT_AFTER_TOKENS` | 세션이 길어지면 요약만 남기고 새 세션으로. 매 요청마다 긴 대화 기록을 다시 읽는 비용을 줄임 |
| 수동 압축 | `!compact` | 주제를 바꾸기 전에 쓰면 좋음. 완전히 새로 시작하려면 `!reset` |
| 변경 없으면 검토 생략 | `REVIEW_SKIP_IF_NO_CHANGES` | git 기준으로 파일이 안 바뀌었으면 검토를 건너뜀 |
| 검토 범위 제한 | `REVIEW_DIFF_MAX_CHARS`, `REPORT_MAX_CHARS` | 봇이 변경 내역을 직접 넘겨줘서 리뷰어가 도구를 덜 씀 |
| 예약 작업 새 세션 | `SCHEDULE_NEW_SESSION` | 예약 작업이 채팅 기록을 끌고 다니지 않음 |
| 하루 한도 | `DAILY_RUN_LIMIT` | 실수로 반복 실행되는 걸 막음 |
| 사용량 확인 | `!usage`, `SHOW_USAGE` | 답장마다 입력·출력 토큰 표시, `usage.json`에 30일 보관 |

추가 팁
- 작업 폴더에 짧은 `CLAUDE.md`를 두고 프로젝트 구조와 규칙을 적어 두면, 매번 파일을 뒤지는 턴이 줄어듭니다. 길게 쓰면 오히려 매 요청마다 읽는 양이 늘어나니 짧게.
- 요청은 구체적으로: "로그인 고쳐줘"보다 "src/auth.py의 login()에서 빈 비밀번호 처리" 쪽이 훨씬 적게 씁니다.
- 캐시 적중률(`!usage`)이 낮으면 세션을 너무 자주 리셋하고 있다는 뜻입니다.
- 세션 도중에 `MODEL`이나 `ALLOWED_TOOLS`를 바꾸면 캐시가 깨져서 그 세션의 대화를 통째로 다시 읽습니다. 바꾼 뒤에는 `!reset`이나 `!compact`를 하세요. (요약도 같은 이유로 오너와 같은 모델로 실행합니다.)

## 보안 원칙

- `ALLOWED_USER_IDS`가 비어 있으면 봇이 시작되지 않습니다.
- **작업 폴더 제한**: 에이전트는 `WORKING_DIR` 안에서만 파일을 읽고 수정합니다. 폴더 밖 읽기·쓰기는 거부됩니다 (실제로 확인함). 홈 폴더 전체를 `WORKING_DIR`로 지정하지 마세요.
- **비밀 파일**: `.env`는 모든 에이전트가 읽지 못하게 막혀 있습니다 (`DENY_RULES`). 봇 폴더와 작업 폴더는 따로 두세요.
- **첨부 파일**: 허용된 사용자가 보낸 것만 처리하고, 디스코드의 첨부 주소에서만 내려받습니다. 이미지는 내용을 확인한 뒤 저장하고, 파일 이름은 안전한 글자로 바꿉니다.
- **역할별 권한**: 쓰기 권한은 오너에게만 있습니다. 리뷰어와 중재자는 읽기 전용입니다.
- **셸 실행**: 기본값은 꺼져 있습니다. 필요하면 `ALLOWED_TOOLS`에 `Bash(npm test *)`처럼 범위를 지정해 추가하세요. 범위 없는 `Bash`는 작업 폴더 제한을 무력화합니다.
- **채팅 승인**: 기본값은 꺼져 있습니다. 켜면 허용된 사용자만 버튼을 누를 수 있고, 응답이 없으면 거부하며, `DENY_RULES`는 버튼으로도 풀리지 않습니다. 다만 '허용'을 누르면 작업 폴더 밖의 명령도 실행되므로, 켜기 전에 "채팅에서 허용·거부하기"의 주의 사항을 읽으세요.
- `bypassPermissions` 모드는 막아 두었습니다.
- `.env`는 절대 Git에 올리지 마세요. 토큰이 새면 즉시 Reset Token. (`.gitignore`에 `.env`와 상태 파일이 들어 있습니다.)
- 메시지는 Claude에 표준 입력으로 전달되어, `--`로 시작하는 메시지가 실행 옵션으로 해석되지 않습니다.
- 모든 요청과 예약 실행은 `audit.log`에 기록됩니다.
- 환경에 `ANTHROPIC_API_KEY`가 있어도 자동 제거해서 구독으로만 동작합니다.

## 알아둘 점

- **신뢰하는 폴더만 쓰세요.** Claude Code는 `-p` 실행에서 작업 폴더의 `.claude/settings.json`에 있는 훅을 확인 없이 실행합니다. 남이 만든 저장소를 `WORKING_DIR`로 쓰기 전에 `.claude` 폴더를 확인하세요.
- **내 Claude Code 설정이 그대로 적용됩니다.** `~/.claude/settings.json`에 넓은 허용 규칙(예: `Bash` 전체 허용)이 있으면 봇에도 적용됩니다.
- **`--bare` 기본값 변경 예고.** Claude Code 문서는 앞으로 `-p`의 기본이 `--bare`가 될 것이라고 안내합니다. `--bare`는 구독 로그인을 읽지 않으므로, 그 변경이 적용되면 이 봇이 인증 오류를 낼 수 있습니다. Claude Code를 업데이트한 뒤 봇이 갑자기 실패하면 이것부터 확인하세요.
- **컨텍스트 창 크기**는 모델이 알려주는 값을 씁니다. 창이 커도 대화가 길수록 매 요청이 비싸지므로 `COMPACT_AFTER_TOKENS`에서 자동 압축합니다.
- 봇이 꺼져 있던 시간의 예약 작업은 건너뜁니다.
- **진행 상황 표시와 채팅 승인**은 Claude Code의 스트림 출력(`--output-format stream-json`)과 권한 요청 전달 기능을 씁니다. Claude Code 2.1.331에서 확인했습니다. Claude Code를 업데이트한 뒤 이 기능들이 이상하게 동작하면 `PROGRESS=off`, `APPROVALS=off`로 끄면 예전 방식으로 실행됩니다.
- 봇이 디스코드에서 상태 메시지를 고치고 지우는 것, 버튼을 누르는 것은 실제 디스코드 서버에서 아직 확인하지 못했습니다 (디스코드를 흉내 낸 대역으로만 확인). 처음 켤 때 한 번 직접 확인해 보세요.
