// 인증 앱 코드 잠금을 켰을 때 봇이 명령을 막는지 시험: npm test
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { base32Encode, totpAt, totpCounter } from "../security.js";

const SECRET = base32Encode(Buffer.from("lock-test-secret-123"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-lock-test-"));
Object.assign(process.env, {
  DISCORD_BOT_TOKEN: "test-token",
  ALLOWED_USER_IDS: "1",
  CLAUDE_BIN: process.execPath,
  STATE_DIR: path.join(tmp, "state"),
  WORKING_DIR: path.join(tmp, "ws"),
  TIMEZONE: "Asia/Seoul",
  TOTP_SECRET: SECRET,
});
const bot = await import("../bot.js");

function fakeMsg(text, authorId = "1") {
  const replies = [];
  return {
    replies,
    deleted: false,
    msg: {
      text,
      channelId: "c1",
      authorId,
      reply: async (t) => replies.push(t),
      send: async (t) => replies.push(t),
      typing: () => () => {},
      deleteSource() {
        this.deleted = true;
        return Promise.resolve();
      },
    },
  };
}

test("잠긴 상태에서는 작업·명령을 받지 않음", async () => {
  for (const text of ["파일 정리해줘", "!status", "!schedule 09:00 백업", "!reset"]) {
    const m = fakeMsg(text);
    await bot.handleMessage(m.msg);
    assert.equal(m.replies.length, 1, text);
    assert.match(m.replies[0], /잠겨 있어요/, text);
  }
});

test("도움말은 잠겨 있어도 볼 수 있음", async () => {
  const m = fakeMsg("!help");
  await bot.handleMessage(m.msg);
  assert.match(m.replies[0], /!unlock/);
});

test("틀린 코드는 거부, 맞는 코드면 풀리고 !lock 하면 다시 잠김", async () => {
  const bad = fakeMsg("!unlock 000000");
  await bot.handleMessage(bad.msg);
  assert.match(bad.replies[0], /맞지 않아요/);
  assert.equal(bot.unlockGate.isUnlocked("1"), false);

  const code = totpAt(SECRET, totpCounter());
  const good = fakeMsg(`!unlock ${code}`);
  await bot.handleMessage(good.msg);
  assert.match(good.replies[0], /풀었어요/);
  assert.equal(good.msg.deleted, true, "코드 메시지를 지우려고 시도");
  assert.equal(bot.unlockGate.isUnlocked("1"), true);

  const status = fakeMsg("!status");
  await bot.handleMessage(status.msg);
  assert.match(status.replies[0], /코드 잠금 `on/);

  const lock = fakeMsg("!lock");
  await bot.handleMessage(lock.msg);
  assert.match(lock.replies[0], /잠갔어요/);
  assert.equal(bot.unlockGate.isUnlocked("1"), false);
});
