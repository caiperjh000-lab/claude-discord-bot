// 보안 점검에서 찾은 약점이 다시 생기지 않는지 확인하는 시험
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { base32Encode, countAlerts, totpAt, totpCounter } from "../security.js";

const SECRET = base32Encode(Buffer.from("hardening-test-secret"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-hardening-test-"));
const WS = path.join(tmp, "ws");
const OUTSIDE = path.join(tmp, "outside"); // 작업 폴더 밖 (지키려는 곳)
fs.mkdirSync(OUTSIDE);
// 가짜 Claude: 받은 환경변수를 파일에 적고, 지시에 "HANG"이 있으면 멈춰 있는다
const FAKE = path.join(tmp, "fake-claude.cjs");
fs.writeFileSync(
  FAKE,
  `#!/usr/bin/env node
const fs = require("fs");
fs.writeFileSync(${JSON.stringify(path.join(tmp, "child-env.json"))}, JSON.stringify(process.env));
fs.writeFileSync(${JSON.stringify(path.join(tmp, "child-args.json"))}, JSON.stringify(process.argv.slice(2)));
const p = fs.readFileSync(0, "utf8");
if (p.includes("HANG")) setTimeout(() => {}, 60000);
else console.log(JSON.stringify({ result: "ok", session_id: "s", num_turns: 1, usage: {} }));
`,
  { mode: 0o755 },
);
Object.assign(process.env, {
  DISCORD_BOT_TOKEN: "test-bot-token-value",
  ANTHROPIC_API_KEY: "sk-test-api-key",
  ALLOWED_USER_IDS: "1",
  CLAUDE_BIN: FAKE,
  STATE_DIR: path.join(tmp, "state"),
  WORKING_DIR: WS,
  TOTP_SECRET: SECRET,
  ATTACH_KEEP_HOURS: "1",
  DENY_RULES: "Read(./secrets/**)",
});
const bot = await import("../bot.js");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
let step = 0;
const base = totpCounter();
const code = () => totpAt(SECRET, base - 1 + step++); // 쓸 수 있는 코드는 앞뒤 30초까지 세 개. 한 번 쓴 것과 그 이전 것은 다시 못 쓴다

async function say(text, { attachments = [], cid = "c1" } = {}) {
  const out = [];
  await bot.handleMessage({
    text, channelId: cid, authorId: "1", attachments,
    reply: async (t) => out.push(t), send: async (t) => out.push(t), typing: () => () => {},
  });
  return out.join("\n");
}
const image = (name = "shot.png") => ({ name, size: PNG.length, contentType: "image/png", download: async () => PNG });
const old = (file) => fs.utimesSync(file, new Date(Date.now() - 5 * 3600_000), new Date(Date.now() - 5 * 3600_000));

// 가짜 Claude는 스크립트 파일이라 윈도우에서는 바로 실행할 수 없다. 가짜 Claude를 실행하는 시험은 윈도우에서 건너뛴다.
const needsFake = { skip: process.platform === "win32" };
test("Claude에게 봇의 비밀값을 환경변수로 넘기지 않는다", needsFake, async () => {
  await say("!unlock " + code());
  assert.match(await say("안녕"), /^ok/);
  const env = JSON.parse(fs.readFileSync(path.join(tmp, "child-env.json"), "utf8"));
  assert.equal("DISCORD_BOT_TOKEN" in env, false, "봇 토큰");
  assert.equal("TOTP_SECRET" in env, false, "잠금 비밀값 (넘기면 Claude가 실행한 명령이 읽어서 잠금을 풀 수 있음)");
  assert.equal("ANTHROPIC_API_KEY" in env, false, "API 키 (구독 대신 과금됨)");
  assert.ok(env.PATH, "다른 환경변수는 그대로");
});

test("첨부 폴더가 링크로 바뀌어 있으면 따라가지 않는다 (작업 폴더 밖의 파일을 지우거나 쓰지 않음)", { skip: process.platform === "win32" }, async () => {
  const root = path.join(WS, ".discord-attachments");
  // 정상 동작: 이미지를 저장하고, 오래된 것은 지운다
  assert.match(await say("이 그림 봐줘", { attachments: [image()] }), /^ok/);
  const dir = path.join(root, "c1");
  const first = fs.readdirSync(dir);
  assert.equal(first.length, 1);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, first[0])).mode & 0o077, 0, "저장한 그림은 나만 읽기");
  old(path.join(dir, first[0]));
  await say("또 봐줘", { attachments: [image()] });
  assert.equal(fs.readdirSync(dir).includes(first[0]), false, "오래된 그림은 정리됨");

  // 공격 1: 채널 폴더를 밖을 가리키는 링크로 바꿔 둠 → 그 안의 오래된 파일을 지우면 안 됨
  const precious = path.join(OUTSIDE, "id_ed25519");
  fs.writeFileSync(precious, "private key");
  old(precious);
  fs.rmSync(dir, { recursive: true });
  fs.symlinkSync(OUTSIDE, dir);
  const r1 = await say("그림", { attachments: [image()] });
  assert.ok(fs.existsSync(precious), "밖의 파일이 지워지지 않음");
  assert.deepEqual(fs.readdirSync(OUTSIDE), ["id_ed25519"], "밖에 그림을 쓰지도 않음");
  assert.doesNotMatch(r1, /^ok/, "저장하지 못했다고 알림");

  // 공격 2: 첨부 폴더 자체를 링크로 바꿔 둠
  fs.rmSync(root, { recursive: true, force: true });
  const sub = path.join(OUTSIDE, "docs");
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, "report.txt"), "important");
  old(path.join(sub, "report.txt"));
  fs.symlinkSync(OUTSIDE, root);
  await say("그림", { attachments: [image()] });
  assert.ok(fs.existsSync(precious) && fs.existsSync(path.join(sub, "report.txt")), "밖의 파일이 그대로");
  assert.deepEqual(fs.readdirSync(OUTSIDE).sort(), ["docs", "id_ed25519"]);
  assert.equal(bot.isRealDirInside(root), false);
  assert.equal(bot.isRealDirInside(WS, WS), false, "작업 폴더 자신은 '안'이 아님");

  // 공격 3: 폴더 안에 밖의 파일을 가리키는 오래된 링크 → 링크만 지우고 가리키는 파일은 그대로
  fs.unlinkSync(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(precious, path.join(dir, "link.png"));
  await say("그림", { attachments: [image()] });
  assert.ok(fs.existsSync(precious), "링크가 가리키는 파일은 지우지 않음");
  assert.equal(fs.existsSync(path.join(dir, "link.png")), false, "링크 자체는 치움");
  assert.equal(fs.readdirSync(dir).length, 1, "새 그림은 정상 저장");
});

test("!lock은 하던 작업도 멈춘다", needsFake, async () => {
  const busy = say("HANG", { cid: "c2" });
  for (let i = 0; i < 100 && bot.running.size === 0; i++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(bot.running.size, 1);
  const r = await say("!lock");
  assert.match(r, /잠갔어요\. 하던 작업 1개도 멈췄어요/);
  assert.match(await busy, /중단됨/);
  assert.equal(bot.running.size, 0);
  assert.match(await say("안녕"), /잠겨 있어요/);
});

test("사용자가 보낸 글로는 '수상한 시도' 숫자를 부풀릴 수 없다", () => {
  const now = Date.now();
  const at = new Date(now - 1000).toISOString();
  const lines = [
    `${at} [INFO] 요청: user=1 channel=5 text="[WARNING] 거부: user=666 잠금 해제 실패(invalid) 웹 로그인 실패(x)"`,
    `${at} [INFO] 예약 실행: #1 channel=5 [WARNING] 거부: user=1`,
    `${at} [WARNING] 거부: user=666 channel=5`,
  ];
  assert.deepEqual(countAlerts(lines, now - 3600_000).stranger, 1);
  assert.deepEqual(countAlerts(lines, now - 3600_000).unlockFail, 0);
});

test("기본 금지 규칙은 설정과 상관없이 항상 적용된다", needsFake, async () => {
  await say("!unlock " + code());
  await say("안녕");
  const args = JSON.parse(fs.readFileSync(path.join(tmp, "child-args.json"), "utf8"));
  const deny = args[args.indexOf("--disallowedTools") + 1];
  for (const rule of ["Read(./.env)", "Read(./**/.env)", "Edit(./**/.env)", "Read(./**/.env.local)", "Read(./**/*.pem)", "Read(./**/id_ed25519)", "Read(./.git-credentials)", "Read(./**/.npmrc)"]) {
    assert.ok(deny.split(",").includes(rule), rule);
  }
  assert.ok(deny.split(",").includes("Read(./secrets/**)"), "직접 적은 규칙은 더해짐");
});

test("!lock으로 잠그면 예약 작업도 멈추고, 풀면 다시 돈다 (껐다 켜도 유지되게 파일에 남김)", async () => {
  // 윈도우에서는 앞의 시험(잠금 풀기 포함)을 건너뛰므로 여기서 푼다
  if (process.platform === "win32") await say("!unlock " + code());
  assert.match(await say("!schedule 매일 09:00 테스트 돌려줘"), /예약했어요/);
  const sent = [];
  const sched = { id: 99, channel_id: "c9", prompt: "예약 작업" };
  assert.equal(await bot.runScheduled(sched, async (t) => sent.push(t)), true, "잠그기 전에는 실행");
  assert.match(await say("!lock"), /예약 작업도 다시 풀 때까지 실행하지 않아요/);
  assert.equal(bot.areSchedulesPaused(), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "state", "lock.json"), "utf8")).schedules_paused, true);
  const n = sent.length;
  assert.equal(await bot.runScheduled(sched, async (t) => sent.push(t)), false, "잠근 뒤에는 실행하지 않음");
  assert.equal(sent.length, n, "채널에 아무것도 올리지 않음");
  const r = await say("!unlock " + code());
  assert.match(r, /풀었어요/);
  assert.match(r, /멈춰 있던 예약 작업 1개가 다시 실행돼요.*!schedule list/s);
  assert.equal(bot.areSchedulesPaused(), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "state", "lock.json"), "utf8")).schedules_paused, false);
  assert.equal(await bot.runScheduled(sched, async (t) => sent.push(t)), true);
});

test("예약은 정해진 개수까지만 만들 수 있다", () => {
  let last = "";
  for (let i = 0; i < 60; i++) last = bot.handleScheduleCmd("c1", "1", `매일 0${i % 10}:00 작업 ${i}`);
  assert.match(last, /50개까지만/);
  assert.equal(bot.schedules.length, 50);
});
