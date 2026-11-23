"""
디스코드 → Claude Code(구독 로그인) 에이전트 봇

- 허용된 디스코드 사용자 ID만 명령 가능
- 채널마다 Claude 세션을 이어감 (--resume)
- 채널당 한 번에 하나의 작업만 실행
- 기본은 파일 읽기/수정만 허용, Bash는 .env에서 켜야 함
- 스케줄러: 정해진 시간에 작업을 실행하고 결과를 채널에 보냄
- 역할별 권한: 오너(쓰기 가능) · 리뷰어(읽기 전용) · 중재자(읽기 전용)
- 검토: 오너가 작업하면 리뷰어가 확인하고, 지적이 있으면 오너가 고침.
        합의가 안 되면 중재자가 판정하고 종료 (무한 루프 방지)
- 토큰 절약: 필요한 도구만 불러오기, 용도별 모델 분리, 세션 자동 압축(요약 인계),
            변경 없으면 검토 생략, 예약 작업은 새 세션, 하루 실행 한도, 사용량 기록

Claude Code 2.1.330에서 실제로 실행해 확인함 (2.1.259 이상 필요).

명령어
  아무 메시지                     → Claude에게 작업 전달
  !review <작업>                  → 작업 후 검토 에이전트까지 실행
  !schedule 09:00 <작업>          → 매일 09:00 실행
  !schedule 평일 09:00 <작업>     → 월~금 (주말 / 매일 / 월,수,금 도 가능)
  !schedule 09:00 !review <작업>  → 예약 작업에도 검토 적용
  !schedule list / !schedule del <번호>
  !context                        → 컨텍스트가 얼마나 찼는지, 매번 읽히는 지침 파일 크기
  !compact [남길 내용] [--show]   → 세션을 요약해서 새 세션으로 넘김
                                    예: !compact 결정 사항과 수정한 파일만 남겨
  !usage                          → 오늘·이번 주 사용량
  !reset / !cancel / !status / !help
"""

import asyncio
import datetime as dt
import json
import logging
import os
import re
import shlex
import shutil
import signal
from pathlib import Path
from zoneinfo import ZoneInfo

import discord
from dotenv import load_dotenv

load_dotenv()

# ── 설정 ──────────────────────────────────────────────
def _ids(name: str) -> set[int]:
    return {int(x) for x in os.environ.get(name, "").split(",") if x.strip()}


def _bool(name: str, default: bool) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


TOKEN = os.environ["DISCORD_BOT_TOKEN"]
ALLOWED_USER_IDS = _ids("ALLOWED_USER_IDS")
ALLOWED_CHANNEL_IDS = _ids("ALLOWED_CHANNEL_IDS")
WORKING_DIR = Path(os.environ.get("WORKING_DIR", "~/claude-workspace")).expanduser()
CLAUDE_BIN = os.environ.get("CLAUDE_BIN", "claude")
CLAUDE_EXTRA_ARGS = shlex.split(os.environ.get("CLAUDE_EXTRA_ARGS", ""))
PERMISSION_MODE = os.environ.get("PERMISSION_MODE", "acceptEdits")
ALLOWED_TOOLS = os.environ.get("ALLOWED_TOOLS", "Read,Edit,Write,Glob,Grep")
MAX_TURNS = os.environ.get("MAX_TURNS", "30")
TIMEOUT_SEC = int(os.environ.get("TIMEOUT_SEC", "900"))
TZ = ZoneInfo(os.environ.get("TIMEZONE", "Asia/Seoul"))

# 검토 에이전트
REVIEW_MODE = os.environ.get("REVIEW_MODE", "command")  # off | command | always
REVIEW_ROUNDS = int(os.environ.get("REVIEW_ROUNDS", "1"))
REVIEW_TOOLS = os.environ.get(
    "REVIEW_TOOLS", "Read,Glob,Grep"
)
REVIEW_MAX_TURNS = os.environ.get("REVIEW_MAX_TURNS", "15")
REVIEW_SKIP_IF_NO_CHANGES = _bool("REVIEW_SKIP_IF_NO_CHANGES", True)

# 중재자 에이전트: 오너와 리뷰어가 합의하지 못하면 판정을 내림 (읽기 전용)
ARBITER_MODE = os.environ.get("ARBITER_MODE", "on")  # on | off
ARBITER_MODEL = os.environ.get("ARBITER_MODEL", "")  # 비우면 Claude Code 기본값
ARBITER_TOOLS = os.environ.get(
    "ARBITER_TOOLS", "Read,Glob,Grep"
)
ARBITER_MAX_TURNS = os.environ.get("ARBITER_MAX_TURNS", "15")

# 역할별 권한: 오너만 쓰기 가능. 리뷰어·중재자에게는 아래 도구를 명시적으로 금지.
WRITE_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")
READONLY_DENY = ",".join(WRITE_TOOLS)

# 파일 도구는 --allowedTools에 넣지 않는다.
# 넣으면 '어느 경로든 허용'이 되어 작업 폴더 밖(~/.ssh, 봇의 .env 등)까지 읽고 쓸 수 있다.
# 빼 두면 권한 모드가 작업 폴더 안에서만 읽기·수정을 허용하고, 밖은 거부한다.
FILE_TOOLS = {"Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Glob", "Grep"}

# 모든 역할에 적용되는 금지 규칙 (비밀 파일 보호)
DENY_RULES = os.environ.get(
    "DENY_RULES", "Read(./.env),Read(./**/.env),Edit(./.env),Edit(./**/.env)")


def split_tools(tools: str) -> list[str]:
    """쉼표로 나누되 괄호 안의 쉼표는 건드리지 않는다."""
    return [t.strip() for t in re.split(r",(?![^()]*\))", tools) if t.strip()]


def _check_readonly(name: str, tools: str) -> None:
    """읽기 전용 역할의 도구 목록에 쓰기 수단이 섞여 있으면 시작을 거부."""
    for t in split_tools(tools):
        if t.split("(", 1)[0] in WRITE_TOOLS or t == "Bash":
            raise SystemExit(
                f"{name}에 쓰기 가능한 도구 '{t}'가 들어 있습니다. "
                "리뷰어·중재자는 읽기 전용이어야 합니다. "
                "(Bash는 'Bash(git diff *)'처럼 범위를 지정해야 합니다)")


_check_readonly("REVIEW_TOOLS", REVIEW_TOOLS)
_check_readonly("ARBITER_TOOLS", ARBITER_TOOLS)

# 토큰 절약
MODEL = os.environ.get("MODEL", "")                     # 비우면 Claude Code 기본값
REVIEW_MODEL = os.environ.get("REVIEW_MODEL", "sonnet")
SCHEDULE_MODEL = os.environ.get("SCHEDULE_MODEL", "")   # 비우면 MODEL
# 오너가 쓸 수 있는 내장 도구를 ALLOWED_TOOLS에 적힌 것으로만 제한하고 MCP 서버도 불러오지 않음.
# (도구 설명이 줄어 매 요청의 기본 토큰이 크게 줄고, 적지 않은 도구는 아예 쓸 수 없게 됨)
MINIMAL_TOOLS = _bool("MINIMAL_TOOLS", True)
# 리뷰어·중재자에게 프롬프트로 넘겨주는 git 변경 내역 최대 길이
REVIEW_DIFF_MAX_CHARS = int(os.environ.get("REVIEW_DIFF_MAX_CHARS", "12000"))
SCHEDULE_NEW_SESSION = _bool("SCHEDULE_NEW_SESSION", True)
COMPACT_AFTER_RUNS = int(os.environ.get("COMPACT_AFTER_RUNS", "15"))       # 0 = 끔
COMPACT_AFTER_TOKENS = int(os.environ.get("COMPACT_AFTER_TOKENS", "150000"))  # 0 = 끔
REPORT_MAX_CHARS = int(os.environ.get("REPORT_MAX_CHARS", "3000"))
DAILY_RUN_LIMIT = int(os.environ.get("DAILY_RUN_LIMIT", "0"))             # 0 = 무제한
SHOW_USAGE = _bool("SHOW_USAGE", True)
CONTEXT_WINDOW = int(os.environ.get("CONTEXT_WINDOW", "200000"))
CONTEXT_WARN_PCT = int(os.environ.get("CONTEXT_WARN_PCT", "70"))  # 0 = 경고 끔

STATE_DIR = Path(os.environ.get("STATE_DIR", "."))
SESSIONS_FILE = STATE_DIR / "sessions.json"
SCHEDULES_FILE = STATE_DIR / "schedules.json"
USAGE_FILE = STATE_DIR / "usage.json"

_MODES = {"acceptEdits", "auto", "manual", "dontAsk", "plan", "default"}
if PERMISSION_MODE not in _MODES:
    raise SystemExit(f"PERMISSION_MODE '{PERMISSION_MODE}'는 쓸 수 없습니다. "
                     "acceptEdits | manual | dontAsk | plan | auto 중 하나를 쓰세요. "
                     "(bypassPermissions는 작업 폴더 제한이 풀리므로 막아 두었습니다)")

if PERMISSION_MODE not in ("acceptEdits", "auto"):
    print(f"[경고] PERMISSION_MODE={PERMISSION_MODE}: 오너 에이전트가 파일을 수정하지 못합니다. "
          "수정하게 하려면 acceptEdits로 두세요.")

if not ALLOWED_USER_IDS:
    raise SystemExit("ALLOWED_USER_IDS가 비어 있습니다. 본인 디스코드 사용자 ID를 넣으세요.")

CLAUDE_PATH = shutil.which(CLAUDE_BIN)
if not CLAUDE_PATH:
    raise SystemExit(f"'{CLAUDE_BIN}' 실행 파일을 찾을 수 없습니다. Claude Code를 설치하거나 "
                     "CLAUDE_BIN에 전체 경로를 넣으세요.")

WORKING_DIR.mkdir(parents=True, exist_ok=True)
STATE_DIR.mkdir(parents=True, exist_ok=True)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[logging.FileHandler(STATE_DIR / "audit.log", encoding="utf-8"),
              logging.StreamHandler()],
)
log = logging.getLogger("claude-bot")


# ── 상태 저장 ─────────────────────────────────────────
def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save_json(path: Path, data) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


# sessions[channel] = {"id": 세션ID, "runs": 실행 횟수, "carry": 이전 세션 요약}
_raw_sessions = load_json(SESSIONS_FILE, {})
sessions: dict[str, dict] = {
    k: (v if isinstance(v, dict) else {"id": v, "runs": 0}) for k, v in _raw_sessions.items()
}
schedules: list[dict] = load_json(SCHEDULES_FILE, [])
usage: dict[str, dict] = load_json(USAGE_FILE, {})  # 날짜 → 합계
locks: dict[int, asyncio.Lock] = {}
running: dict[int, asyncio.subprocess.Process] = {}
cancelled: set[int] = set()


def lock_for(cid: int) -> asyncio.Lock:
    return locks.setdefault(cid, asyncio.Lock())


def _signal_proc(proc: asyncio.subprocess.Process, force: bool) -> None:
    try:
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGKILL if force else signal.SIGTERM)
        elif force:
            proc.kill()
        else:
            proc.terminate()
    except ProcessLookupError:
        pass


async def stop_proc(proc: asyncio.subprocess.Process, grace: float = 5.0) -> None:
    """Claude를 먼저 정상 종료(SIGTERM)시키고, 안 끝나면 강제 종료.
    SIGTERM을 받으면 Claude Code가 실행 중이던 Bash 명령까지 정리하고 세션을 닫는다."""
    _signal_proc(proc, force=False)
    try:
        await asyncio.wait_for(proc.wait(), timeout=grace)
    except asyncio.TimeoutError:
        _signal_proc(proc, force=True)


def today() -> str:
    return dt.datetime.now(TZ).date().isoformat()


# ── 사용량 기록 ───────────────────────────────────────
def record_usage(data: dict, role: str) -> dict:
    u = data.get("usage") or {}
    rec = {
        "input": u.get("input_tokens", 0) or 0,
        "output": u.get("output_tokens", 0) or 0,
        "cache_read": u.get("cache_read_input_tokens", 0) or 0,
        "cache_write": u.get("cache_creation_input_tokens", 0) or 0,
        "turns": data.get("num_turns", 0) or 0,
    }
    # 현재 컨텍스트 크기 = 마지막 호출 한 번의 입력량 (usage 합계는 여러 턴의 합이라 부풀려짐)
    its = u.get("iterations") or []
    if its:
        last = its[-1]
        rec["ctx"] = ((last.get("input_tokens", 0) or 0)
                      + (last.get("cache_read_input_tokens", 0) or 0)
                      + (last.get("cache_creation_input_tokens", 0) or 0))
    else:
        rec["ctx"] = (rec["input"] + rec["cache_read"] + rec["cache_write"]) // max(1, rec["turns"])
    # 모델이 보고한 컨텍스트 창 크기
    windows = [m.get("contextWindow", 0) or 0 for m in (data.get("modelUsage") or {}).values()]
    rec["window"] = max(windows) if windows else 0
    # 권한이 없어 거부된 도구
    rec["denied"] = sorted({d.get("tool_name", "?") for d in (data.get("permission_denials") or [])})
    day = usage.setdefault(today(), {"runs": 0, "by_role": {}})
    day["runs"] += 1
    r = day["by_role"].setdefault(role, {"runs": 0, "input": 0, "output": 0,
                                         "cache_read": 0, "cache_write": 0})
    r["runs"] += 1
    for k in ("input", "output", "cache_read", "cache_write"):
        r[k] += rec[k]
    # 30일 지난 기록은 정리
    cutoff = (dt.datetime.now(TZ).date() - dt.timedelta(days=30)).isoformat()
    for d in [d for d in usage if d < cutoff]:
        usage.pop(d)
    save_json(USAGE_FILE, usage)
    return rec


def runs_today() -> int:
    return usage.get(today(), {}).get("runs", 0)


def context_tokens(rec: dict) -> int:
    """이번 실행에서 읽은 입력 토큰 합계 (여러 턴 합산)."""
    return rec["input"] + rec["cache_read"] + rec["cache_write"]


def base_tools(tools: str) -> str:
    """'Read,Bash(git diff *)' → 'Read,Bash' (--tools에 넘길 도구 이름 목록)."""
    names: list[str] = []
    for t in split_tools(tools):
        name = t.split("(", 1)[0].strip()
        if name and name not in names:
            names.append(name)
    return ",".join(names)


def window_of(cid: int) -> int:
    """이 채널 세션의 컨텍스트 창 크기 (모델이 보고한 값, 없으면 설정값)."""
    return sessions.get(str(cid), {}).get("window") or CONTEXT_WINDOW


def fmt_k(n: int) -> str:
    return f"{n / 1000:.1f}k" if n >= 1000 else str(n)


# ── Claude 실행 ────────────────────────────────────────
async def run_claude(
    cid: int,
    prompt: str,
    *,
    resume: bool = True,
    tools: str = ALLOWED_TOOLS,
    disallowed: str = "",
    permission_mode: str = PERMISSION_MODE,
    max_turns: str = MAX_TURNS,
    model: str = MODEL,
    role: str = "work",
    minimal: bool = MINIMAL_TOOLS,
    _retried: bool = False,
) -> tuple[str, bool, dict]:
    """Claude Code를 실행하고 (결과 텍스트, 성공 여부, 사용량)을 돌려준다.
    resume=True  → 채널 세션을 이어가고 세션 정보를 저장
    resume=False → 새 세션으로 실행하고 저장하지 않음 (검토·예약·요약용)"""
    if DAILY_RUN_LIMIT and runs_today() >= DAILY_RUN_LIMIT:
        return f"🚫 오늘 실행 한도({DAILY_RUN_LIMIT}회)에 도달했어요.", False, {}

    key = str(cid)
    sess = sessions.get(key, {}) if resume else {}

    # 이전 세션 요약이 있으면 새 세션 첫 메시지에 붙여서 이어감
    if resume and not sess.get("id") and sess.get("carry"):
        prompt = f"[이전 대화 요약]\n{sess['carry']}\n\n[이번 요청]\n{prompt}"

    # 프롬프트는 인자가 아니라 표준 입력으로 넘긴다.
    # ("--"로 시작하는 메시지가 옵션으로 해석되는 것과 길이 제한을 피함)
    cmd = [
        CLAUDE_PATH, "-p",
        "--output-format", "json",
        "--permission-mode", permission_mode,
        # 승인이 필요한 요청은 물어볼 사람이 없으니 바로 거부하고, 재시도하지 않게 함
        "--permission-prompts", "none",
        "--max-turns", max_turns,
    ]
    # 자동 승인 규칙: 범위 없는 파일 도구는 제외 (작업 폴더 제한을 유지하기 위해)
    allow = [t for t in split_tools(tools) if t not in FILE_TOOLS]
    if allow:
        cmd += ["--allowedTools", ",".join(allow)]
    if minimal:
        # 적힌 도구만 불러오고, MCP 서버와 브라우저(Chrome) 도구는 불러오지 않음
        cmd += ["--tools", base_tools(tools), "--strict-mcp-config", "--no-chrome"]
    deny = ",".join(x for x in (disallowed, DENY_RULES) if x)
    if deny:
        cmd += ["--disallowedTools", deny]
    if model:
        cmd += ["--model", model]
    if sess.get("id"):
        cmd += ["--resume", sess["id"]]
    cmd += CLAUDE_EXTRA_ARGS

    # API 키가 있으면 구독 대신 API로 과금되므로 제거, 봇 토큰도 넘기지 않음
    env = {k: v for k, v in os.environ.items()
           if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DISCORD_BOT_TOKEN")}

    proc = await asyncio.create_subprocess_exec(
        *cmd, cwd=WORKING_DIR, env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        start_new_session=(os.name == "posix"),
    )
    running[cid] = proc
    try:
        stdout, stderr = await asyncio.wait_for(
            proc.communicate(input=prompt.encode("utf-8")), timeout=TIMEOUT_SEC)
    except asyncio.TimeoutError:
        await stop_proc(proc)
        await proc.wait()
        return f"⏱️ {TIMEOUT_SEC}초 시간 초과로 중단했어요.", False, {}
    finally:
        running.pop(cid, None)

    if cid in cancelled:
        cancelled.discard(cid)
        return "🛑 중단됨", False, {}

    # 저장된 세션이 사라졌으면(만료·삭제) 세션을 버리고 새로 한 번 더 시도
    if sess.get("id") and not _retried:
        blob = (stderr + stdout).decode(errors="ignore").lower()
        if "no conversation found" in blob or "session not found" in blob:
            log.warning("세션 %s 을(를) 찾을 수 없어 새 세션으로 재시도", sess["id"])
            sessions.pop(key, None)
            save_json(SESSIONS_FILE, sessions)
            return await run_claude(
                cid, prompt, resume=resume, tools=tools, disallowed=disallowed,
                permission_mode=permission_mode, max_turns=max_turns, model=model,
                role=role, minimal=minimal, _retried=True)

    if proc.returncode not in (0, None) and not stdout:
        err = stderr.decode(errors="ignore")[-1500:]
        return f"❌ 실행 실패 (code {proc.returncode})\n```{err}```", False, {}

    try:
        data = json.loads(stdout.decode())
    except json.JSONDecodeError:
        return stdout.decode(errors="ignore") or "(출력 없음)", True, {}

    rec = record_usage(data, role)

    if resume and data.get("session_id"):
        s = sessions.setdefault(key, {})
        s["id"] = data["session_id"]
        s["runs"] = s.get("runs", 0) + 1
        s["last_ctx"] = rec["ctx"]
        if rec["window"]:
            s["window"] = rec["window"]
        s.pop("carry", None)
        save_json(SESSIONS_FILE, sessions)

    result = data.get("result") or ""
    if data.get("subtype") == "error_max_turns":
        result = (result + "\n" if result else "") + (
            f"최대 턴 수({max_turns})에 도달해서 멈췄어요. 이어서 하려면 '계속해줘'라고 보내세요.")
    result = result or "(결과 없음)"
    if data.get("is_error"):
        return "⚠️ " + result, False, rec
    return result, True, rec


def context_hint(cid: int) -> str:
    """컨텍스트가 경고 기준을 넘으면 한 줄 안내."""
    limit = compact_limit(cid)
    if not CONTEXT_WARN_PCT or not limit:
        return ""
    ctx = sessions.get(str(cid), {}).get("last_ctx", 0)
    pct = ctx / limit * 100
    if pct < CONTEXT_WARN_PCT:
        return ""
    return (f"\n-# 🌊 컨텍스트 {fmt_k(ctx)} (자동 압축 기준의 {pct:.0f}%). "
            f"`!compact 남길 내용`으로 정리하면 다음 요청이 가볍고 정확해져요.")


def compact_limit(cid: int) -> int:
    """컨텍스트가 이 크기를 넘으면 자동 압축 (창 크기와 COMPACT_AFTER_TOKENS 중 작은 쪽)."""
    w = window_of(cid)
    return min(w, COMPACT_AFTER_TOKENS) if COMPACT_AFTER_TOKENS else w


def usage_line(rec: dict) -> str:
    if not rec:
        return ""
    out = ""
    if rec.get("denied"):
        out += f"\n-# 🚫 권한이 없어 거부된 도구: {', '.join(rec['denied'])}"
    if SHOW_USAGE:
        out += (f"\n-# 입력 {fmt_k(context_tokens(rec))} (캐시 {fmt_k(rec['cache_read'])}) · "
                f"출력 {fmt_k(rec['output'])} · {rec['turns']}턴")
    return out


# ── 세션 자동 압축 ────────────────────────────────────
SUMMARY_PROMPT = """지금까지의 대화를 다음 세션이 이어받을 수 있게 요약해라.
- 목표와 현재 진행 상태
- 내린 결정과 그 이유
- 수정한 파일 목록
- 남은 할 일
15줄 이내, 군더더기 없이. 도구는 쓰지 말고 바로 답해라."""


def needs_compact(cid: int) -> bool:
    s = sessions.get(str(cid), {})
    if not s.get("id"):
        return False
    if COMPACT_AFTER_RUNS and s.get("runs", 0) >= COMPACT_AFTER_RUNS:
        return True
    if s.get("last_ctx", 0) >= compact_limit(cid) * 0.95:
        return True
    return False


async def compact(cid: int, keep: str = "", *, show: bool = False) -> str:
    """현재 세션을 요약하고 다음 요청부터 새 세션 + 요약으로 시작.
    keep: 꼭 남길 내용 지시 (예: '결정 사항과 수정한 파일만 남겨')"""
    key = str(cid)
    s = sessions.get(key, {})
    if not s.get("id"):
        return "압축할 세션이 없어요."
    before = s.get("last_ctx", 0)
    prompt = SUMMARY_PROMPT
    if keep:
        prompt += f"\n\n[사용자 지시 — 이 기준을 최우선으로]\n{keep}"
    # 요약은 오너와 똑같은 모델·도구 설정으로 실행한다.
    # 모델이나 도구 구성을 바꾸면 프롬프트 캐시가 깨져서, 가장 긴 대화를 통째로 다시 읽게 된다.
    summary, ok, _ = await run_claude(cid, prompt, resume=True, max_turns="1", role="summary")
    if not ok:
        return f"요약에 실패해서 세션을 유지했어요.\n{summary}"
    sessions[key] = {"carry": summary[:4000], "runs": 0, "carry_keep": keep}
    save_json(SESSIONS_FILE, sessions)
    log.info("세션 압축: channel=%s keep=%r", cid, keep[:100])
    msg = (f"🗜️ 세션을 요약해서 새로 시작해요. (약 {fmt_k(before)} → "
           f"요약 {fmt_k(est_tokens(summary))})")
    if show:
        msg += f"\n```\n{summary[:1500]}\n```"
    return msg


# ── 컨텍스트 확인 ─────────────────────────────────────
def est_tokens(text: str) -> int:
    """대략적인 토큰 수 (한글 섞인 텍스트 기준 2.5자 ≈ 1토큰)."""
    return int(len(text) / 2.5)


def bar(pct: float, width: int = 20) -> str:
    filled = min(width, round(pct / 100 * width))
    return "█" * filled + "░" * (width - filled)


def context_report(cid: int) -> str:
    s = sessions.get(str(cid), {})
    lines = ["**📊 컨텍스트 상태**"]

    if s.get("id"):
        ctx = s.get("last_ctx", 0)
        win, limit = window_of(cid), compact_limit(cid)
        pct = ctx / limit * 100 if limit else 0
        lines.append(f"`{bar(pct)}` {fmt_k(ctx)} / 자동 압축 기준 {fmt_k(limit)} ({pct:.0f}%)")
        lines.append(f"모델 컨텍스트 창 {fmt_k(win)} · 세션 실행 {s.get('runs', 0)}회"
                     + (f" (자동 압축 {COMPACT_AFTER_RUNS}회)" if COMPACT_AFTER_RUNS else ""))
    elif s.get("carry"):
        lines.append(f"새 세션 대기 중 · 이전 요약 약 {fmt_k(est_tokens(s['carry']))} 토큰을 이어받음")
    else:
        lines.append("세션 없음 (다음 요청이 새로 시작)")

    # 매 요청마다 자동으로 읽히는 파일
    md_files = [p for p in (WORKING_DIR / "CLAUDE.md", WORKING_DIR / "CLAUDE.local.md",
                            WORKING_DIR / ".claude" / "CLAUDE.md",
                            Path.home() / ".claude" / "CLAUDE.md") if p.is_file()]
    if md_files:
        lines.append("\n**매 요청마다 읽히는 지침 파일**")
        for p in md_files:
            t = est_tokens(p.read_text(encoding="utf-8", errors="ignore"))
            warn = " ⚠️ 길어요" if t > 3000 else ""
            lines.append(f"- `{p}` 약 {fmt_k(t)}{warn}")

    # 조언
    if s.get("id"):
        limit = compact_limit(cid)
        pct = s.get("last_ctx", 0) / limit * 100 if limit else 0
        if pct >= 70:
            lines.append("\n💡 꽤 찼어요. 주제를 바꾸기 전이라면 "
                         "`!compact 결정 사항과 수정한 파일만 남겨`를 추천해요.")
        elif pct >= 40:
            lines.append("\n💡 아직 여유 있어요. 작업 단위가 끝나면 `!compact`로 정리하세요.")

    lines.append("\n-# 크기는 Claude Code가 보고한 마지막 호출의 입력 토큰 수예요. "
                 "항목별 내역은 터미널의 `/context`에서만 볼 수 있어요.")
    return "\n".join(lines)


# ── 오너 · 리뷰어 · 중재자 ────────────────────────────
#   오너    : 작업·수정 담당. 유일하게 쓰기 권한이 있음 (ALLOWED_TOOLS)
#   리뷰어  : 읽기 전용. 오너의 작업을 검토 (REVIEW_TOOLS)
#   중재자  : 읽기 전용. 오너와 리뷰어가 합의하지 못하면 판정 (ARBITER_TOOLS)
REVIEW_PROMPT = """너는 코드 검토자(리뷰어)다. 읽기 전용 권한만 있으니 파일을 수정하려 하지 마라.

[원래 요청]
{task}

[오너 에이전트의 보고]
{report}

[변경 내역]
{changes}

위 변경 내역을 기준으로 검토하고, 더 확인이 필요한 파일만 열어 봐라.
`??`로 표시된 새 파일은 내용이 위에 없으니 직접 열어 봐라. 전체 저장소를 훑지 마라.
요청이 제대로 수행됐는지, 버그·누락·보안 문제가 없는지 실제 파일을 근거로 검토해라.
취향 문제나 요청 범위 밖의 개선은 지적하지 마라.

답변 형식:
- 문제가 있으면 구체적인 문제 목록 (파일명과 이유), 없으면 한 줄
- 마지막 줄은 반드시 아래 둘 중 하나:
VERDICT: APPROVED
VERDICT: CHANGES_REQUESTED
"""

FIX_PROMPT = """리뷰어가 아래 문제를 지적했다. 타당한 지적은 고치고, 동의하지 않는 지적은 이유를 짧게 설명해라.

[검토 의견]
{review}
"""

ARBITER_PROMPT = """너는 중재자다. 오너(작업 담당)와 리뷰어(검토 담당)가 합의하지 못해서 네가 최종 판정을 내린다.
읽기 전용 권한만 있으니 파일을 수정하려 하지 마라.

[중재 사유]
{reason}

[원래 요청]
{task}

[오너의 마지막 보고]
{report}

[리뷰어의 마지막 검토 의견]
{review}

[변경 내역]
{changes}

양쪽 주장만 믿지 말고 위 변경 내역과 실제 파일을 직접 확인해라.
판단 기준은 '원래 요청이 올바르고 안전하게 수행됐는가'다. 취향·범위 밖 지적은 기각해라.

답변 형식:
- 쟁점별로 누구 말이 맞는지 한두 줄씩
- FIX라면 오너가 반드시 고쳐야 할 항목만 번호 목록으로 (그 외 지적은 기각)
- 마지막 줄은 반드시 아래 셋 중 하나:
RULING: ACCEPT      (오너의 현재 작업을 그대로 확정)
RULING: FIX         (위 목록만 오너가 마지막으로 수정)
RULING: ESCALATE    (사람의 결정이 필요 — 이유를 적어라)
"""

FINAL_FIX_PROMPT = """중재자가 최종 판정을 내렸다. 아래 '반드시 고쳐야 할 항목'만 수정해라.
이것이 마지막 수정이며 이후 추가 검토는 없다. 목록에 없는 것은 건드리지 마라.

[중재 판정]
{ruling}
"""


def verdict(text: str) -> str:
    m = re.findall(r"VERDICT:\s*(APPROVED|CHANGES_REQUESTED)", text)
    return m[-1] if m else "UNKNOWN"


def ruling_of(text: str) -> str:
    m = re.findall(r"RULING:\s*(ACCEPT|FIX|ESCALATE)", text)
    return m[-1] if m else "UNKNOWN"


def clip(text: str, n: int = REPORT_MAX_CHARS) -> str:
    return text if len(text) <= n else text[:n] + "\n…(생략)"


async def _git(*args: str) -> tuple[int, bytes]:
    proc = await asyncio.create_subprocess_exec(
        "git", *args, cwd=WORKING_DIR,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    out, _ = await proc.communicate()
    return proc.returncode or 0, out


async def git_snapshot() -> str | None:
    """작업 폴더의 변경 상태 지문. git 저장소가 아니면 None.
    추적 파일은 diff로, 새로 만든(미추적) 파일은 크기·수정시각으로 비교한다."""
    try:
        code, status = await _git("status", "--porcelain")
        if code != 0:
            return None
        _, diff = await _git("diff", "HEAD")
        _, others = await _git("ls-files", "--others", "--exclude-standard", "-z")
    except FileNotFoundError:
        return None
    untracked = []
    for name in others.decode(errors="ignore").split("\0"):
        if not name:
            continue
        try:
            st = (WORKING_DIR / name).stat()
            untracked.append(f"{name}:{st.st_size}:{st.st_mtime_ns}")
        except OSError:
            untracked.append(f"{name}:gone")
    return "\n".join([status.decode(errors="ignore"), diff.decode(errors="ignore"), *untracked])


async def git_changes_text() -> str:
    """리뷰어·중재자에게 넘길 변경 내역 (git status + diff). 길면 자른다."""
    try:
        code, status = await _git("status", "--porcelain")
        if code != 0:
            raise FileNotFoundError
        _, diff = await _git("diff", "HEAD")
    except FileNotFoundError:
        return "(git 저장소가 아니라 변경 내역을 줄 수 없다. 관련 파일을 직접 열어 확인해라.)"
    text = ("$ git status --porcelain\n" + (status.decode(errors="ignore") or "(변경 없음)\n")
            + "\n$ git diff HEAD\n" + (diff.decode(errors="ignore") or "(추적 중인 파일의 변경 없음)\n"))
    if len(text) > REVIEW_DIFF_MAX_CHARS:
        text = text[:REVIEW_DIFF_MAX_CHARS] + "\n…(생략됨. 나머지는 파일을 직접 열어 확인해라.)"
    return text


async def run_readonly(cid: int, prompt: str, *, tools: str, model: str,
                       max_turns: str, role: str) -> tuple[str, bool, dict, str]:
    """리뷰어·중재자 실행. 쓰기 도구를 명시적으로 금지하고,
    실행 전후 git 상태를 비교해 파일이 바뀌었으면 경고를 돌려준다."""
    before = await git_snapshot()
    text, ok, rec = await run_claude(
        cid, prompt, resume=False, tools=tools, disallowed=READONLY_DENY,
        permission_mode="dontAsk", max_turns=max_turns, model=model, role=role,
        minimal=True,  # 읽기 전용 역할은 항상 적힌 도구만 불러옴 (쓰기 도구 자체가 없음)
    )
    warn = ""
    if before is not None and await git_snapshot() != before:
        log.warning("읽기 전용 역할(%s) 실행 중 파일 변경 감지: channel=%s", role, cid)
        warn = "\n⚠️ 읽기 전용 에이전트 실행 중에 파일이 바뀌었어요. 직접 확인해 주세요."
    return text, ok, rec, warn


async def owner_run(cid: int, prompt: str, *, resume: bool, model: str,
                    task: str = "") -> tuple[str, bool, dict]:
    """오너 실행. 예약 작업처럼 세션을 잇지 않는 경우엔 원래 요청을 같이 넘긴다."""
    if not resume and task:
        prompt = f"[원래 요청]\n{clip(task, 1500)}\n\n" + prompt
    return await run_claude(cid, prompt, resume=resume, model=model, role="work")


async def arbitrate(cid: int, task: str, report: str, review: str, reason: str,
                    post, *, resume: bool, model: str) -> None:
    """중재자가 판정하고 루프를 끝낸다. 어떤 판정이든 여기서 반드시 종료된다."""
    if ARBITER_MODE == "off":
        await post(f"↩️ {reason}. 남은 지적은 직접 확인해 주세요.")
        return

    text, ok, rec, warn = await run_readonly(
        cid, ARBITER_PROMPT.format(reason=reason, task=clip(task, 1500),
                                   report=clip(report), review=clip(review),
                                   changes=await git_changes_text()),
        tools=ARBITER_TOOLS, model=ARBITER_MODEL, max_turns=ARBITER_MAX_TURNS,
        role="arbiter",
    )
    r = ruling_of(text) if ok else "UNKNOWN"
    await post(f"⚖️ **중재** ({r}) · 사유: {reason}\n{text}{usage_line(rec)}{warn}")
    log.info("중재: channel=%s reason=%s ruling=%s", cid, reason, r)

    if r == "ACCEPT":
        await post("-# 중재 결과 오너의 작업을 그대로 확정했어요.")
    elif r == "FIX":
        result, _, frec = await owner_run(
            cid, FINAL_FIX_PROMPT.format(ruling=clip(text)),
            resume=resume, model=model, task=task)
        await post(f"🛠️ **최종 수정**\n{result}{usage_line(frec)}\n"
                   "-# 중재 판정에 따른 마지막 수정이라 추가 검토 없이 종료해요.")
    else:
        await post("🙋 중재자가 결론을 내리지 못했어요. 직접 확인하고 결정해 주세요.")


async def run_with_review(cid: int, task: str, post, *, resume: bool, model: str) -> None:
    """오너 작업 → 리뷰어 검토 → (지적 시) 오너 수정 → 재검토.
    합의가 안 되면 중재자가 판정하고 종료한다.

    종료 보장: 검토는 최대 REVIEW_ROUNDS+1회, 오너 수정은 최대 REVIEW_ROUNDS회,
    중재는 최대 1회, 중재 후 최종 수정은 최대 1회."""
    before = await git_snapshot()
    result, ok, rec = await owner_run(cid, task, resume=resume, model=model)
    await post(f"🛠️ **오너 작업 결과**\n{result}{usage_line(rec)}")
    if not ok:
        return

    if REVIEW_SKIP_IF_NO_CHANGES and before is not None:
        if await git_snapshot() == before:
            await post("-# 파일 변경이 없어서 검토를 생략했어요.")
            return

    for rnd in range(1, REVIEW_ROUNDS + 2):
        review, rok, rrec, warn = await run_readonly(
            cid, REVIEW_PROMPT.format(task=clip(task, 1500), report=clip(result),
                                      changes=await git_changes_text()),
            tools=REVIEW_TOOLS, model=REVIEW_MODEL, max_turns=REVIEW_MAX_TURNS,
            role="review",
        )
        v = verdict(review)
        await post(f"🔍 **리뷰어 검토 {rnd}차** ({v})\n{review}{usage_line(rrec)}{warn}")
        if not rok or v == "APPROVED":
            return

        # 반복 한도 도달 → 중재
        if rnd > REVIEW_ROUNDS:
            await arbitrate(cid, task, result, review,
                            f"검토·수정을 {REVIEW_ROUNDS}회 반복했지만 합의하지 못함",
                            post, resume=resume, model=model)
            return

        snap = await git_snapshot()
        result, ok, rec = await owner_run(
            cid, FIX_PROMPT.format(review=clip(review)),
            resume=resume, model=model, task=task)
        await post(f"🛠️ **오너 수정 {rnd}차**\n{result}{usage_line(rec)}")
        if not ok:
            return

        # 오너가 아무것도 고치지 않음(지적 거부) → 재검토해도 같은 결과이므로 바로 중재
        if snap is not None and await git_snapshot() == snap:
            await arbitrate(cid, task, result, review,
                            "오너가 리뷰어의 지적을 받아들이지 않음 (파일 변경 없음)",
                            post, resume=resume, model=model)
            return


async def execute(cid: int, text: str, post, *, scheduled: bool = False) -> None:
    """메시지/예약 공통 실행 진입점."""
    use_review = False
    if text.startswith("!review"):
        text = text[len("!review"):].strip()
        use_review = REVIEW_MODE != "off"
    elif REVIEW_MODE == "always":
        use_review = True
    if not text:
        await post("작업 내용을 적어 주세요.")
        return

    resume = not (scheduled and SCHEDULE_NEW_SESSION)
    model = (SCHEDULE_MODEL or MODEL) if scheduled else MODEL

    if resume and needs_compact(cid):
        await post(await compact(cid))

    cancelled.discard(cid)
    if use_review:
        await run_with_review(cid, text, post, resume=resume, model=model)
    else:
        result, _, rec = await run_claude(
            cid, text, resume=resume, model=model,
            role="schedule" if scheduled else "work",
        )
        await post(result + usage_line(rec) + (context_hint(cid) if resume else ""))


# ── 스케줄러 ──────────────────────────────────────────
DAY_NAMES = {"월": 0, "화": 1, "수": 2, "목": 3, "금": 4, "토": 5, "일": 6}
DAY_PRESETS = {"매일": list(range(7)), "평일": [0, 1, 2, 3, 4], "주말": [5, 6]}
WEEKDAY_LABEL = "월화수목금토일"


def parse_days(token: str) -> list[int] | None:
    if token in DAY_PRESETS:
        return DAY_PRESETS[token]
    parts = [p.strip() for p in token.split(",")]
    if parts and all(p in DAY_NAMES for p in parts):
        return sorted({DAY_NAMES[p] for p in parts})
    return None


def parse_schedule(arg: str) -> tuple[list[int], str, str] | None:
    """'[요일] HH:MM 작업' → (요일 목록, 'HH:MM', 작업)"""
    days = DAY_PRESETS["매일"]
    head = arg.split(maxsplit=1)
    if head and (d := parse_days(head[0])) is not None:
        days = d
        arg = head[1] if len(head) > 1 else ""
    tokens = arg.split(maxsplit=1)
    if len(tokens) < 2 or not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", tokens[0]):
        return None
    hh, mm = tokens[0].split(":")
    return days, f"{int(hh):02d}:{mm}", tokens[1].strip()


def describe(s: dict) -> str:
    days = s["days"]
    if days == DAY_PRESETS["매일"]:
        dl = "매일"
    elif days == DAY_PRESETS["평일"]:
        dl = "평일"
    elif days == DAY_PRESETS["주말"]:
        dl = "주말"
    else:
        dl = ",".join(WEEKDAY_LABEL[d] for d in days)
    return f"`#{s['id']}` {dl} {s['time']} — {s['prompt'][:80]}"


async def scheduler_loop() -> None:
    await client.wait_until_ready()
    log.info("스케줄러 시작 (%s)", TZ)
    while not client.is_closed():
        now = dt.datetime.now(TZ)
        d, hm = now.date().isoformat(), now.strftime("%H:%M")
        for s in schedules:
            if s["time"] == hm and now.weekday() in s["days"] and s.get("last_run") != d:
                s["last_run"] = d
                save_json(SCHEDULES_FILE, schedules)
                asyncio.create_task(run_scheduled(s))
        await asyncio.sleep(20)


async def run_scheduled(s: dict) -> None:
    cid = s["channel_id"]
    log.info("예약 실행: #%s channel=%s", s["id"], cid)
    try:
        channel = client.get_channel(cid) or await client.fetch_channel(cid)

        async def post(text: str):
            for part in chunk(text):
                await channel.send(part)

        async with lock_for(cid):
            await post(f"⏰ 예약 작업 `#{s['id']}` 시작: {s['prompt'][:100]}")
            try:
                await execute(cid, s["prompt"], post, scheduled=True)
            except Exception as e:
                log.exception("예약 작업 #%s 오류", s["id"])
                await post(f"❌ 예약 작업 `#{s['id']}` 중 오류: `{type(e).__name__}: {e}`")
    except Exception:
        log.exception("예약 작업 #%s 를 시작하지 못함 (채널 접근 실패?)", s["id"])


async def handle_schedule_cmd(message: discord.Message, arg: str) -> None:
    cid = message.channel.id
    if arg in ("", "list"):
        mine = [s for s in schedules if s["channel_id"] == cid]
        await message.reply("\n".join(describe(s) for s in mine) or "예약된 작업이 없어요.")
        return
    if arg.startswith("del"):
        target = arg[3:].strip().lstrip("#")
        before = len(schedules)
        schedules[:] = [s for s in schedules
                        if not (str(s["id"]) == target and s["channel_id"] == cid)]
        save_json(SCHEDULES_FILE, schedules)
        await message.reply("🗑️ 삭제했어요." if len(schedules) < before else "해당 번호가 없어요.")
        return

    parsed = parse_schedule(arg)
    if not parsed:
        await message.reply(
            "형식: `!schedule [매일|평일|주말|월,수,금] HH:MM 작업`\n"
            "예: `!schedule 평일 09:00 테스트 돌리고 실패한 것만 알려줘`"
        )
        return
    days, hm, prompt = parsed
    new_id = max((s["id"] for s in schedules), default=0) + 1
    s = {"id": new_id, "channel_id": cid, "days": days, "time": hm,
         "prompt": prompt, "created_by": message.author.id}
    schedules.append(s)
    save_json(SCHEDULES_FILE, schedules)
    log.info("예약 추가: %s", s)
    await message.reply(f"✅ 예약했어요: {describe(s)} ({TZ.key})")


def usage_report() -> str:
    def total(days: list[str]) -> dict:
        t = {"runs": 0, "input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
        roles: dict[str, int] = {}
        for d in days:
            day = usage.get(d, {})
            t["runs"] += day.get("runs", 0)
            for role, r in day.get("by_role", {}).items():
                for k in ("input", "output", "cache_read", "cache_write"):
                    t[k] += r.get(k, 0)
                roles[role] = roles.get(role, 0) + r.get("runs", 0)
        t["roles"] = roles
        return t

    now = dt.datetime.now(TZ).date()
    week = [(now - dt.timedelta(days=i)).isoformat() for i in range(7)]
    lines = []
    for label, days in (("오늘", [now.isoformat()]), ("최근 7일", week)):
        t = total(days)
        ctx = t["input"] + t["cache_read"] + t["cache_write"]
        hit = (t["cache_read"] / ctx * 100) if ctx else 0
        roles = ", ".join(f"{k} {v}" for k, v in t["roles"].items()) or "-"
        lines.append(f"**{label}**: {t['runs']}회 ({roles})\n"
                     f"입력 {fmt_k(ctx)} · 출력 {fmt_k(t['output'])} · 캐시 적중 {hit:.0f}%")
    if DAILY_RUN_LIMIT:
        lines.append(f"하루 한도: {runs_today()}/{DAILY_RUN_LIMIT}")
    return "\n".join(lines)


# ── 디스코드 봇 ───────────────────────────────────────
HELP_TEXT = """**명령어**
`(메시지)` Claude에게 작업 전달
`!review 작업` 오너 작업 → 리뷰어 검토 → (필요 시) 중재자 판정
`!schedule [매일|평일|주말|월,수,금] HH:MM 작업` 예약 · `!schedule list` · `!schedule del 번호`
`!context` 컨텍스트 상태 · `!compact [남길 내용] [--show]` 요약 후 새 세션
`!usage` 사용량 · `!status` 상태 · `!cancel` 중단 · `!reset` 세션 초기화"""


def chunk(text: str, size: int = 1900) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)


@client.event
async def setup_hook():
    client.loop.create_task(scheduler_loop())


@client.event
async def on_ready():
    log.info("로그인: %s (허용 사용자 %d명, 예약 %d개, 검토 %s, 모델 %s/%s)",
             client.user, len(ALLOWED_USER_IDS), len(schedules), REVIEW_MODE,
             MODEL or "기본", REVIEW_MODEL or "기본")


@client.event
async def on_message(message: discord.Message):
    if message.author.bot:
        return

    is_dm = isinstance(message.channel, discord.DMChannel)
    mentioned = client.user in message.mentions
    if not (is_dm or mentioned or message.channel.id in ALLOWED_CHANNEL_IDS):
        return
    if message.author.id not in ALLOWED_USER_IDS:
        log.warning("거부: user=%s channel=%s", message.author.id, message.channel.id)
        return  # 응답하지 않음

    text = re.sub(rf"<@!?{client.user.id}>", "", message.content).strip()
    cid = message.channel.id
    log.info("요청: user=%s channel=%s text=%r", message.author.id, cid, text[:200])

    if text in ("!help", "!도움말"):
        await message.reply(HELP_TEXT)
        return
    if text == "!reset":
        sessions.pop(str(cid), None)
        save_json(SESSIONS_FILE, sessions)
        await message.reply("🔄 세션을 초기화했어요.")
        return
    if text == "!cancel":
        proc = running.get(cid)
        if proc:
            cancelled.add(cid)
            await stop_proc(proc)
            await message.reply("🛑 작업을 중단했어요.")
        else:
            await message.reply("실행 중인 작업이 없어요.")
        return
    if text == "!usage":
        await message.reply(usage_report())
        return
    if text == "!context":
        await message.reply(context_report(cid))
        return
    if text == "!status":
        s = sessions.get(str(cid), {})
        n = sum(1 for x in schedules if x["channel_id"] == cid)
        await message.reply(
            f"세션: `{s.get('id', '없음')}` ({s.get('runs', 0)}회, "
            f"마지막 입력 {fmt_k(s.get('last_ctx', 0))})"
            f"{' · 요약 대기 중' if s.get('carry') else ''}\n"
            f"실행 중: {'예' if cid in running else '아니오'}\n"
            f"작업 폴더: `{WORKING_DIR}`\n허용 도구: `{ALLOWED_TOOLS}`\n"
            f"모델: 오너 `{MODEL or '기본'}` · 리뷰어 `{REVIEW_MODEL or '기본'}`\n"
            f"검토 모드: `{REVIEW_MODE}` (최대 {REVIEW_ROUNDS}회 수정) · "
            f"중재자 `{ARBITER_MODE}` (`{ARBITER_MODEL or '기본'}`)\n"
            f"권한: 오너 쓰기 가능 · 리뷰어·중재자 읽기 전용\n예약: {n}개"
        )
        return
    if text.startswith("!schedule"):
        await handle_schedule_cmd(message, text[len("!schedule"):].strip())
        return
    if not text:
        return

    lock = lock_for(cid)
    if lock.locked():
        await message.reply("⏳ 이전 작업이 끝나면 이어서 할게요.")

    first = True

    async def post(out: str):
        nonlocal first
        for part in chunk(out):
            if first:
                await message.reply(part)
                first = False
            else:
                await message.channel.send(part)

    async with lock:
        if text == "!compact" or text.startswith("!compact "):
            keep = text[len("!compact"):].strip()
            show = keep.endswith("--show")
            keep = keep.removesuffix("--show").strip()
            async with message.channel.typing():
                await post(await compact(cid, keep, show=show))
            return
        try:
            async with message.channel.typing():
                await execute(cid, text, post)
            log.info("완료: channel=%s", cid)
        except Exception as e:
            log.exception("작업 중 오류: channel=%s", cid)
            await post(f"❌ 봇 내부 오류: `{type(e).__name__}: {e}`")


if __name__ == "__main__":
    client.run(TOKEN, log_handler=None)
