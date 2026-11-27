// 설정 도우미(npm run setup) 시험: 답을 대본으로 넣어 끝까지 돌려 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { totpAt, totpCounter } from "../security.js";
import {
  applyEnv, describeSettings, envValue, expandHome, mask, parseIds, parseYesNo, readEnv, runWizard, saveEnv, tokenProblem,
} from "../scripts/setup.js";

const TOKEN = "MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.GaBcDe.abcdefghijklmnopqrstuvwxyz0123456789AB";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bot-setup-test-"));

/** 대본대로 답하는 가짜 터미널. 함수인 답은 그때까지 나온 화면을 받아 답을 만든다. */
function script(answers) {
  const out = [];
  const asked = [];
  return {
    out,
    asked,
    left: () => answers.length,
    io: {
      say: (t = "") => out.push(t),
      ask: async (q, opt) => {
        asked.push([q, !!opt?.hidden]);
        if (!answers.length) return null;
        const a = answers.shift();
        return typeof a === "function" ? a(out.join("\n")) : a;
      },
    },
  };
}

test("값 검사", () => {
  assert.equal(tokenProblem(TOKEN), "");
  assert.match(tokenProblem(""), /비어/);
  assert.match(tokenProblem("abc def"), /빈칸/);
  assert.match(tokenProblem("그냥글자"), /토큰 꼴이 아니/);
  assert.deepEqual(parseIds("123456789012345678"), { value: "123456789012345678" });
  assert.deepEqual(parseIds(" 123456789012345678, 223456789012345678  123456789012345678 "), { value: "123456789012345678,223456789012345678" });
  assert.match(parseIds("제현").error, /숫자로만/);
  assert.match(parseIds("").error, /하나 이상/);
  assert.deepEqual(parseIds("", { allowEmpty: true }), { value: "" });
  assert.equal(parseYesNo("", true), true);
  assert.equal(parseYesNo("n", true), false);
  assert.equal(parseYesNo("네", false), true);
  assert.equal(parseYesNo("ㅛ", false), true, "한글 자판 상태로 y를 친 경우");
  assert.equal(parseYesNo("글쎄", true), null);
  assert.equal(expandHome("~/work", "/home/me"), path.join("/home/me", "work"));
  assert.equal(expandHome("/abs/work", "/home/me"), "/abs/work");
  assert.equal(mask(TOKEN).includes("abcdefghij"), false, "비밀값은 끝 4자리만");
  assert.match(mask(TOKEN), /^\*{4}89AB \(\d+자\)$/);
  assert.equal(mask(""), "(없음)");
});

test(".env 고쳐 쓰기: 설명과 다른 항목은 그대로", () => {
  const base = "# 설명 줄\nDISCORD_BOT_TOKEN=\nALLOWED_USER_IDS=1\n\n# 모델\nMODEL=opus\n# REMOTE=true 는 주석이라 건드리지 않음\n";
  const out = applyEnv(base, { DISCORD_BOT_TOKEN: TOKEN, ALLOWED_USER_IDS: "123456789012345678", WORKING_DIR: "/home/me/my work", NEW_ONE: "a#b" });
  assert.match(out, /^# 설명 줄\n/);
  assert.match(out, new RegExp(`^DISCORD_BOT_TOKEN=${TOKEN}$`, "m"));
  assert.match(out, /^ALLOWED_USER_IDS=123456789012345678$/m);
  assert.match(out, /^MODEL=opus$/m, "묻지 않은 항목은 그대로");
  assert.match(out, /^# REMOTE=true 는 주석이라 건드리지 않음$/m);
  assert.match(out, /^WORKING_DIR='\/home\/me\/my work'$/m, "빈칸이 있으면 따옴표");
  assert.match(out, /^NEW_ONE='a#b'$/m, "없던 항목은 끝에 덧붙임");
  const back = readEnv(out);
  assert.equal(back.WORKING_DIR, "/home/me/my work");
  assert.equal(back.NEW_ONE, "a#b");
  assert.equal(back.DISCORD_BOT_TOKEN, TOKEN);
  assert.equal(readEnv(applyEnv("", { WORKING_DIR: "C:\\Users\\me\\claude workspace" })).WORKING_DIR, "C:\\Users\\me\\claude workspace", "윈도우 경로도 그대로 읽힘");
  assert.equal(envValue("plain"), "plain");
  assert.equal(envValue(""), "");
  assert.throws(() => envValue("a\nb"), /줄바꿈/);
  assert.equal(applyEnv("A=1\r\nB=2\r\n", { B: "3" }), "A=1\nB=3\n");
});

test("처음 설정: 물음에 답하면 .env가 만들어진다", async () => {
  const botDir = tmp();
  const home = tmp();
  fs.writeFileSync(path.join(botDir, ".env.example"), "# 봇 토큰\nDISCORD_BOT_TOKEN=\nALLOWED_USER_IDS=\nWORKING_DIR=\nREVIEW_MODE=command\nPROGRESS_REPORT_SEC=120\nMODEL=\n");
  const now = Date.now();
  const s = script([
    "잘못된토큰", TOKEN, // 토큰: 한 번 틀리고 다시
    "제현", "123456789012345678", // 사용자 ID: 한 번 틀리고 다시
    "~", "", // 작업 폴더: 홈 폴더 전체는 거부 → 기본값
    "", // 채널 없음
    "10", "60", // 알림 간격: 너무 짧음 → 60
    "", // 검토 방식 기본
    "", // 역할별 이름 끔
    "y", // 코드 잠금 켬
    "000000", // 틀린 코드
    (screen) => totpAt(/키: ([A-Z2-7]+)/.exec(screen)[1], totpCounter(now)), // 화면에 나온 키로 만든 맞는 코드
    "y", // 채팅 승인
    "y", // 다른 기기
    "y", // 웹 대시보드
    "", // 저장
  ]);
  const updates = await runWizard(s.io, {}, readEnv(fs.readFileSync(path.join(botDir, ".env.example"), "utf8")), { botDir, home, platform: "linux", now: () => now });
  assert.equal(s.left(), 0, "대본을 모두 씀");
  assert.equal(updates.DISCORD_BOT_TOKEN, TOKEN);
  assert.equal(updates.ALLOWED_USER_IDS, "123456789012345678");
  assert.equal(updates.WORKING_DIR, path.join(home, "claude-workspace"));
  assert.equal(updates.PROGRESS_REPORT_SEC, "60");
  assert.equal(updates.REVIEW_MODE, "command");
  assert.equal(updates.PERSONAS, "false");
  assert.match(updates.TOTP_SECRET, /^[A-Z2-7]{32}$/);
  assert.equal(updates.APPROVALS, "true");
  assert.equal(updates.REMOTE, "true");
  assert.equal(updates.WEB, "true");
  const screen = s.out.join("\n");
  assert.equal(screen.includes(TOKEN), false, "토큰을 화면에 다시 보여주지 않음");
  assert.match(screen, /토큰 꼴이 아니에요/);
  assert.match(screen, /숫자로만 된/);
  assert.match(screen, /코드가 맞지 않아요/);
  assert.match(screen, /확인됐어요/);
  assert.equal(s.asked.find(([q]) => q.includes("토큰: "))[1], true, "토큰은 가려서 입력받음");
  assert.equal(s.asked.find(([q]) => q.includes("사용자 ID"))[1], false);

  const file = saveEnv(botDir, updates);
  const saved = readEnv(fs.readFileSync(file, "utf8"));
  assert.equal(saved.DISCORD_BOT_TOKEN, TOKEN);
  assert.equal(saved.TOTP_SECRET, updates.TOTP_SECRET);
  assert.equal(saved.REMOTE, "true");
  assert.match(fs.readFileSync(file, "utf8"), /^# 봇 토큰\n/, "예시 파일의 설명을 그대로 가져옴");
  assert.equal(fs.existsSync(path.join(botDir, ".env.bak")), false, "처음이면 백업 없음");
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o077, 0, "나만 읽을 수 있게 저장");
});

test("다시 설정: 지금 값을 기본으로 보여주고, 엔터만 치면 그대로", async () => {
  const botDir = tmp();
  const home = tmp();
  const work = path.join(home, "proj");
  const before = `DISCORD_BOT_TOKEN=${TOKEN}\nALLOWED_USER_IDS=123456789012345678\nWORKING_DIR=${work}\nMODEL=sonnet\nTOTP_SECRET=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP\nAPPROVALS=true\nREMOTE=true\nREVIEW_MODE=always\n`;
  fs.writeFileSync(path.join(botDir, ".env"), before);
  const s = script(["", "", "", "", "", "", "", "", "", "", "", ""]);
  const updates = await runWizard(s.io, readEnv(before), { PROGRESS_REPORT_SEC: "120" }, { botDir, home, platform: "linux" });
  assert.equal("DISCORD_BOT_TOKEN" in updates, false, "토큰은 그대로 두면 건드리지 않음");
  assert.equal("TOTP_SECRET" in updates, false, "잠금 비밀값도 그대로");
  assert.equal(updates.ALLOWED_USER_IDS, "123456789012345678");
  assert.equal(updates.WORKING_DIR, work);
  assert.equal(updates.REVIEW_MODE, "always");
  assert.equal(updates.APPROVALS, "true");
  assert.equal(updates.REMOTE, "true");
  const screen = s.out.join("\n");
  assert.equal(screen.includes(TOKEN), false);
  assert.equal(screen.includes("JBSWY3DPEHPK3PXP"), false, "잠금 비밀값도 화면에 보여주지 않음");
  saveEnv(botDir, updates);
  const after = readEnv(fs.readFileSync(path.join(botDir, ".env"), "utf8"));
  assert.equal(after.DISCORD_BOT_TOKEN, TOKEN);
  assert.equal(after.MODEL, "sonnet", "묻지 않은 항목은 그대로");
  assert.equal(after.TOTP_SECRET, "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
  assert.equal(fs.readFileSync(path.join(botDir, ".env.bak"), "utf8"), before, "이전 설정을 백업");
});

test("코드 잠금과 채팅 승인이 없으면 다른 기기 관리는 묻지 않고 끈다", async () => {
  const home = tmp();
  const s = script([TOKEN, "123456789012345678", "", "", "", "", "", "n", "n", ""]);
  const updates = await runWizard(s.io, { REMOTE: "true" }, {}, { botDir: tmp(), home, platform: "linux" });
  assert.equal(updates.REMOTE, "false");
  assert.equal(updates.WEB, "false", "코드 잠금이 없으면 웹도 켜지 않음");
  assert.equal(s.asked.some(([q]) => q.includes("웹 대시보드를 켤까요")), false);
  assert.equal(updates.APPROVALS, "false");
  assert.equal("TOTP_SECRET" in updates, false);
  assert.match(s.out.join("\n"), /둘 다 켜져 있어야/);
  assert.equal(s.asked.some(([q]) => q.includes("다른 기기 관리를 켤까요")), false);
});

test("코드를 세 번 틀리면 잠금을 켜지 않는다 (잠겨서 못 쓰는 일을 막음)", async () => {
  const s = script([TOKEN, "123456789012345678", "", "", "", "", "", "y", "111111", "222222", "333333", "n", ""]);
  const updates = await runWizard(s.io, {}, {}, { botDir: tmp(), home: tmp(), platform: "linux" });
  assert.equal("TOTP_SECRET" in updates, false);
  assert.match(s.out.join("\n"), /코드 잠금은 켜지 않았어요/);
});

test("저장하지 않거나 중간에 그만두면 아무것도 바꾸지 않는다", async () => {
  const s1 = script([TOKEN, "123456789012345678", "", "", "", "", "", "n", "n", "n"]);
  assert.equal(await runWizard(s1.io, {}, {}, { botDir: tmp(), home: tmp(), platform: "linux" }), null);
  assert.match(s1.out.join("\n"), /저장하지 않았어요/);
  const s2 = script([TOKEN]); // 입력이 중간에 끊김
  assert.equal(await runWizard(s2.io, {}, {}, { botDir: tmp(), home: tmp(), platform: "linux" }), null);
  assert.match(s2.out.join("\n"), /아무것도 바뀌지 않았어요/);
});

test("지금 설정 보기: 설명을 붙이고 비밀값은 가린다", () => {
  const text = describeSettings({ DISCORD_BOT_TOKEN: TOKEN, ALLOWED_USER_IDS: "123456789012345678", TOTP_SECRET: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", REMOTE: "true" }, { REVIEW_MODE: "command" });
  assert.equal(text.includes(TOKEN), false);
  assert.equal(text.includes("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"), false);
  assert.match(text, /DISCORD_BOT_TOKEN = \*{4}89AB/);
  assert.match(text, /ALLOWED_USER_IDS = 123456789012345678\n\s+봇을 쓸 수 있는 사람/);
  assert.match(text, /REVIEW_MODE = command \(기본값\)/);
  assert.match(text, /REMOTE = true\n\s+등록한 다른 기기\(우분투 데스크탑 등\)/);
  assert.match(describeSettings({}, {}), /DISCORD_BOT_TOKEN = \(없음\)/);
});
