// Claude Code나 디스코드 없이 돌아가는 단위 시험: npm test
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-test-"));
Object.assign(process.env, {
  DISCORD_BOT_TOKEN: "test-token",
  ALLOWED_USER_IDS: "1",
  CLAUDE_BIN: process.execPath, // 실행 파일이 있기만 하면 됨
  STATE_DIR: path.join(tmp, "state"),
  WORKING_DIR: path.join(tmp, "ws"),
  TIMEZONE: "Asia/Seoul",
});
const bot = await import("../bot.js");

test("예약 문장 해석", () => {
  assert.deepEqual(bot.parseSchedule("09:00 테스트 돌려"), { days: [0, 1, 2, 3, 4, 5, 6], time: "09:00", prompt: "테스트 돌려" });
  assert.deepEqual(bot.parseSchedule("평일 9:30 빌드해"), { days: [0, 1, 2, 3, 4], time: "09:30", prompt: "빌드해" });
  assert.deepEqual(bot.parseSchedule("월,수,금 18:00 정리"), { days: [0, 2, 4], time: "18:00", prompt: "정리" });
  assert.deepEqual(bot.parseSchedule("주말 23:59 !review 리팩터  해줘").prompt, "!review 리팩터  해줘");
  assert.equal(bot.parseSchedule("주말 25:00 x"), null);
  assert.equal(bot.parseSchedule("매일 07:05"), null);
  assert.equal(bot.parseSchedule("아무말"), null);
});

test("도구 목록 나누기", () => {
  assert.deepEqual(bot.splitTools("Read, Edit,Bash(git diff *),Bash(a, b)"), ["Read", "Edit", "Bash(git diff *)", "Bash(a, b)"]);
  assert.equal(bot.baseTools("Read,Bash(git diff *),Bash(npm test *),Glob"), "Read,Bash,Glob");
});

test("판정 읽기", () => {
  assert.equal(bot.verdict("VERDICT: APPROVED\n수정\nVERDICT: CHANGES_REQUESTED"), "CHANGES_REQUESTED");
  assert.equal(bot.verdict("결론 없음"), "UNKNOWN");
  assert.equal(bot.rulingOf("이유\nRULING: FIX"), "FIX");
  assert.equal(bot.rulingOf("RULING:ESCALATE"), "ESCALATE");
});

test("시간대 계산", () => {
  // 2026-11-23 15:30 UTC = 2026-11-24 00:30 서울 (화요일)
  assert.deepEqual(bot.nowParts(new Date("2026-11-23T15:30:00Z")), { date: "2026-11-24", hm: "00:30", weekday: 1 });
  // 일요일
  assert.equal(bot.nowParts(new Date("2026-11-22T03:00:00Z")).weekday, 6);
  assert.equal(bot.daysBefore("2026-03-01", 1), "2026-02-28");
  assert.equal(bot.daysBefore("2026-01-05", 30), "2025-12-06");
});

test("예약 등록·발동·삭제", () => {
  const cid = "123456789012345678901"; // 숫자로 바꾸면 깨지는 길이의 ID
  assert.match(bot.handleScheduleCmd(cid, "1", "평일 09:00 점검해"), /예약했어요/);
  assert.match(bot.handleScheduleCmd(cid, "1", "list"), /평일 09:00/);
  assert.equal(bot.handleScheduleCmd("999", "1", "list"), "예약된 작업이 없어요.");
  // 화요일 09:00 서울 = 00:00 UTC
  const at = new Date("2026-11-24T00:00:10Z");
  assert.equal(bot.dueSchedules(at).length, 1);
  assert.equal(bot.dueSchedules(at).length, 0, "같은 날 두 번 실행되지 않음");
  assert.equal(bot.dueSchedules(new Date("2026-11-28T00:00:10Z")).length, 0, "토요일은 평일이 아님");
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, "state", "schedules.json"), "utf8"));
  assert.equal(saved[0].channel_id, cid, "채널 ID가 문자열 그대로 저장됨");
  assert.equal(bot.handleScheduleCmd(cid, "1", "del 1"), "🗑️ 삭제했어요.");
  assert.equal(bot.handleScheduleCmd(cid, "1", "del 1"), "해당 번호가 없어요.");
});

test("메시지 나누기", () => {
  assert.deepEqual(bot.chunk(""), [""]);
  assert.deepEqual(bot.chunk("abcdef", 4), ["abcd", "ef"]);
  const parts = bot.chunk("ab😀cd", 3);
  assert.equal(parts.join(""), "ab😀cd");
  assert.ok(parts.every((p) => !/[\uD800-\uDBFF]$/.test(p)), "이모지가 쪼개지지 않음");
});

test("기타", () => {
  assert.equal(bot.fmtK(999), "999");
  assert.equal(bot.fmtK(12345), "12.3k");
  assert.deepEqual(bot.shellSplit(`--a "b c" 'd e' f`), ["--a", "b c", "d e", "f"]);
});

test("첨부 종류 판별", () => {
  assert.equal(bot.classifyAttachment({ name: "shot.PNG", contentType: "image/png" }), "image");
  assert.equal(bot.classifyAttachment({ name: "a.jpeg", contentType: null }), "image");
  assert.equal(bot.classifyAttachment({ name: "voice-message.ogg", contentType: "audio/ogg" }), null, "음성은 처리하지 않음");
  assert.equal(bot.classifyAttachment({ name: "memo.m4a", contentType: "audio/mp4" }), null);
  assert.equal(bot.classifyAttachment({ name: "run.exe", contentType: "application/octet-stream" }), null);
  assert.equal(bot.classifyAttachment({ name: "notes.txt", contentType: "text/plain" }), null);
  assert.equal(bot.classifyAttachment({ name: "fake.png", contentType: "application/zip" }), null, "확장자와 종류가 다르면 거부");
});

test("파일 이름 정리", () => {
  assert.equal(bot.safeName("../../etc/passwd"), "passwd");
  assert.equal(bot.safeName("C:\\Users\\me\\사진 1.png"), "___1.png");
  assert.equal(bot.safeName(".env"), "_env");
  assert.equal(bot.safeName("a b;rm -rf.png"), "a_b_rm_-rf.png");
  assert.equal(bot.safeName(""), "file");
});

test("이미지 내용 확인", () => {
  assert.equal(bot.sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), "png");
  assert.equal(bot.sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpg");
  assert.equal(bot.sniffImage(Buffer.from("GIF89a....")), "gif");
  assert.equal(bot.sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "webp");
  assert.equal(bot.sniffImage(Buffer.from("#!/bin/sh\nrm -rf /")), null);
  assert.equal(bot.sniffImage(Buffer.alloc(0)), null);
});

test("첨부 주소 확인", () => {
  assert.equal(bot.isDiscordAttachmentUrl("https://cdn.discordapp.com/attachments/1/2/a.png?ex=1"), true);
  assert.equal(bot.isDiscordAttachmentUrl("https://media.discordapp.net/attachments/1/2/a.png"), true);
  assert.equal(bot.isDiscordAttachmentUrl("http://cdn.discordapp.com/attachments/1/2/a.png"), false, "https가 아니면 거부");
  assert.equal(bot.isDiscordAttachmentUrl("https://cdn.discordapp.com.evil.example/a.png"), false);
  assert.equal(bot.isDiscordAttachmentUrl("https://evil.example/cdn.discordapp.com/a.png"), false);
  assert.equal(bot.isDiscordAttachmentUrl("file:///etc/passwd"), false);
  assert.equal(bot.isDiscordAttachmentUrl("not a url"), false);
});

test("오너에게 알려줄 셸 허용 범위", () => {
  assert.match(bot.shellScopeText("Read,Edit,Write,Glob,Grep"), /셸 명령을 쓸 수 없다/);
  assert.match(bot.shellScopeText("Read,Bash"), /모든 명령을 실행할 수 있다/);
  const t = bot.shellScopeText("Read,Edit,Bash(npm install *),Bash(npm test),Bash(git commit -m *)");
  assert.match(t, /npm install \* , npm test , git commit -m \*/);
  assert.match(t, /셸 전체가 막힌 것이 아니니/);
});
