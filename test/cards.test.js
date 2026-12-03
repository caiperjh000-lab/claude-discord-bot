// 디스코드 카드(임베드)와 버튼: 디스코드 없이, 보낼 내용이 디스코드의 제한에 맞는지 확인한다
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COLORS, Card, LIMITS, cut, isCard, toDiscord } from "../ui.js";
import { redactSecrets } from "../security.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bot-cards-"));
Object.assign(process.env, {
  DISCORD_BOT_TOKEN: "test-token",
  ALLOWED_USER_IDS: "1",
  CLAUDE_BIN: process.execPath,
  STATE_DIR: path.join(tmp, "state"),
  WORKING_DIR: path.join(tmp, "ws"),
  TIMEZONE: "Asia/Seoul",
  REMOTE: "false",
  DAILY_RUN_LIMIT: "50",
});
delete process.env.TOTP_SECRET;
const bot = await import("../bot.js");

// 디스코드의 제한: https://discord.com/developers/docs/resources/message#embed-object-embed-limits
function checkEmbed(e, where) {
  assert.equal(typeof e.color, "number", `${where}: 색`);
  const len = (s) => (s === undefined ? 0 : s.length);
  if (e.title !== undefined) assert.ok(e.title.length >= 1 && e.title.length <= 256, `${where}: 제목 1~256자`);
  if (e.description !== undefined) assert.ok(e.description.length >= 1 && e.description.length <= 4096, `${where}: 본문 1~4096자`);
  assert.ok((e.fields || []).length <= 25, `${where}: 항목 25개 이하`);
  let total = len(e.title) + len(e.description) + len(e.footer?.text);
  for (const f of e.fields || []) {
    assert.ok(f.name.length >= 1 && f.name.length <= 256, `${where}: 항목 이름 1~256자`);
    assert.ok(f.value.length >= 1 && f.value.length <= 1024, `${where}: 항목 값 1~1024자 (${f.name})`);
    assert.equal(typeof f.inline, "boolean");
    total += f.name.length + f.value.length;
  }
  if (e.footer) assert.ok(e.footer.text.length >= 1 && e.footer.text.length <= 2048, `${where}: 꼬리말 1~2048자`);
  assert.ok(total <= 6000, `${where}: 전체 6000자 이하 (${total})`);
  assert.ok(e.title || e.description || e.fields?.length || e.footer, `${where}: 내용이 있어야 함`);
}
function checkPayload(p, where) {
  assert.ok((p.content ?? "").length <= 2000, `${where}: 글 2000자 이하`);
  assert.ok((p.embeds || []).length <= 10);
  for (const e of p.embeds || []) checkEmbed(e, where);
  assert.ok((p.components || []).length <= 5, `${where}: 버튼 줄 5개 이하`);
  for (const row of p.components || []) {
    assert.equal(row.type, 1);
    assert.ok(row.components.length >= 1 && row.components.length <= 5, `${where}: 한 줄에 버튼 1~5개`);
    for (const b of row.components) {
      assert.equal(b.type, 2);
      assert.ok([1, 2, 3, 4].includes(b.style), `${where}: 버튼 모양`);
      assert.ok(b.label.length >= 1 && b.label.length <= 80, `${where}: 버튼 글 1~80자`);
      assert.ok(b.custom_id.length >= 1 && b.custom_id.length <= 100, `${where}: 버튼 ID 1~100자`);
    }
  }
  assert.ok((p.content ?? "") !== "" || (p.embeds || []).length, `${where}: 빈 메시지는 보낼 수 없음`);
}

test("카드는 디스코드 임베드로 바뀌고, 제한을 넘는 부분은 잘린다", () => {
  const big = new Card({
    title: "제".repeat(400),
    tone: "warn",
    body: "본".repeat(9000),
    fields: Array.from({ length: 40 }, (_, i) => ({ name: `이름${i}`.repeat(80), value: "값".repeat(3000), inline: i % 2 === 0 })),
    footer: "꼬".repeat(5000),
    buttons: Array.from({ length: 8 }, (_, i) => ({ id: `b${i}`.repeat(90), label: "버튼".repeat(60), style: "danger" })),
  });
  const p = toDiscord(big);
  checkPayload(p, "큰 카드");
  assert.equal(p.embeds[0].color, COLORS.warn);
  assert.ok(p.embeds[0].title.endsWith("…"), "잘린 곳에 …");
  assert.equal(p.components[0].components.length, LIMITS.buttons);

  const small = toDiscord(new Card({ title: "제목", body: "본문", fields: [{ name: "가", value: "나", inline: true }, { name: "빈 값", value: "" }], footer: "꼬리" }));
  assert.deepEqual(small.embeds[0], { color: COLORS.info, title: "제목", description: "본문", footer: { text: "꼬리" }, fields: [{ name: "가", value: "나", inline: true }] });
  assert.deepEqual(small.components, [], "버튼이 없으면 빈 배열 (있던 버튼을 지움)");
  checkPayload(toDiscord(new Card({})), "빈 카드도 보낼 수 있는 꼴");
});

test("카드를 쓸 수 없는 곳에서는 같은 내용을 글로 쓴다", () => {
  const card = new Card({ title: "제목", body: "본문", fields: [{ name: "한 줄", value: "값" }, { name: "여러 줄", value: "1\n2" }], footer: "꼬리말" });
  assert.equal(String(card), "**제목**\n본문\n**한 줄** 값\n**여러 줄**\n1\n2\n-# 꼬리말");
  assert.equal(String(new Card({ title: "제목", text: "따로 정한 글" })), "따로 정한 글");
  assert.ok(isCard(card));
  assert.ok(!isCard("글"));
});

test("카드의 모든 글에서 비밀값을 가린다 (버튼 ID는 그대로)", () => {
  const key = "sk-ant-api03-" + "A".repeat(40);
  const card = new Card({
    title: `제목 ${key}`, body: `본문 ${key}`, fields: [{ name: `이름 ${key}`, value: `값 ${key}` }], footer: `꼬리 ${key}`,
    buttons: [{ id: "bot:stop", label: `중단 ${key}` }], text: `글 ${key}`,
  }).map(redactSecrets);
  const p = toDiscord(card);
  assert.doesNotMatch(JSON.stringify(p) + String(card), /sk-ant-api03/);
  assert.equal(p.components[0].components[0].custom_id, "bot:stop");
});

test("글·카드를 디스코드에 보낼 꼴로 바꾼다", () => {
  assert.deepEqual(toDiscord("안녕"), { content: "안녕" });
  assert.deepEqual(toDiscord("안녕", { mention: "42" }), { content: "안녕\n-# <@42>" });
  const p = toDiscord(new Card({ title: "제목" }), { mention: "42" });
  assert.equal(p.content, "<@42>");
  assert.equal(toDiscord(new Card({ title: "제목" })).content, "", "글이던 메시지를 카드로 고칠 때 예전 글이 남지 않게 빈 글을 함께 보냄");
  assert.equal(cut("ab😀cd", 4), "ab…", "이모지를 쪼개지 않음");
  assert.equal(cut("짧은 글", 10), "짧은 글");
});

/** 봇에 명령을 보내고, 답으로 온 것을 그대로(글 또는 카드) 돌려준다. */
async function ask(text, channelId = "cards-1") {
  const out = [];
  await bot.handleMessage({
    text, channelId, authorId: "1", attachments: [],
    reply: async (t) => void out.push(t), send: async (t) => void out.push(t), typing: () => () => {},
  });
  return out;
}

test("명령의 답은 카드로 오고, 디스코드 제한에 맞는다", async () => {
  for (const cmd of ["!도움말", "!상태", "!사용량", "!맥락", "!시스템", "!보안"]) {
    const [first, ...rest] = await ask(cmd);
    assert.equal(rest.length, 0, `${cmd}: 답은 한 장`);
    assert.ok(isCard(first), `${cmd}: 카드`);
    checkPayload(toDiscord(first), cmd);
    assert.ok(String(first).length > 20, `${cmd}: 글로도 내용이 있음`);
  }
  // 상태 카드에 꼭 있어야 할 것들
  const status = String((await ask("!상태"))[0]);
  for (const k of ["작업 폴더", "허용 도구", "검토 모드", "중재 조건", "역할별 이름"]) assert.ok(status.includes(k), `상태에 ${k}`);
  // 사용량의 하루 한도 막대
  assert.match(String((await ask("!사용량"))[0]), /하루 한도.*0 \/ 50회/);
  // 운영체제 이름은 사람이 알아볼 수 있는 말로
  assert.ok(bot.osLabel().length > 3);
  assert.doesNotMatch(bot.osLabel(), /^Windows_NT/);
});

test("예약 목록: 있으면 카드, 없으면 한 줄, 너무 길면 글", async () => {
  assert.deepEqual(await ask("!예약 목록", "cards-2"), ["예약된 작업이 없어요."]);
  await ask("!예약 평일 09:00 테스트 돌려줘", "cards-2");
  const [list] = await ask("!예약 목록", "cards-2");
  assert.ok(isCard(list));
  checkPayload(toDiscord(list), "예약 목록");
  assert.match(String(list), /예약 목록 \(1개\)[^]*평일 09:00 — 테스트 돌려줘/);
  for (let i = 0; i < 45; i++) await ask(`!예약 매일 0${i % 10}:${10 + i} ${"아주 긴 예약 작업 설명 ".repeat(8)}${i}`, "cards-2");
  const [long] = await ask("!예약 목록", "cards-2");
  assert.equal(typeof long, "string", "카드 한 장에 다 안 들어가면 글로 (잘리지 않게)");
  assert.equal(long.split("\n").length, 46);
});

test("검토 결과 카드: 완료·미완료·중단을 색으로 구분", () => {
  const tone = (code) => toDiscord(bot.outcomeCard(code)).embeds[0].color;
  for (const c of ["approved", "accepted", "fixed"]) assert.equal(tone(c), COLORS.ok, c);
  for (const c of ["escalated", "no_ruling", "no_arbiter", "not_fixed", "unverified", "unchecked", "review_failed"]) assert.equal(tone(c), COLORS.warn, c);
  for (const c of ["fix_failed", "owner_failed"]) assert.equal(tone(c), COLORS.error, c);
  assert.equal(tone("cancelled"), COLORS.muted);
  assert.equal(bot.outcomeCard(""), null, "검토를 생략했으면 카드도 없음");
  for (const c of ["approved", "escalated", "cancelled", "fix_failed"]) {
    const card = bot.outcomeCard(c, { reviews: 2, fixes: 1, ms: 125_000 });
    checkPayload(toDiscord(card), c);
    assert.equal(String(card), bot.outcomeLine(c), "글로는 예전의 한 줄 그대로");
    assert.equal(toDiscord(card).embeds[0].footer.text, "검토 2회 · 수정 1회 · 걸린 시간 2분 5초");
  }
  assert.match(bot.outcomeLine("cancelled"), /^🛑 \*\*작업 중단\*\*/);
  assert.doesNotMatch(bot.outcomeLine("cancelled"), /작업 완료/);
});

test("작업 중 상태 카드: 역할 색, 최근 단계, [중단] 버튼", async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = [];
  const ui = { status: async (v) => (seen.push(v), { edit: async (x) => void seen.push(x), remove: async () => {} }) };
  const p = bot.makeProgress(ui, { interval: 10, reportEvery: 0, who: "reviewer" });
  p.step("읽기: src/a_b*.js");
  p.step("mcp__x__y");
  await wait(50);
  await p.done();
  const card = seen.at(-1);
  assert.ok(isCard(card));
  const d = toDiscord(card);
  checkPayload(d, "상태 카드");
  assert.equal(d.embeds[0].color, COLORS.reviewer);
  assert.equal(d.embeds[0].title, "🔍 리뷰어 검토 중");
  assert.equal(d.embeds[0].description, "✓ 읽기: `src/a_b*.js`\n▸ mcp\\_\\_x\\_\\_y", "지난 단계는 ✓, 지금 단계는 ▸. 경로는 코드 글씨로, 꾸밈 문자는 그대로 보이게");
  assert.match(d.embeds[0].footer.text, /^2단계 · \d+초$/);
  assert.deepEqual(d.components[0].components.map((b) => [b.custom_id, b.label, b.style]), [[bot.STOP_BUTTON_ID, "중단", 4]]);
});

test("판정 줄 떼어 내기", () => {
  assert.equal(bot.stripProtocol("좋아요.\n\nPROGRESS: YES\nVERDICT: APPROVED\n"), "좋아요.");
  assert.equal(bot.stripProtocol("1. 반영됨\nCHECK: DONE"), "1. 반영됨");
  assert.equal(bot.stripProtocol("RULING: FIX"), "");
  assert.equal(bot.stripProtocol("VERDICT: APPROVED 라고 쓰면 승인입니다.\n설명 끝"), "VERDICT: APPROVED 라고 쓰면 승인입니다.\n설명 끝", "글 중간의 것은 그대로");
  assert.equal(bot.stripProtocol("판정 없이 끝난 글"), "판정 없이 끝난 글");
  // 떼어 낸 뒤에도 판정은 원문에서 읽는다
  assert.equal(bot.verdict("좋아요.\nVERDICT: APPROVED"), "APPROVED");
});
