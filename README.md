# Claude Code 디스코드 에이전트

디스코드에서 메시지를 보내면, PC에 로그인된 Claude Code(구독 계정)가 작업하고 결과를 답장합니다.

Claude Code **2.1.330**에서 실제로 실행해 확인했습니다. 2.1.259 이상이 필요합니다 (`claude --version`, 업데이트는 `claude update`).

## 준비

1. **Claude Code 로그인**
   ```bash
   claude auth login
   claude auth status   # loggedIn: true 확인
   ```
2. **디스코드 봇 만들기**
   - https://discord.com/developers/applications → New Application → Bot
   - **Reset Token**으로 토큰 발급
   - **Message Content Intent** 켜기
   - OAuth2 → URL Generator에서 `bot` 선택, 권한은 Send Messages / Read Message History만
   - 생성된 URL로 본인 서버에 초대
3. **본인 사용자 ID 확인**: 디스코드 설정 → 고급 → 개발자 모드 켜기 → 내 프로필 우클릭 → ID 복사

## 설치·실행

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # 값 채우기
chmod 600 .env
mkdir -p ~/claude-workspace && cd ~/claude-workspace && git init   # 작업 폴더를 git 저장소로
python bot.py
```

Windows (PowerShell)

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
python bot.py
```

## 사용법

- 봇에게 DM, 멘션, 또는 `ALLOWED_CHANNEL_IDS` 채널에 메시지
- `!reset` 세션 초기화 · `!cancel` 작업 중단 · `!status` 상태 · `!usage` 사용량 · `!help` 명령어 목록
- `!context` 컨텍스트가 얼마나 찼는지 · `!compact [남길 내용]` 요약 후 새로 시작
- 같은 채널에서는 대화가 이어집니다.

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

1. 오너가 작업
2. 리뷰어가 검토 → 승인하면 끝
3. 지적이 있으면 오너가 수정 → 다시 검토 (`REVIEW_ROUNDS`회까지)
4. 아래 경우에 **중재자**가 개입해서 판정하고 종료
   - 반복 한도까지 갔는데도 리뷰어가 승인하지 않음
   - 오너가 지적을 받아들이지 않음 (수정 요청에 파일 변경이 없음)

중재자 판정

- `ACCEPT`: 오너의 작업을 그대로 확정
- `FIX`: 중재자가 고른 항목만 오너가 **마지막으로** 수정하고 종료 (추가 검토 없음)
- `ESCALATE`: 사람이 결정하도록 넘김

무한 루프 방지: 검토는 최대 `REVIEW_ROUNDS+1`회, 중재는 1회, 중재 후 수정은 1회로 고정되어 있어 어떤 경우에도 끝납니다.

읽기 전용 보장 (실제 Claude Code에서 확인함)

- 리뷰어·중재자에게는 `Read`, `Glob`, `Grep`만 불러옵니다. 쓰기 도구와 셸은 **아예 존재하지 않습니다.**
- 추가로 `Edit`, `Write` 등을 금지 규칙으로 막고, 승인이 필요한 요청은 모두 자동 거부(`dontAsk`)합니다.
- `REVIEW_TOOLS`·`ARBITER_TOOLS`에 쓰기 도구나 범위 없는 `Bash`를 넣으면 봇이 시작을 거부합니다.
- 작업 폴더가 git 저장소면, 리뷰어·중재자 실행 전후를 비교해서 파일이 바뀌었을 때 경고합니다.

`REVIEW_MODE=always`로 두면 모든 작업에 검토가 붙습니다. 검토·중재마다 Claude를 한 번 더 실행하므로 사용량이 2~4배 듭니다.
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
- **역할별 권한**: 쓰기 권한은 오너에게만 있습니다. 리뷰어와 중재자는 읽기 전용입니다.
- **셸 실행**: 기본값은 꺼져 있습니다. 필요하면 `ALLOWED_TOOLS`에 `Bash(npm test *)`처럼 범위를 지정해 추가하세요. 범위 없는 `Bash`는 작업 폴더 제한을 무력화합니다.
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
