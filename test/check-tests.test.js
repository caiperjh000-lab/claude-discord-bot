// 시험 결과표 도구(tools/check-tests.mjs) 시험: npm test
// 기존 시험이 사라지거나, 사유 없이 건너뛰거나, 돌던 시험이 건너뜀으로 바뀌거나,
// 기준선 파일(test/baseline.json)을 덧붙이기 말고 고치면 잡아내는지 확인한다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { addNew, checkAppendOnly, classify, compare, countProblems, formatReport } from "../tools/check-tests-lib.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(repo, "tools", "check-tests.mjs");

// ── 결과 분류 ─────────────────────────────────────────
const ROOT = path.join(os.tmpdir(), "check-tests-no-such-root");
const F = (name) => path.join(ROOT, "test", name);
const ev = (e, file, name, extra = {}) => ({ e, file, name, nesting: 0, ...extra });

test("결과 분류: 통과·실패·건너뜀·할 일을 나누고, 묶음(suite)은 세지 않는다", () => {
  const f = F("a.test.js");
  const r = classify(
    [
      ev("start", f, "통과"),
      ev("pass", f, "통과", { kind: "test" }),
      ev("pass", f, "사유 있음", { kind: "test", skip: " 윈도우에서만 " }),
      ev("pass", f, "사유 없음", { kind: "test", skip: true }),
      ev("pass", f, "빈 사유", { kind: "test", skip: "  " }),
      ev("fail", f, "실패", { kind: "test", failure: "testCodeFailure" }),
      ev("fail", f, "시간 초과", { kind: "test", failure: "testTimeoutFailure" }),
      ev("fail", f, "할 일", { kind: "test", todo: true }),
      ev("pass", f, "묶음", { kind: "suite" }),
    ],
    ROOT,
  );
  assert.deepEqual(
    r.tests.map((t) => [t.id, t.status, t.reason]),
    [
      ["test/a.test.js › 통과", "pass", ""],
      ["test/a.test.js › 사유 있음", "skip", "윈도우에서만"],
      ["test/a.test.js › 사유 없음", "skip", ""],
      ["test/a.test.js › 빈 사유", "skip", ""],
      ["test/a.test.js › 실패", "fail", ""],
      ["test/a.test.js › 시간 초과", "fail", ""],
      ["test/a.test.js › 할 일", "todo", ""],
    ],
  );
  assert.deepEqual(r.counts, { tests: 7, pass: 1, fail: 2, skip: 3, todo: 1 });
});

test("결과 분류: 이름이 같은 시험은 순번으로, 안쪽 시험은 바깥 이름을 붙여 구분한다", () => {
  const f = F("b.test.js");
  const r = classify(
    [
      ev("start", f, "같은 이름"),
      ev("pass", f, "같은 이름", { kind: "test" }),
      ev("start", f, "같은 이름"),
      ev("pass", f, "같은 이름", { kind: "test" }),
      ev("start", f, "부모"),
      ev("start", f, "자식", { nesting: 1 }),
      ev("pass", f, "자식", { nesting: 1, kind: "test" }),
      ev("pass", f, "부모", { kind: "test" }),
      ev("start", f, "묶음"),
      ev("start", f, "자식", { nesting: 1 }),
      ev("pass", f, "자식", { nesting: 1, kind: "test" }),
      ev("pass", f, "묶음", { kind: "suite" }),
      ev("pass", F("c.test.js"), "같은 이름", { kind: "test" }),
    ],
    ROOT,
  );
  assert.deepEqual(
    r.tests.map((t) => t.id),
    [
      "test/b.test.js › 같은 이름",
      "test/b.test.js › 같은 이름 #2",
      "test/b.test.js › 부모 › 자식",
      "test/b.test.js › 부모",
      "test/b.test.js › 묶음 › 자식",
      "test/c.test.js › 같은 이름",
    ],
  );
});

test("결과 분류: 파일 위치가 주소(file://) 모양으로 와도 같은 이름표가 된다 (Node.js 버전에 따라 다름)", () => {
  const url = pathToFileURL(F("u.test.js")).href;
  assert.ok(url.startsWith("file://"), url);
  const r = classify([ev("start", url, "주소로 온 시험"), ev("pass", url, "주소로 온 시험", { kind: "test" }), ev("pass", undefined, "위치 없음", { kind: "test" })], ROOT);
  assert.deepEqual(
    r.tests.map((t) => t.id),
    ["test/u.test.js › 주소로 온 시험", "(파일 모름) › 위치 없음"],
  );
});

test("결과 분류: Node.js가 낸 합계 줄을 읽는다 (여러 번 나오면 마지막 것이 전체 합계)", () => {
  const diag = (message) => ({ e: "diag", message });
  const r = classify(
    [diag("tests 3"), diag("tests 200"), diag("suites 0"), diag("pass 176"), diag("fail 0"), diag("cancelled 0"), diag("skipped 24"), diag("todo 0"), diag("duration_ms 12.5"), diag("tests 5 more")],
    ROOT,
  );
  assert.deepEqual(r.node, { tests: 200, pass: 176, fail: 0, cancelled: 0, skipped: 24, todo: 0 });
  assert.equal(classify([], ROOT).node, null, "합계 줄이 없으면 null");
});

// ── 기준선과 비교 ─────────────────────────────────────
const BASE = () => ({
  base: "abc1234",
  recorded: { date: "2026-12-04", platform: "win32", node: "v26.14.0", tests: 4, pass: 3, fail: 0, skip: 1 },
  tests: ["test/a.test.js › 하나", "test/a.test.js › 둘", "test/a.test.js › 윈도우 전용", "test/a.test.js › 리눅스 전용"],
  added: [{ task: "0-1", tests: ["test/b.test.js › 새 시험"] }],
  reasons: {
    "윈도우에서만": { on: ["linux", "darwin"], why: "윈도우용 스크립트를 돌리는 시험" },
    "리눅스에서만": { on: ["win32", "darwin"], why: "리눅스용 스크립트를 돌리는 시험" },
    "git이 없음": { on: [], env: true, why: "git이 설치되지 않은 환경" },
  },
  skips: {
    win32: { "리눅스에서만": ["test/a.test.js › 리눅스 전용"] },
    linux: { "윈도우에서만": ["test/a.test.js › 윈도우 전용"] },
    env: { "git이 없음": ["test/a.test.js › 둘"] },
  },
});
// 윈도우에서 문제없이 돈 결과
const WIN = {
  "test/a.test.js › 하나": "pass",
  "test/a.test.js › 둘": "pass",
  "test/a.test.js › 윈도우 전용": "pass",
  "test/a.test.js › 리눅스 전용": ["skip", "리눅스에서만"],
  "test/b.test.js › 새 시험": "pass",
};
function result(statuses) {
  const tests = Object.entries(statuses).map(([id, s]) => ({
    id,
    file: id.split(" › ")[0],
    name: id.split(" › ").at(-1),
    status: Array.isArray(s) ? "skip" : s,
    reason: Array.isArray(s) ? s[1] : "",
  }));
  const n = (k) => tests.filter((t) => t.status === k).length;
  return {
    tests,
    counts: { tests: tests.length, pass: n("pass"), fail: n("fail"), skip: n("skip"), todo: n("todo") },
    node: { tests: tests.length, pass: n("pass"), fail: n("fail"), cancelled: 0, skipped: n("skip"), todo: n("todo") },
  };
}
const problemsOf = (statuses, platform = "win32") => compare(result(statuses), BASE(), platform);
const A = "test/a.test.js › ";

test("비교: 기준선대로 돌았으면 문제가 없다", () => {
  const p = problemsOf(WIN);
  assert.equal(countProblems(p), 0, JSON.stringify(p));
  assert.deepEqual(p.envSkipped, []);
});

test("비교: 등록된 시험이 사라지면 걸린다 (기준선 200개와 그 뒤 더한 시험 모두)", () => {
  const { [A + "둘"]: gone, ...rest } = WIN;
  assert.deepEqual(problemsOf(rest).missing, [A + "둘"]);
  const { "test/b.test.js › 새 시험": gone2, ...rest2 } = WIN;
  assert.deepEqual(problemsOf(rest2).missing, ["test/b.test.js › 새 시험"]);
  assert.equal(countProblems(problemsOf(rest)), 1);
});

test("비교: 실패한 시험과 '할 일(todo)' 표시가 붙은 시험은 걸린다", () => {
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: "fail" }).failed, [A + "하나"]);
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: "todo" }).todo, [A + "하나"]);
});

test("비교: 사유 없는 건너뜀, 목록에 없는 사유, 이 운영체제에 맞지 않는 사유는 걸린다", () => {
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", ""] }).noReason, [A + "하나"]);
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", "귀찮아서"] }).unknownReason, [{ id: A + "하나", reason: "귀찮아서" }]);
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", "윈도우에서만"] }).wrongPlatform, [{ id: A + "하나", reason: "윈도우에서만" }]);
  // 그 뒤 더한 시험도 사유는 맞아야 한다
  assert.deepEqual(problemsOf({ ...WIN, "test/b.test.js › 새 시험": ["skip", "윈도우에서만"] }).wrongPlatform, [
    { id: "test/b.test.js › 새 시험", reason: "윈도우에서만" },
  ]);
  assert.equal(countProblems(problemsOf({ ...WIN, "test/b.test.js › 새 시험": ["skip", "리눅스에서만"] })), 0, "맞는 사유면 더한 시험은 통과");
});

test("비교: 기준선에서 돌던 시험을 건너뜀으로 바꾸면, 사유가 그럴듯해도 걸린다", () => {
  // '리눅스에서만'은 윈도우에서 쓸 수 있는 사유지만, '하나'는 윈도우에서 돌던 시험이다
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", "리눅스에서만"] }).newlySkipped, [{ id: A + "하나", reason: "리눅스에서만" }]);
  // 환경 사유(git이 없음)는 그 사유로 건너뛸 수 있다고 적힌 시험에만 통한다
  const listed = problemsOf({ ...WIN, [A + "둘"]: ["skip", "git이 없음"] });
  assert.equal(countProblems(listed), 0, JSON.stringify(listed));
  assert.deepEqual(listed.envSkipped, [{ id: A + "둘", reason: "git이 없음" }]);
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", "git이 없음"] }).newlySkipped, [{ id: A + "하나", reason: "git이 없음" }]);
});

test("비교: 건너뛴다고 적힌 시험이 실제로는 돌면 걸린다 (기록이 사실과 같아야 한다)", () => {
  assert.deepEqual(problemsOf({ ...WIN, [A + "리눅스 전용"]: "pass" }).unexpectedRun, [A + "리눅스 전용"]);
});

test("비교: 건너뜀 목록이 없는 운영체제에서는 사유가 맞는지만 본다", () => {
  const mac = { ...WIN, [A + "윈도우 전용"]: ["skip", "윈도우에서만"] };
  assert.equal(countProblems(problemsOf(mac, "darwin")), 0);
  assert.deepEqual(problemsOf({ ...WIN, [A + "하나"]: ["skip", "git이 없음"] }, "darwin").newlySkipped, [{ id: A + "하나", reason: "git이 없음" }]);
});

test("비교: 등록하지 않은 새 시험은 걸린다 (등록해 두어야 나중에 사라져도 알 수 있다)", () => {
  assert.deepEqual(problemsOf({ ...WIN, "test/c.test.js › 몰래 더함": "pass" }).unregistered, ["test/c.test.js › 몰래 더함"]);
});

test("비교: 센 숫자가 Node.js의 합계와 다르거나, 합계를 읽지 못했으면 걸린다", () => {
  const off = result(WIN);
  off.node.pass += 1;
  assert.equal(compare(off, BASE(), "win32").countMismatch.length, 1);
  const none = result(WIN);
  none.node = null;
  assert.equal(compare(none, BASE(), "win32").countMismatch.length, 1);
  // 시간 초과로 끊긴 시험을 Node.js는 '취소'로 따로 센다 — 이 도구는 실패로 센다
  const cancelled = result({ ...WIN, [A + "하나"]: "fail" });
  cancelled.node.fail = 0;
  cancelled.node.cancelled = 1;
  assert.deepEqual(compare(cancelled, BASE(), "win32").countMismatch, []);
});

// ── 기준선 파일은 덧붙이기만 ──────────────────────────
test("기준선 파일: 새 시험·새 사유·새 운영체제를 덧붙이는 것과 더 엄격해지는 변경은 괜찮다", () => {
  const prev = BASE();
  assert.deepEqual(checkAppendOnly(prev, BASE()), []);
  const next = BASE();
  next.added.push({ task: "0-2", tests: ["test/c.test.js › 또 새 시험"] });
  next.reasons["새 사유"] = { on: ["win32"], why: "새로 생긴 사유" };
  next.skips.darwin = { "윈도우에서만": [A + "윈도우 전용"] };
  next.skips.win32["리눅스에서만"] = []; // 건너뛰던 시험이 이제 돈다
  assert.deepEqual(checkAppendOnly(prev, next), []);
});

test("기준선 파일: 시험을 빼거나, 기록한 숫자를 고치거나, 건너뛰어도 되는 범위를 넓히면 걸린다", () => {
  const prev = BASE();
  const bad = (change) => {
    const next = BASE();
    change(next);
    return checkAppendOnly(prev, next);
  };
  assert.equal(bad((b) => b.tests.pop()).length, 1, "기준선 시험을 뺌");
  assert.equal(bad((b) => (b.tests[0] = A + "이름 바꿈")).length, 1, "기준선 시험의 이름을 바꿈");
  assert.equal(bad((b) => (b.recorded.pass = 4)).length, 1, "기록한 숫자를 고침");
  assert.equal(bad((b) => (b.base = "zzz9999")).length, 1, "기준 지점을 고침");
  assert.equal(bad((b) => (b.added = [])).length, 1, "더한 시험을 뺌");
  assert.equal(bad((b) => b.skips.win32["리눅스에서만"].push(A + "하나")).length, 1, "돌던 시험을 건너뛰어도 되는 목록에 넣음");
  assert.equal(bad((b) => (b.skips.win32["새 사유"] = [A + "하나"])).length, 1, "다른 사유로 넣어도 마찬가지");
  assert.equal(bad((b) => b.skips.env["git이 없음"].push(A + "하나")).length, 1, "환경 사유 목록에 넣음");
  assert.equal(bad((b) => b.reasons["윈도우에서만"].on.push("win32")).length, 1, "사유가 통하는 운영체제를 넓힘");
  assert.equal(bad((b) => (b.reasons["윈도우에서만"].env = true)).length, 1, "사유를 어디서나 통하게 바꿈");
});

test("새 시험 등록: added에 덧붙이기만 하고 나머지는 그대로 둔다", () => {
  const b = BASE();
  const next = addNew(b, ["test/c.test.js › 새로 더함", "test/c.test.js › 또 더함"], "0-2");
  assert.deepEqual(next.added, [
    { task: "0-1", tests: ["test/b.test.js › 새 시험"] },
    { task: "0-2", tests: ["test/c.test.js › 새로 더함", "test/c.test.js › 또 더함"] },
  ]);
  assert.deepEqual({ ...next, added: b.added }, b, "다른 항목은 그대로");
  assert.deepEqual(b, BASE(), "받은 것을 고치지 않는다");
  assert.deepEqual(checkAppendOnly(b, next), []);
  // 같은 작업 이름으로 한 번 더 등록하면 그 묶음 뒤에 붙인다
  assert.deepEqual(addNew(next, ["test/c.test.js › 셋째"], "0-2").added.at(-1), {
    task: "0-2",
    tests: ["test/c.test.js › 새로 더함", "test/c.test.js › 또 더함", "test/c.test.js › 셋째"],
  });
});

// ── 결과표 ────────────────────────────────────────────
test("결과표: 기준선 숫자 한 줄, 건너뛴 시험을 사유별로 전부, 문제 목록을 보여 준다", () => {
  const b = BASE();
  const show = (statuses) => {
    const r = result(statuses);
    return formatReport({ result: r, baseline: b, problems: compare(r, b, "win32"), platform: "win32", node: "v26.14.0" });
  };
  const good = show(WIN);
  assert.ok(good.includes("win32 · Node.js v26.14.0"), good);
  assert.ok(good.includes("기준선 4개 모두 있음 · 통과 3 · 실패 0 · 건너뜀 1 · 사유 없는 건너뜀 0"), good);
  assert.ok(good.includes("리눅스에서만 — 1개"), good);
  assert.ok(good.includes("리눅스용 스크립트를 돌리는 시험"), "사유마다 왜 괜찮은지도 보여 준다");
  assert.ok(good.includes(A + "리눅스 전용"), good);
  assert.ok(good.includes("문제 없음"), good);

  const { [A + "둘"]: gone, ...rest } = WIN;
  const bad = show({ ...rest, [A + "하나"]: ["skip", ""] });
  assert.ok(bad.includes("기준선 4개 가운데 1개 없음 · 통과 1 · 실패 0 · 건너뜀 2 · 사유 없는 건너뜀 1"), bad);
  assert.ok(bad.includes(`없어짐: ${A}둘`), bad);
  assert.ok(bad.includes(`사유 없이 건너뜀: ${A}하나`), bad);
  assert.ok(bad.includes("문제 2건"), bad);
  assert.equal(bad.includes("문제 없음"), false);
});

// ── 이 저장소의 기준선 파일 ───────────────────────────
test("기준선 파일: 6576fda의 200개와 그날의 숫자(통과 176 · 실패 0 · 건너뜀 24)가 그대로 적혀 있다", () => {
  const b = JSON.parse(fs.readFileSync(path.join(repo, "test", "baseline.json"), "utf8"));
  assert.equal(b.base, "6576fda");
  assert.deepEqual(b.recorded, { date: "2026-12-04", platform: "win32", node: "v26.14.0", tests: 200, pass: 176, fail: 0, skip: 24 });
  assert.equal(b.tests.length, 200);
  assert.equal(new Set(b.tests).size, 200, "같은 이름이 두 번 적혀 있지 않다");
  // 건너뛴 24개가 사유별로 적혀 있다
  const perReason = Object.fromEntries(Object.entries(b.skips.win32).map(([reason, ids]) => [reason, ids.length]));
  assert.deepEqual(perReason, {
    "윈도우는 실행 권한 구분이 없음": 1,
    "리눅스·macOS에서만 (윈도우는 심볼릭 링크를 만들려면 관리자 권한이 필요)": 2,
    "리눅스·macOS에서만 (bash와 pgrep 필요)": 12,
    "리눅스·macOS에서만 (bash, pgrep, git 필요)": 6,
    "확인용 서버(CI)의 리눅스에서, systemd 사용자 서비스를 쓸 수 있을 때만": 1,
    "리눅스·macOS에서만 (윈도우는 chmod식 파일 권한 구분이 없음)": 1,
    "리눅스에서만 확인": 1,
  });
  assert.equal(Object.values(b.skips.win32).flat().length, 24);
  assert.deepEqual(Object.fromEntries(Object.entries(b.skips.linux).map(([reason, ids]) => [reason, ids.length])), { "윈도우에서만": 18 });
  // 목록에 적힌 사유와 시험은 모두 실제로 있는 것이고, 사유마다 왜 괜찮은지가 적혀 있다
  for (const [group, byReason] of Object.entries(b.skips)) {
    for (const [reason, ids] of Object.entries(byReason)) {
      assert.ok(b.reasons[reason], `${group}: 사유 목록에 없는 사유 — ${reason}`);
      for (const id of ids) assert.ok(b.tests.includes(id), `${group}: 기준선에 없는 시험 — ${id}`);
    }
  }
  for (const [reason, r] of Object.entries(b.reasons)) {
    assert.ok(typeof r.why === "string" && r.why.length >= 10, `왜 괜찮은지가 없음 — ${reason}`);
    assert.ok(Array.isArray(r.on), `통하는 운영체제 목록이 없음 — ${reason}`);
  }
});

// ── 도구를 실제로 실행 ────────────────────────────────
// 임시 폴더에 작은 시험 묶음을 만들고 도구를 돌린다. 임시 폴더 밖에는 아무것도 쓰지 않는다.
const FIXTURE = [
  'const test = require("node:test");',
  'require("node:fs").writeFileSync(require("node:path").join(__dirname, "..", "ran.txt"), "1");',
  'test("하나", () => {});',
  'test("둘", () => {});',
  'test("건너뜀", { skip: "환경 사유" }, () => {});',
  "",
].join("\n");
const fixtureBaseline = (more = []) => ({
  base: "fixture",
  recorded: { date: "2026-01-01", platform: "any", node: "any", tests: 3 + more.length, pass: 2, fail: 0, skip: 1 },
  tests: ["test/a.test.js › 하나", "test/a.test.js › 둘", "test/a.test.js › 건너뜀", ...more.map((n) => `test/a.test.js › ${n}`)],
  added: [],
  reasons: { "환경 사유": { on: [], env: true, why: "시험용으로 만든 사유" } },
  skips: { env: { "환경 사유": ["test/a.test.js › 건너뜀"] } },
});
function project(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "check-tests-")));
  for (const [name, body] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body, null, 2) + "\n");
  }
  return dir;
}
function cli(dir, args = [], env = {}) {
  // 바깥(이 시험을 돌리는 쪽)의 설정이 안쪽 실행에 섞이지 않게 한다: 작업 요약 파일, 비교할 기준 지점
  const e = { ...process.env };
  delete e.GITHUB_STEP_SUMMARY;
  delete e.CHECK_TESTS_BASE;
  const r = spawnSync(process.execPath, [CLI, "--root", dir, ...args], { encoding: "utf8", env: { ...e, ...env }, windowsHide: true, timeout: 120_000 });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
}
const RUN = { timeout: 300_000 };

test("도구 실행: 기준선대로 돌면 0으로 끝나고, 숫자와 건너뛴 시험의 사유를 보여 준다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  const r = cli(dir);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes("기준선 3개 모두 있음 · 통과 2 · 실패 0 · 건너뜀 1 · 사유 없는 건너뜀 0"), r.out);
  assert.ok(r.out.includes("환경 사유 — 1개") && r.out.includes("test/a.test.js › 건너뜀"), r.out);
  assert.ok(r.out.includes("문제 없음"), r.out);
});

test("도구 실행: 시험이 하나라도 실패하면 0이 아닌 값으로 끝난다", RUN, () => {
  const dir = project({
    "test/a.test.js": FIXTURE + 'test("깨짐", () => { throw new Error("일부러 낸 오류"); });\n',
    "test/baseline.json": fixtureBaseline(["깨짐"]),
  });
  const r = cli(dir);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("실패: test/a.test.js › 깨짐"), r.out);
});

test("도구 실행: '할 일(todo)' 표시로 실패를 가려도 잡는다 (Node.js는 0으로 끝나지만 이 도구는 아니다)", RUN, () => {
  const dir = project({
    "test/a.test.js": FIXTURE + 'test("가려진 실패", { todo: true }, () => { throw new Error("일부러 낸 오류"); });\n',
    "test/baseline.json": fixtureBaseline(["가려진 실패"]),
  });
  const r = cli(dir);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("'할 일(todo)' 표시: test/a.test.js › 가려진 실패"), r.out);
});

test("도구 실행: 사유 없이 건너뛴 시험이 있으면 1로 끝난다", RUN, () => {
  const dir = project({
    "test/a.test.js": FIXTURE + 'test("그냥 건너뜀", { skip: true }, () => {});\n',
    "test/baseline.json": fixtureBaseline(["그냥 건너뜀"]),
  });
  const r = cli(dir);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("사유 없이 건너뜀: test/a.test.js › 그냥 건너뜀"), r.out);
});

test("도구 실행: 기준선에 있던 시험이 없어지면 1로 끝난다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline(["지워진 시험"]) });
  const r = cli(dir);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("없어짐: test/a.test.js › 지워진 시험"), r.out);
  assert.ok(r.out.includes("기준선 4개 가운데 1개 없음"), r.out);
});

test("도구 실행: 등록하지 않은 새 시험은 걸리고, --add로 등록하면(덧붙이기만) 통과한다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE + 'test("새로 쓴 시험", () => {});\n', "test/baseline.json": fixtureBaseline() });
  const file = path.join(dir, "test", "baseline.json");
  const before = JSON.parse(fs.readFileSync(file, "utf8"));
  const first = cli(dir);
  assert.equal(first.code, 1, first.out);
  assert.ok(first.out.includes("등록되지 않은 새 시험: test/a.test.js › 새로 쓴 시험"), first.out);
  assert.ok(first.out.includes("--add"), "어떻게 등록하는지 알려 준다");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), before, "--add 없이는 파일을 고치지 않는다");

  const added = cli(dir, ["--add", "9-9"]);
  assert.equal(added.code, 0, added.out);
  const after = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(after.added, [{ task: "9-9", tests: ["test/a.test.js › 새로 쓴 시험"] }]);
  assert.deepEqual({ ...after, added: [] }, before, "다른 항목은 그대로");
  assert.ok(fs.readFileSync(file, "utf8").endsWith("}\n") && !fs.readFileSync(file, "utf8").includes("\r"), "줄바꿈은 LF");
  assert.equal(cli(dir).code, 0, "등록한 뒤에는 그냥 돌려도 통과");
});

test("도구 실행: 설정 파일(.env)이 있는 폴더에서는 시험을 돌리지 않는다 (실제 봇 폴더 보호)", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline(), ".env": "DISCORD_BOT_TOKEN=secret-token-value\n" });
  const r = cli(dir);
  assert.equal(r.code, 2, r.out);
  assert.ok(r.out.includes(".env"), r.out);
  assert.equal(r.out.includes("secret-token-value"), false, "설정 파일의 내용은 출력하지 않는다");
  assert.equal(fs.existsSync(path.join(dir, "ran.txt")), false, "시험이 한 줄도 돌지 않았다");
  assert.equal(cli(dir, ["--allow-env"]).code, 0, "--allow-env를 붙였을 때만 돈다");
  assert.equal(fs.existsSync(path.join(dir, "ran.txt")), true);
});

test("도구 실행: 자동 확인에서는 결과표를 작업 요약 파일에도 적는다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  const summary = path.join(dir, "summary.md");
  fs.writeFileSync(summary, "앞에 있던 내용\n");
  const r = cli(dir, [], { GITHUB_STEP_SUMMARY: summary });
  assert.equal(r.code, 0, r.out);
  const md = fs.readFileSync(summary, "utf8");
  assert.ok(md.startsWith("앞에 있던 내용\n"), "있던 내용 뒤에 덧붙인다");
  assert.ok(md.includes("기준선 3개 모두 있음 · 통과 2 · 실패 0 · 건너뜀 1 · 사유 없는 건너뜀 0"), md);
  assert.ok(md.includes("test/a.test.js › 건너뜀"), md);
});

test("도구 실행: 안쪽 시험과 묶음(describe)도 이름표가 붙고, 센 숫자가 Node.js의 합계와 맞는다", RUN, () => {
  const nested = [
    'const { test, describe, it } = require("node:test");',
    'test("부모", async (t) => { await t.test("자식", () => {}); });',
    'describe("묶음", () => { it("안쪽", () => {}); });',
    'test("같은 이름", () => {});',
    'test("같은 이름", () => {});',
    "",
  ].join("\n");
  const N = "test/n.test.js › ";
  const baseline = { ...fixtureBaseline(), tests: [N + "부모 › 자식", N + "부모", N + "묶음 › 안쪽", N + "같은 이름", N + "같은 이름 #2"], skips: {} };
  const dir = project({ "test/n.test.js": nested, "test/baseline.json": baseline });
  const r = cli(dir);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes("기준선 5개 모두 있음 · 통과 5 · 실패 0 · 건너뜀 0 · 사유 없는 건너뜀 0"), r.out);
});

test("도구 실행: 시험 파일이 읽다가 죽으면 1로 끝나고, 그 파일의 시험이 없어졌다고 알려 준다", RUN, () => {
  const dir = project({
    "test/a.test.js": FIXTURE,
    "test/crash.test.js": 'const test = require("node:test");\ntest("돌기 전에 죽음", () => {});\nthrow new Error("일부러 낸 오류");\n',
    "test/baseline.json": { ...fixtureBaseline(), tests: [...fixtureBaseline().tests, "test/crash.test.js › 돌기 전에 죽음"] },
  });
  const r = cli(dir);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("없어짐: test/crash.test.js › 돌기 전에 죽음"), r.out);
});

test("도구 실행: 실패나 다른 문제가 있는 실행에서는 --add를 붙여도 기준선 파일을 고치지 않는다", RUN, () => {
  // 시험 파일이 죽으면 Node.js는 '파일 이름으로 된 실패한 시험'을 하나 보고한다. 그런 것이 등록되면 안 된다.
  const crashed = project({
    "test/a.test.js": FIXTURE + 'test("새로 쓴 시험", () => {});\n',
    "test/crash.test.js": 'throw new Error("일부러 낸 오류");\n',
    "test/baseline.json": fixtureBaseline(),
  });
  // 사유 없는 건너뜀이 있는 실행 (시험 프로그램은 0으로 끝난다)
  const sloppy = project({
    "test/a.test.js": FIXTURE + 'test("새로 쓴 시험", () => {});\ntest("그냥 건너뜀", { skip: true }, () => {});\n',
    "test/baseline.json": fixtureBaseline(["그냥 건너뜀"]),
  });
  for (const dir of [crashed, sloppy]) {
    const file = path.join(dir, "test", "baseline.json");
    const before = fs.readFileSync(file, "utf8");
    const r = cli(dir, ["--add", "9-9"]);
    assert.equal(r.code, 1, r.out);
    assert.equal(fs.readFileSync(file, "utf8"), before, "기준선 파일은 그대로");
    assert.ok(r.out.includes("등록하지 않았습니다"), r.out);
  }
});

test("도구 실행: 시험 프로그램이 0이 아닌 값으로 끝나면, 결과표에 문제가 없어도 그 값 그대로 끝난다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  // 시험을 돌리는 프로그램(node --test) 자신만 5로 끝나게 한다. 시험은 모두 통과한다.
  const preload = path.join(dir, "exit5.cjs");
  fs.writeFileSync(preload, 'if (process.execArgv.includes("--test")) process.on("exit", () => { process.exitCode = 5; });\n');
  const r = cli(dir, [], { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require "${preload.replace(/\\/g, "/")}"`.trim() });
  assert.ok(r.out.includes("문제 없음"), r.out);
  assert.equal(r.code, 5, r.out);
  // 그런 실행에서는 새 시험도 등록하지 않는다
  fs.appendFileSync(path.join(dir, "test", "a.test.js"), 'test("새로 쓴 시험", () => {});\n');
  const before = fs.readFileSync(path.join(dir, "test", "baseline.json"), "utf8");
  const add = cli(dir, ["--add", "9-9"], { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require "${preload.replace(/\\/g, "/")}"`.trim() });
  assert.equal(add.code, 5, add.out);
  assert.equal(fs.readFileSync(path.join(dir, "test", "baseline.json"), "utf8"), before, "기준선 파일은 그대로");
});

test("도구 실행: 옵션을 잘못 주거나 기준선 파일을 읽을 수 없으면 시험을 돌리지 않고 2로 끝난다", RUN, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  const notRun = (r) => {
    assert.equal(r.code, 2, r.out);
    assert.equal(fs.existsSync(path.join(dir, "ran.txt")), false, "시험이 한 줄도 돌지 않았다");
  };
  const unknown = cli(dir, ["--no-such-option"]);
  notRun(unknown);
  assert.ok(unknown.out.includes("쓰는 법"), unknown.out);
  notRun(cli(dir, ["--add"]));
  notRun(cli(dir, ["--add", "이름 에 빈칸"]));
  notRun(cli(dir, ["--baseline", path.join(dir, "no-such-file.json")]));
  fs.writeFileSync(path.join(dir, "broken.json"), "{ 깨진 파일");
  notRun(cli(dir, ["--baseline", path.join(dir, "broken.json")]));
  fs.writeFileSync(path.join(dir, "empty.json"), "{}\n");
  notRun(cli(dir, ["--baseline", path.join(dir, "empty.json")]));
});

const hasGit = spawnSync("git", ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
test("도구 실행: --base로 준 지점의 기준선 파일과 비교해, 덧붙이기 말고 고쳤으면 1로 끝난다", { ...RUN, skip: hasGit ? false : "git이 없음" }, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")}\n${r.stdout}${r.stderr}`);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "기준");
  assert.equal(cli(dir, ["--base", "HEAD"]).code, 0, "고치지 않았으면 통과");

  // 시험 '둘'을 지우고 기준선 파일에서도 뺀다 → 시험 자체는 다 통과하지만, 기준선을 고친 것이 걸린다
  fs.writeFileSync(path.join(dir, "test", "a.test.js"), FIXTURE.replace('test("둘", () => {});\n', ""));
  const b = fixtureBaseline();
  b.tests = b.tests.filter((id) => id !== "test/a.test.js › 둘");
  fs.writeFileSync(path.join(dir, "test", "baseline.json"), JSON.stringify(b, null, 2) + "\n");
  assert.equal(cli(dir).code, 0, "비교할 지점을 주지 않으면 알 수 없다");
  const r = cli(dir, ["--base", "HEAD"]);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes("기준선 파일"), r.out);
  // 환경변수로 줘도 같다 (자동 확인이 쓰는 방식)
  assert.equal(cli(dir, [], { CHECK_TESTS_BASE: "HEAD" }).code, 1);
  // 없는 지점이면 통과시키지 않는다
  assert.equal(cli(dir, ["--base", "no-such-ref"]).code, 1);
});

test("도구 실행: 비교할 지점의 이름이 이상하거나 기준선 파일이 폴더 밖에 있으면, 비교하지 못한 채 통과시키지 않는다", { ...RUN, skip: hasGit ? false : "git이 없음" }, () => {
  const dir = project({ "test/a.test.js": FIXTURE, "test/baseline.json": fixtureBaseline() });
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")}\n${r.stdout}${r.stderr}`);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "기준");
  // git 옵션처럼 보이는 이름은 git에 넘기지 않는다
  const odd = cli(dir, [], { CHECK_TESTS_BASE: "-c" });
  assert.equal(odd.code, 1, odd.out);
  assert.ok(odd.out.includes("이름이 올바르지 않습니다"), odd.out);
  // 폴더 밖의 기준선 파일은 그 지점의 것과 비교할 수 없다
  const outside = project({ "baseline.json": fixtureBaseline() });
  const far = cli(dir, ["--baseline", path.join(outside, "baseline.json"), "--base", "HEAD"]);
  assert.equal(far.code, 1, far.out);
  assert.ok(far.out.includes("폴더 밖"), far.out);
});
