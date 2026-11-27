// 터미널(cmd, PowerShell, 터미널 앱)에서 물음에 답하면서 .env를 만드는 설정 도우미.
//   npm run setup               물음에 답하며 설정 (지금 값이 있으면 그 값을 기본으로 보여줌)
//   npm run setup -- --show     지금 설정과 각 항목의 설명만 보여줌 (아무것도 바꾸지 않음)
// 토큰 같은 비밀값은 화면에 다시 보여주지 않고, .env 말고는 어디에도 남기지 않는다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { generateSecret, otpauthUri, tightenFiles, verifyTotp, workingDirProblems } from "../security.js";

const BOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── 값 검사 ──────────────────────────────────────────
export const yes = (v) => /^(1|true|yes|on|y|ㅛ|예|네|응)$/i.test(String(v ?? "").trim());
const no = (v) => /^(0|false|no|off|n|ㅜ|아니오|아니요|아니)$/i.test(String(v ?? "").trim());

/** 예/아니오 답을 읽는다. 알아들을 수 없으면 null. */
export function parseYesNo(answer, fallback) {
  const a = String(answer ?? "").trim();
  if (!a) return fallback;
  if (yes(a)) return true;
  if (no(a)) return false;
  return null;
}

/** 봇 토큰 꼴인지. 문제가 있으면 이유를, 없으면 ""를 돌려준다. */
export function tokenProblem(v) {
  const t = String(v ?? "").trim();
  if (!t) return "토큰이 비어 있어요.";
  if (/\s/.test(t)) return "토큰에 빈칸이 들어 있어요. 복사한 값을 그대로 붙여 넣으세요.";
  if (!/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(t)) {
    return "디스코드 봇 토큰 꼴이 아니에요. 개발자 포털의 Bot → Reset Token에서 복사한 값이어야 해요 (점으로 나뉜 세 덩어리).";
  }
  return "";
}

/** '123, 456' → '123,456'. 숫자 ID가 아니면 오류. */
export function parseIds(v, { allowEmpty = false } = {}) {
  const parts = String(v ?? "").split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return allowEmpty ? { value: "" } : { error: "하나 이상 넣어야 해요." };
  const bad = parts.find((p) => !/^\d{15,22}$/.test(p));
  if (bad) return { error: `'${bad.slice(0, 30)}'은(는) 디스코드 ID가 아니에요. ID는 숫자로만 된 17~20자리 값이에요 (개발자 모드를 켜고 '사용자 ID 복사').` };
  return { value: [...new Set(parts)].join(",") };
}

/** ~ 로 시작하는 경로를 홈 폴더 기준으로 푼다. */
export function expandHome(p, home = os.homedir()) {
  const s = String(p ?? "").trim();
  if (s === "~") return home;
  if (s.startsWith("~/") || s.startsWith("~\\")) return path.join(home, s.slice(2));
  return s;
}

/** 비밀값을 화면에 보여줄 때: 끝 4자리만 남긴다. */
export const mask = (v) => {
  const s = String(v ?? "");
  if (!s) return "(없음)";
  return s.length <= 8 ? "****" : `****${s.slice(-4)} (${s.length}자)`;
};

// ── .env 읽고 쓰기 ───────────────────────────────────
/** .env에 적을 값으로 바꾼다. 빈칸이나 #이 있으면 따옴표로 감싼다. */
export function envValue(v) {
  const s = String(v ?? "");
  if (/[\r\n]/.test(s)) throw new Error("값에 줄바꿈을 넣을 수 없어요.");
  if (s === "" || !/[\s#"'`]/.test(s)) return s;
  if (!s.includes("'")) return `'${s}'`;
  if (!s.includes('"')) return `"${s}"`;
  throw new Error("값에 작은따옴표와 큰따옴표를 함께 쓸 수 없어요.");
}

/**
 * .env 내용(text)에서 updates의 항목만 바꾼 새 내용을 돌려준다.
 * 설명 줄과 다른 항목은 그대로 두고, 없는 항목은 맨 끝에 덧붙인다.
 */
export function applyEnv(text, updates) {
  const lines = String(text ?? "").split(/\r?\n/);
  const left = new Map(Object.entries(updates));
  const out = lines.map((line) => {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=/.exec(line);
    if (!m || !left.has(m[1])) return line;
    const v = left.get(m[1]);
    left.delete(m[1]);
    return `${m[1]}=${envValue(v)}`;
  });
  if (left.size) {
    while (out.length && out.at(-1) === "") out.pop();
    out.push("", "# ── 설정 도우미(npm run setup)가 덧붙인 항목 ──");
    for (const [k, v] of left) out.push(`${k}=${envValue(v)}`);
  }
  return out.join("\n").replace(/\n*$/, "\n");
}

/** .env 내용을 { 이름: 값 }으로 읽는다. */
export const readEnv = (text) => parseEnv(String(text ?? ""));

// ── 설정 항목 설명 (--show와 요약에 씀) ───────────────
export const ITEMS = [
  ["필수", "DISCORD_BOT_TOKEN", "봇 토큰. 디스코드 개발자 포털에서 복사한 값", { secret: true }],
  ["필수", "ALLOWED_USER_IDS", "봇을 쓸 수 있는 사람의 디스코드 사용자 ID (쉼표로 여러 명)"],
  ["기본", "WORKING_DIR", "Claude가 작업할 폴더. 봇 폴더와 달라야 하고, 홈 폴더 전체는 안 됨"],
  ["기본", "ALLOWED_CHANNEL_IDS", "멘션 없이 써도 되는 채널 ID. 비우면 DM과 멘션만 받음"],
  ["기본", "MODEL", "쓸 모델 (opus, sonnet, haiku 등). 비우면 Claude Code 기본값"],
  ["알림", "PROGRESS", "작업 중에 무엇을 하는지 상태 메시지로 보여줌"],
  ["알림", "PROGRESS_REPORT_SEC", "작업이 길어지면 이 시간(초)마다 작업 진행 상황을 새 메시지로 알림. 0이면 끔"],
  ["알림", "PERSONAS", "오너·리뷰어·중재자를 각자의 이름으로 표시 (봇에 '웹후크 관리' 권한 필요)"],
  ["검토", "REVIEW_MODE", "command: !review를 붙였을 때만 검토 / always: 항상 검토 / off: 검토 안 함"],
  ["보안", "TOTP_SECRET", "인증 앱 코드 잠금의 비밀값. 있으면 !unlock 코드로 풀어야 봇을 쓸 수 있음", { secret: true }],
  ["보안", "UNLOCK_HOURS", "코드를 한 번 넣으면 풀려 있는 시간"],
  ["보안", "APPROVALS", "허용 목록에 없는 명령을 디스코드 버튼으로 허용·거부 (켜면 '허용' 한 번에 작업 폴더 밖 명령도 실행됨)"],
  ["보안", "REMOTE", "등록한 다른 기기(우분투 데스크탑 등)에 ssh로 접속해 작업. 코드 잠금과 채팅 승인이 함께 필요"],
  ["보안", "WEB", "웹 대시보드. 기기 상태와 보안 점검 결과를 브라우저로 봄 (보기 전용, 인증 앱 코드로 로그인)"],
  ["보안", "WEB_HOST", "웹을 여는 주소. 127.0.0.1(이 PC에서만) 또는 이 PC의 Tailscale 주소(100.x.x.x)"],
  ["보안", "SANDBOX", "셸 명령을 가둬서 ssh 키·브라우저 프로필을 못 읽게 함 (macOS·Linux·WSL2)"],
];

/** 지금 설정을 설명과 함께 보여주는 글. 비밀값은 가린다. defaults는 .env.example의 값. */
export function describeSettings(env, defaults = {}) {
  const out = [];
  let group = "";
  for (const [g, key, desc, opt] of ITEMS) {
    if (g !== group) {
      out.push("", `[${g}]`);
      group = g;
    }
    const has = env[key] !== undefined && env[key] !== "";
    const shown = opt?.secret ? (has ? mask(env[key]) : "(없음)") : has ? env[key] : defaults[key] ? `${defaults[key]} (기본값)` : "(비어 있음)";
    out.push(`  ${key} = ${shown}`, `      ${desc}`);
  }
  return out.join("\n").trimStart();
}

// ── 묻고 답 받기 ─────────────────────────────────────
/**
 * 한 줄씩 묻는 도구. 터미널이 아니어도(파이프로 답을 넣어도) 동작한다.
 * ask(질문, { hidden })은 답을 돌려주고, 입력이 끝났으면 null을 돌려준다.
 */
export function createAsker(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
  const queue = [];
  const waiters = [];
  let closed = false;
  let hidden = false;
  rl.on("line", (line) => (waiters.length ? waiters.shift()(line) : queue.push(line)));
  rl.on("close", () => {
    closed = true;
    while (waiters.length) waiters.shift()(null);
  });
  // 비밀값을 받는 동안에는 친 글자를 화면에 찍지 않는다
  const write = rl._writeToOutput?.bind(rl);
  if (write) rl._writeToOutput = (s) => (hidden && !/[\r\n]/.test(s) ? undefined : write(s));
  return {
    say: (text = "") => output.write(`${text}\n`),
    async ask(question, { hidden: hide = false } = {}) {
      output.write(question);
      hidden = hide && !!input.isTTY;
      const line = queue.length ? queue.shift() : closed ? null : await new Promise((r) => waiters.push(r));
      if (hidden) output.write("\n");
      hidden = false;
      return line === null ? null : line.trim();
    },
    close: () => rl.close(),
  };
}

class Aborted extends Error {}

// ── 설정 도우미 본체 ─────────────────────────────────
/**
 * 물음에 답을 받아 바꿀 항목들을 돌려준다. 저장하지 않기로 했거나 입력이 끊기면 null.
 * io = { say, ask }, current = 지금 .env의 값, defaults = .env.example의 값
 */
export async function runWizard(io, current, defaults, { botDir = BOT_DIR, home = os.homedir(), platform = process.platform, now = () => Date.now() } = {}) {
  const { say } = io;
  const get = (k) => current[k] ?? "";
  const updates = {};
  const val = (k) => (k in updates ? updates[k] : get(k));
  const ask = async (q, opt) => {
    const a = await io.ask(q, opt);
    if (a === null) throw new Aborted();
    return a;
  };
  /** 답이 맞을 때까지 다시 묻는다. check는 { value } 또는 { error }를 돌려준다. */
  const askUntil = async (q, check, opt) => {
    for (;;) {
      const r = check(await ask(q, opt));
      if (!r.error) return r.value;
      say(`  ⚠ ${r.error}`);
    }
  };
  const askYesNo = (q, fallback) =>
    askUntil(`${q} [${fallback ? "Y/n" : "y/N"}] `, (a) => {
      const r = parseYesNo(a, fallback);
      return r === null ? { error: "y 또는 n으로 답해 주세요." } : { value: r };
    });
  const onOff = (k, fallback) => {
    const v = val(k) || defaults[k] || "";
    return v === "" ? fallback : yes(v);
  };

  try {
    say("Claude Code 디스코드 에이전트 설정");
    say("─────────────────────────────────────");
    say("물음에 답하면 .env 파일을 만들어 드려요.");
    say("· 엔터만 누르면 [ ] 안의 값을 그대로 씁니다.");
    say("· 언제든 Ctrl+C로 그만둘 수 있고, 마지막에 '저장'하기 전에는 아무것도 바뀌지 않아요.");
    say("· 여기서 넣은 값은 이 PC의 .env 파일에만 저장됩니다.");

    // 1. 필수
    say("\n[1/6] 봇 토큰");
    say("  디스코드 개발자 포털(https://discord.com/developers/applications) → 내 앱 → Bot → Reset Token에서 복사한 값이에요.");
    say("  비밀번호와 같으니 누구에게도 보여주지 마세요. 입력하는 글자는 화면에 보이지 않아요.");
    if (get("DISCORD_BOT_TOKEN") && !tokenProblem(get("DISCORD_BOT_TOKEN"))) {
      const keep = await askYesNo(`  이미 토큰이 있어요 (${mask(get("DISCORD_BOT_TOKEN"))}). 그대로 쓸까요?`, true);
      if (!keep) updates.DISCORD_BOT_TOKEN = await askUntil("  새 토큰: ", (a) => (tokenProblem(a) ? { error: tokenProblem(a) } : { value: a }), { hidden: true });
    } else {
      updates.DISCORD_BOT_TOKEN = await askUntil("  토큰: ", (a) => (tokenProblem(a) ? { error: tokenProblem(a) } : { value: a }), { hidden: true });
    }

    say("\n[2/6] 봇을 쓸 사람");
    say("  내 디스코드 사용자 ID예요. 디스코드 설정 → 고급 → 개발자 모드를 켠 뒤, 내 프로필을 눌러 '사용자 ID 복사'를 하면 나와요.");
    say("  여기 적힌 사람만 봇에게 일을 시킬 수 있어요. 여러 명이면 쉼표로 나눕니다 (한 명만 두길 권해요).");
    updates.ALLOWED_USER_IDS = await askUntil(`  사용자 ID${get("ALLOWED_USER_IDS") ? ` [${get("ALLOWED_USER_IDS")}]` : ""}: `, (a) => parseIds(a || get("ALLOWED_USER_IDS")));

    // 2. 작업 폴더
    say("\n[3/6] 작업 폴더");
    say("  Claude가 파일을 읽고 고치는 폴더예요. 이 폴더 밖은 건드리지 못해요.");
    say("  봇 폴더와 다른 곳이어야 하고, 홈 폴더 전체는 쓸 수 없어요. 검토 기능은 git 저장소일 때 제대로 동작해요.");
    const defDir = get("WORKING_DIR") || path.join(home, "claude-workspace");
    updates.WORKING_DIR = await askUntil(`  작업 폴더 [${defDir}]: `, (a) => {
      const dir = path.resolve(expandHome(a || defDir, home));
      const stateDir = path.resolve(expandHome(get("STATE_DIR") || botDir, home));
      const problems = workingDirProblems(dir, { botDir, stateDir, envFile: path.join(botDir, ".env"), home });
      return problems.length ? { error: problems[0] } : { value: dir };
    });
    if (!fs.existsSync(updates.WORKING_DIR)) say("  (아직 없는 폴더예요. 봇을 처음 켤 때 만들어져요.)");

    say("\n  멘션 없이 봇이 답할 채널이 있으면 그 채널 ID를 넣으세요. 비우면 DM과 멘션(@봇이름)에만 답해요.");
    updates.ALLOWED_CHANNEL_IDS = await askUntil(`  채널 ID${get("ALLOWED_CHANNEL_IDS") ? ` [${get("ALLOWED_CHANNEL_IDS")}] (지우려면 -)` : " (없으면 엔터)"}: `, (a) =>
      a === "-" ? { value: "" } : parseIds(a || get("ALLOWED_CHANNEL_IDS"), { allowEmpty: true }),
    );

    // 3. 알림과 검토
    say("\n[4/6] 알림과 검토");
    say("  작업 진행 상황: 작업이 길어지면 봇이 먼저 '지금 무엇을 하고 있는지' 새 메시지로 알려줘요.");
    const sec = val("PROGRESS_REPORT_SEC") || defaults.PROGRESS_REPORT_SEC || "120";
    updates.PROGRESS_REPORT_SEC = await askUntil(`  몇 초마다 알릴까요? (0이면 끔, 30 이상) [${sec}]: `, (a) => {
      const n = Number(a || sec);
      return Number.isInteger(n) && (n === 0 || n >= 30) && n <= 3600 ? { value: String(n) } : { error: "0이거나 30~3600 사이의 숫자여야 해요." };
    });
    say("\n  검토: 오너가 작업한 것을 리뷰어가 확인하고, 진전이 멈추면 중재자가 판정해요. 그만큼 사용량이 더 들어요.");
    say("    command = !review를 붙였을 때만   always = 항상   off = 안 함");
    const mode = val("REVIEW_MODE") || defaults.REVIEW_MODE || "command";
    updates.REVIEW_MODE = await askUntil(`  검토 방식 [${mode}]: `, (a) => {
      const v = (a || mode).toLowerCase();
      return ["command", "always", "off"].includes(v) ? { value: v } : { error: "command, always, off 중 하나를 넣어 주세요." };
    });
    say("\n  역할별 이름: 오너·리뷰어·중재자의 글을 각자의 이름으로 올려요. 서버에서 봇에 '웹후크 관리' 권한을 줘야 하고, DM에서는 동작하지 않아요.");
    updates.PERSONAS = String(await askYesNo("  역할별 이름을 켤까요?", onOff("PERSONAS", false)));

    // 4. 코드 잠금
    say("\n[5/6] 인증 앱 코드 잠금 (강력 권장)");
    say("  켜 두면 디스코드에서 !unlock 123456 처럼 휴대폰 인증 앱의 코드를 넣어야 봇을 쓸 수 있어요.");
    say("  디스코드 계정이 도용돼도, 휴대폰이 없으면 봇으로 이 PC를 조작할 수 없게 됩니다.");
    if (get("TOTP_SECRET")) {
      const keep = await askYesNo(`  이미 켜져 있어요 (${mask(get("TOTP_SECRET"))}). 그대로 둘까요?`, true);
      if (!keep) {
        const off = await askYesNo("  코드 잠금을 끌까요? (n을 고르면 새 비밀값으로 다시 만들어요)", false);
        if (off) updates.TOTP_SECRET = "";
        else await setupTotp();
      }
    } else if (await askYesNo("  지금 켤까요?", true)) {
      await setupTotp();
    } else {
      say("  나중에 켜려면 npm run setup 을 다시 실행하세요.");
    }

    async function setupTotp() {
      const secret = generateSecret();
      say("\n  1) 휴대폰 인증 앱(Google Authenticator, Microsoft Authenticator 등)을 열고 '설정 키 입력'(수동 입력)을 고르세요.");
      say("  2) 아래 값을 넣으세요. 이 키는 비밀번호와 같으니 사진을 찍거나 어디에 올리지 마세요.");
      say("       계정 이름: claude-discord-bot");
      say(`       키: ${secret}`);
      say("       종류: 시간 기준");
      say(`     (QR 코드로 등록하려면 이 주소를 '오프라인' QR 생성기에 넣으세요: ${otpauthUri(secret)})`);
      for (let i = 0; i < 3; i++) {
        const code = await ask("  3) 인증 앱에 보이는 6자리 코드를 넣어 등록을 확인하세요: ");
        if (verifyTotp(secret, code.replace(/\s/g, ""), now()) >= 0) { // 틀리면 -1
          say("  ✓ 확인됐어요. 코드 잠금을 켭니다.");
          updates.TOTP_SECRET = secret;
          return;
        }
        say("  ⚠ 코드가 맞지 않아요. 휴대폰 시간이 자동으로 맞춰져 있는지 보고, 새로 바뀐 코드를 넣어 보세요.");
      }
      say("  확인하지 못해서 코드 잠금은 켜지 않았어요 (잠겨서 못 쓰게 되는 일을 막기 위해서예요). 나중에 다시 시도하세요.");
    }

    // 5. 명령 승인과 다른 기기
    const totpOn = !!val("TOTP_SECRET");
    say("\n[6/6] 명령 승인과 다른 기기");
    say("  채팅 승인: 허용 목록에 없는 명령이 필요할 때 디스코드에 [허용] [거부] 버튼으로 물어봐요.");
    say("  ⚠ 켜면 '허용' 한 번에 작업 폴더 밖을 건드리는 명령도 이 PC에서 실행돼요. 꺼 두면 그런 명령은 그냥 거부돼요.");
    if (!totpOn) say("  ⚠ 코드 잠금이 꺼져 있어서, 디스코드 계정이 도용되면 그 사람이 직접 '허용'을 누를 수 있어요.");
    updates.APPROVALS = String(await askYesNo("  채팅 승인을 켤까요?", onOff("APPROVALS", false)));

    say("\n  다른 기기 관리: 등록해 둔 다른 기기(우분투 데스크탑 등)에 봇이 ssh로 접속해 일해요. 명령마다 승인을 받아요.");
    if (totpOn && yes(updates.APPROVALS)) {
      if (yes(val("SANDBOX"))) {
        say("  샌드박스(SANDBOX=true)가 켜져 있어서 함께 쓸 수 없어요. 건너뜁니다.");
        updates.REMOTE = "false";
      } else {
        updates.REMOTE = String(await askYesNo("  다른 기기 관리를 켤까요?", onOff("REMOTE", false)));
      }
    } else {
      say("  이 기능은 코드 잠금과 채팅 승인이 둘 다 켜져 있어야 쓸 수 있어서, 지금은 꺼 둡니다.");
      updates.REMOTE = "false";
    }

    say("\n  웹 대시보드: 기기 상태와 보안 점검 결과를 브라우저로 봐요. 보기와 '봇 잠그기'만 되고, 명령은 내릴 수 없어요.");
    if (totpOn) {
      say("  인증 앱 코드로 로그인하고, 이 PC(http://127.0.0.1:8787)에서만 열려요. 휴대폰에서 보려면 나중에 WEB_HOST를 이 PC의 Tailscale 주소로 바꾸세요.");
      updates.WEB = String(await askYesNo("  웹 대시보드를 켤까요?", onOff("WEB", false)));
    } else {
      say("  로그인에 인증 앱 코드를 쓰기 때문에, 코드 잠금이 꺼져 있으면 켤 수 없어요. 지금은 꺼 둡니다.");
      updates.WEB = "false";
    }

    // 요약
    say("\n─────────────────────────────────────");
    say("이렇게 저장할게요:");
    const row = (k, v) => say(`  ${k.padEnd(20)} ${v}`);
    row("봇 토큰", mask(val("DISCORD_BOT_TOKEN")));
    row("쓸 수 있는 사람", val("ALLOWED_USER_IDS"));
    row("작업 폴더", val("WORKING_DIR"));
    row("멘션 없이 답할 채널", val("ALLOWED_CHANNEL_IDS") || "(없음: DM과 멘션만)");
    row("작업 진행 상황 알림", val("PROGRESS_REPORT_SEC") === "0" ? "끔" : `${val("PROGRESS_REPORT_SEC")}초마다`);
    row("검토", val("REVIEW_MODE"));
    row("역할별 이름", yes(val("PERSONAS")) ? "켬" : "끔");
    row("인증 앱 코드 잠금", totpOn ? "켬" : "끔  ← 켜길 권해요");
    row("채팅 승인", yes(val("APPROVALS")) ? "켬" : "끔");
    row("다른 기기 관리", yes(val("REMOTE")) ? "켬" : "끔");
    row("웹 대시보드", yes(val("WEB")) ? `켬 (http://${val("WEB_HOST") || "127.0.0.1"}:${val("WEB_PORT") || "8787"})` : "끔");
    if (platform === "win32") say("  (윈도우에서는 .env 파일 권한을 자동으로 좁히지 못해요. 이 PC의 계정을 다른 사람과 같이 쓰지 마세요.)");
    if (!(await askYesNo("\n저장할까요?", true))) {
      say("저장하지 않았어요. 아무것도 바뀌지 않았습니다.");
      return null;
    }
    return updates;
  } catch (e) {
    if (e instanceof Aborted) {
      say("\n입력이 끝나서 그만둡니다. 아무것도 바뀌지 않았어요.");
      return null;
    }
    throw e;
  }
}

/** 설정을 파일에 쓴다. 이전 .env는 .env.bak으로 남긴다. 쓴 파일 경로를 돌려준다. */
export function saveEnv(botDir, updates) {
  const envFile = path.join(botDir, ".env");
  const example = path.join(botDir, ".env.example");
  const had = fs.existsSync(envFile);
  const base = had ? fs.readFileSync(envFile, "utf8") : fs.existsSync(example) ? fs.readFileSync(example, "utf8") : "";
  if (had) {
    fs.copyFileSync(envFile, path.join(botDir, ".env.bak"));
    tightenFiles([path.join(botDir, ".env.bak")]);
  }
  const tmp = `${envFile}.tmp`;
  fs.writeFileSync(tmp, applyEnv(base, updates), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, envFile);
  tightenFiles([envFile]);
  return envFile;
}

async function main() {
  const envFile = path.join(BOT_DIR, ".env");
  const exampleFile = path.join(BOT_DIR, ".env.example");
  const current = fs.existsSync(envFile) ? readEnv(fs.readFileSync(envFile, "utf8")) : {};
  const defaults = fs.existsSync(exampleFile) ? readEnv(fs.readFileSync(exampleFile, "utf8")) : {};

  if (process.argv.includes("--show")) {
    console.log(fs.existsSync(envFile) ? `지금 설정 (${envFile})\n` : "아직 .env가 없어요. npm run setup 으로 만들 수 있어요. 아래는 기본값입니다.\n");
    console.log(describeSettings(current, defaults));
    console.log("\n바꾸려면: npm run setup    모든 항목과 기본값: .env.example    자세한 설명: README.md");
    return;
  }

  const io = createAsker();
  try {
    const updates = await runWizard(io, current, defaults);
    if (!updates) return;
    const file = saveEnv(BOT_DIR, updates);
    io.say(`\n✓ 저장했어요: ${file}`);
    if (fs.existsSync(path.join(BOT_DIR, ".env.bak"))) io.say("  이전 설정은 .env.bak에 남겨 두었어요 (토큰이 들어 있으니 필요 없으면 지우세요).");
    io.say("\n다음 순서");
    io.say("  1) npm start        봇 실행. '로그인: 봇이름'이 보이면 성공이에요.");
    io.say("  2) 디스코드에서 봇에게 DM으로 !help");
    if (updates.TOTP_SECRET || current.TOTP_SECRET) io.say("  3) !unlock 123456    인증 앱 코드로 잠금 풀기");
    if (yes(updates.WEB)) io.say(`  ·  웹 대시보드: 봇을 켠 뒤 브라우저에서 http://${current.WEB_HOST || "127.0.0.1"}:${current.WEB_PORT || "8787"}`);
    if (yes(updates.REMOTE)) io.say("  4) !host add 이름 사용자@주소    관리할 기기 등록 (먼저 docs/remote-access.md의 ssh 키 등록을 하세요)");
    io.say("\n지금 설정 보기: npm run setup -- --show    다시 바꾸기: npm run setup");
  } finally {
    io.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`[오류] ${e?.message || e}`);
    process.exit(1);
  });
}
