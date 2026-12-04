// 시험 결과표 도구의 판단 부분: node --test가 낸 사건을 세고, 기준선(test/baseline.json)과 비교하고, 결과표 글을 만든다.
// 여기서는 파일을 읽거나 프로그램을 실행하지 않는다 (그 일은 check-tests.mjs가 한다). 설명: docs/testing.md
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEP = " › ";
const isSet = (v) => v !== undefined && v !== null && v !== false;

function relFile(file, root) {
  if (typeof file !== "string" || !file) return "(파일 모름)";
  if (file.startsWith("file://")) {
    // Node.js 버전에 따라, import로 쓴 시험 파일의 위치가 경로가 아닌 주소(file://…)로 온다
    try {
      file = fileURLToPath(file);
    } catch {
      /* 주소로 읽을 수 없으면 온 그대로 쓴다 */
    }
  }
  const rel = path.relative(root, file);
  const inside = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  return (inside ? rel : file).split(path.sep).join("/");
}

// 보고기(check-tests-reporter.mjs)가 적은 사건들 → 시험 하나하나의 결과.
// 시험의 이름표(id)는 "파일 › 시험 이름"이다. 안쪽 시험은 바깥 이름을 앞에 붙이고, 한 파일에 같은 이름이 또 나오면 " #2"를 붙인다.
// 묶음(suite)은 시험으로 세지 않는다 (Node.js가 세는 방식과 같다).
export function classify(events, root) {
  const stacks = new Map(); // 파일 → 지금 열려 있는 이름들 (깊이 순)
  const seen = new Map(); // 이름표 → 나온 횟수
  const tests = [];
  const node = {};
  for (const ev of events) {
    if (ev.e === "diag") {
      // Node.js가 끝에 내는 합계 줄. 여러 번 나오면 마지막 것이 전체 합계다.
      const m = /^(tests|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(String(ev.message ?? ""));
      if (m) node[m[1]] = Number(m[2]);
      continue;
    }
    if (ev.e !== "start" && ev.e !== "pass" && ev.e !== "fail") continue;
    const file = relFile(ev.file, root);
    const depth = Number.isInteger(ev.nesting) && ev.nesting > 0 ? ev.nesting : 0;
    const name = String(ev.name ?? "");
    if (!stacks.has(file)) stacks.set(file, []);
    const stack = stacks.get(file);
    stack.length = Math.min(stack.length, depth);
    while (stack.length < depth) stack.push("(?)"); // 바깥 시험의 시작을 보지 못했을 때
    stack[depth] = name;
    if (ev.e === "start") continue;
    const names = stack.slice(0, depth + 1);
    stack.length = depth; // 이 시험은 끝났다
    if (ev.kind === "suite") continue;
    const base = [file, ...names].join(SEP);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const todo = isSet(ev.todo);
    const skipped = isSet(ev.skip);
    const status = todo ? "todo" : skipped ? "skip" : ev.e === "pass" ? "pass" : "fail";
    const reason = status === "skip" && typeof ev.skip === "string" ? ev.skip.trim() : "";
    tests.push({ id: n === 1 ? base : `${base} #${n}`, file, name, status, reason });
  }
  const count = (s) => tests.filter((t) => t.status === s).length;
  return {
    tests,
    counts: { tests: tests.length, pass: count("pass"), fail: count("fail"), skip: count("skip"), todo: count("todo") },
    node: Object.keys(node).length ? node : null,
  };
}

const idsOf = (byReason) => Object.values(byReason ?? {}).flat();
const addedIds = (baseline) => (baseline.added ?? []).flatMap((a) => a.tests ?? []);

// 결과를 기준선과 비교한다. 돌려주는 것은 종류별 문제 목록이고, envSkipped만 문제가 아닌 참고 사항이다.
//  - 기준선 시험(tests): 건너뛰려면 그 운영체제의 목록(skips.<운영체제>)이나 환경 목록(skips.env)에 같은 사유로 적혀 있어야 한다.
//  - 그 뒤 더한 시험(added): 사유가 목록(reasons)에 있고 그 운영체제에서 통하는 사유면 된다.
export function compare(result, baseline, platform) {
  const p = { missing: [], failed: [], todo: [], noReason: [], unknownReason: [], wrongPlatform: [], newlySkipped: [], unexpectedRun: [], unregistered: [], countMismatch: [], envSkipped: [] };
  const frozen = new Set(baseline.tests ?? []);
  const known = new Set([...frozen, ...addedIds(baseline)]);
  const byId = new Map(result.tests.map((t) => [t.id, t]));
  const here = baseline.skips?.[platform];
  const listed = (group, t) => Boolean(baseline.skips?.[group]?.[t.reason]?.includes(t.id));

  for (const id of known) if (!byId.has(id)) p.missing.push(id);
  for (const t of result.tests) {
    if (!known.has(t.id)) p.unregistered.push(t.id);
    if (t.status === "fail") p.failed.push(t.id);
    else if (t.status === "todo") p.todo.push(t.id);
    if (t.status !== "skip") continue;
    const entry = { id: t.id, reason: t.reason };
    if (!t.reason) {
      p.noReason.push(t.id);
      continue;
    }
    const r = baseline.reasons?.[t.reason];
    if (!r) {
      p.unknownReason.push(entry);
      continue;
    }
    const onHere = Array.isArray(r.on) && r.on.includes(platform);
    if (!onHere && !r.env) {
      p.wrongPlatform.push(entry);
      continue;
    }
    if (!frozen.has(t.id)) {
      if (!onHere) p.envSkipped.push(entry);
    } else if (onHere) {
      if (here && !listed(platform, t)) p.newlySkipped.push(entry);
    } else if (listed("env", t)) {
      p.envSkipped.push(entry);
    } else {
      p.newlySkipped.push(entry);
    }
  }
  // 이 운영체제에서 건너뛴다고 적힌 기준선 시험이 실제로는 돌았는가
  for (const id of idsOf(here)) {
    const t = byId.get(id);
    if (t && t.status !== "skip") p.unexpectedRun.push(id);
  }
  // 센 숫자를 Node.js가 낸 합계와 맞춰 본다 (세는 방식이 어긋나면 이 도구를 믿을 수 없다)
  const c = result.counts;
  const n = result.node;
  if (!n) {
    p.countMismatch.push("Node.js가 낸 합계를 읽지 못해서, 센 숫자가 맞는지 확인하지 못했습니다.");
  } else {
    const pairs = [
      ["전체", c.tests, n.tests],
      ["통과", c.pass, n.pass],
      ["실패(취소 포함)", c.fail, (n.fail ?? NaN) + (n.cancelled ?? 0)],
      ["건너뜀", c.skip, n.skipped],
      ["할 일", c.todo, n.todo],
    ];
    const off = pairs.filter(([, mine, theirs]) => mine !== theirs).map(([label, mine, theirs]) => `${label} ${mine}≠${theirs}`);
    if (off.length) p.countMismatch.push(`센 숫자가 Node.js의 합계와 다릅니다 (이 도구≠Node.js): ${off.join(", ")}`);
  }
  return p;
}

export function countProblems(p) {
  return Object.entries(p).reduce((sum, [kind, list]) => (kind === "envSkipped" ? sum : sum + list.length), 0);
}

// 기준선 파일이 '덧붙이기만' 됐는지 본다 (이전 것 → 새 것). 고쳐진 곳마다 한 줄씩 돌려준다.
// 괜찮은 것: 새 시험 등록, 새 사유, 새 운영체제의 건너뜀 목록, 건너뜀 목록에서 빼기(더 엄격해짐).
export function checkAppendOnly(prev, next) {
  const out = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(prev.tests, next.tests)) out.push("기준선 파일: 기준선 시험 목록(tests)이 바뀌었습니다. 이 목록은 고정입니다.");
  if (!same(prev.base, next.base) || !same(prev.recorded, next.recorded)) out.push("기준선 파일: 기준 지점(base)이나 그날 기록한 숫자(recorded)가 바뀌었습니다. 고정입니다.");
  const nextAdded = new Set(addedIds(next));
  const dropped = addedIds(prev).filter((id) => !nextAdded.has(id));
  if (dropped.length) out.push(`기준선 파일: 등록돼 있던 시험 ${dropped.length}개가 빠졌습니다 (예: ${dropped[0]}).`);
  const known = new Set([...(prev.tests ?? []), ...addedIds(prev)]);
  for (const [group, byReason] of Object.entries(next.skips ?? {})) {
    if (!prev.skips || !(group in prev.skips)) continue; // 새 운영체제의 목록은 새로 알게 된 사실이다
    const before = new Set(idsOf(prev.skips[group]));
    const widened = idsOf(byReason).filter((id) => known.has(id) && !before.has(id));
    if (widened.length) out.push(`기준선 파일: 전부터 있던 시험 ${widened.length}개가 건너뛰어도 되는 목록(skips.${group})에 새로 들어갔습니다 (예: ${widened[0]}).`);
  }
  for (const [reason, was] of Object.entries(prev.reasons ?? {})) {
    const now = next.reasons?.[reason];
    if (!now) continue;
    const more = (now.on ?? []).filter((os) => !(was.on ?? []).includes(os));
    if (more.length || (now.env && !was.env)) out.push(`기준선 파일: 사유 "${reason}"가 통하는 범위가 넓어졌습니다.`);
  }
  return out;
}

// 등록되지 않은 새 시험을 added에 덧붙인 새 기준선을 돌려준다 (받은 것은 고치지 않는다).
export function addNew(baseline, ids, task) {
  const added = (baseline.added ?? []).map((a) => ({ ...a, tests: [...(a.tests ?? [])] }));
  if (ids.length) {
    const last = added.at(-1);
    if (last && last.task === task) last.tests.push(...ids);
    else added.push({ task, tests: [...ids] });
  }
  return { ...baseline, added };
}

// ── 결과표 ────────────────────────────────────────────
function summarize({ result, baseline, problems, baseProblems = [], platform }) {
  const byId = new Map(result.tests.map((t) => [t.id, t]));
  const tally = (ids) => {
    const found = ids.map((id) => byId.get(id)).filter(Boolean);
    const count = (s) => found.filter((t) => t.status === s).length;
    return { listed: ids.length, missing: ids.length - found.length, pass: count("pass"), fail: count("fail"), skip: count("skip"), todo: count("todo") };
  };
  const frozen = tally(baseline.tests ?? []);
  const added = tally(addedIds(baseline));
  const todoNote = frozen.todo ? ` · 할 일 표시 ${frozen.todo}` : "";
  const line =
    `기준선 ${frozen.listed}개 ${frozen.missing ? `가운데 ${frozen.missing}개 없음` : "모두 있음"}` +
    ` · 통과 ${frozen.pass} · 실패 ${frozen.fail} · 건너뜀 ${frozen.skip}${todoNote} · 사유 없는 건너뜀 ${problems.noReason.length}`;

  const envIds = new Set(problems.envSkipped.map((e) => e.id));
  const groups = new Map();
  for (const t of result.tests) {
    if (t.status !== "skip") continue;
    const key = t.reason || "(사유 없음)";
    if (!groups.has(key)) groups.set(key, { reason: key, why: baseline.reasons?.[t.reason]?.why ?? "", ids: [], env: 0 });
    const g = groups.get(key);
    g.ids.push(t.id);
    if (envIds.has(t.id)) g.env += 1;
  }

  const both = (e) => `${e.id} (사유: ${e.reason})`;
  const issues = [
    ...problems.missing.map((id) => `없어짐: ${id}`),
    ...problems.failed.map((id) => `실패: ${id}`),
    ...problems.todo.map((id) => `'할 일(todo)' 표시: ${id}`),
    ...problems.noReason.map((id) => `사유 없이 건너뜀: ${id}`),
    ...problems.unknownReason.map((e) => `목록에 없는 사유로 건너뜀: ${both(e)}`),
    ...problems.wrongPlatform.map((e) => `이 운영체제(${platform})에 맞지 않는 사유로 건너뜀: ${both(e)}`),
    ...problems.newlySkipped.map((e) => `기준선에서는 돌던 시험이 건너뛰어짐: ${both(e)}`),
    ...problems.unexpectedRun.map((id) => `건너뛴다고 기록된 시험이 실제로는 돎: ${id}`),
    ...problems.unregistered.map((id) => `등록되지 않은 새 시험: ${id}`),
    ...problems.countMismatch,
    ...baseProblems,
  ];
  const hints = [];
  if (problems.unregistered.length) hints.push("새 시험을 등록하려면: node tools/check-tests.mjs --add <작업 이름>  (기준선 파일의 added에 덧붙입니다)");
  if (problems.unexpectedRun.length) hints.push("이제 도는 시험은 기준선 파일의 skips에서 빼 주세요 (기록이 사실과 같아야 합니다).");
  return { frozen, added, line, groups: [...groups.values()], issues, hints, total: result.counts };
}

const tallyText = (t) => `${t.listed - t.missing}개 · 통과 ${t.pass} · 실패 ${t.fail} · 건너뜀 ${t.skip}`;
const groupTitle = (g) => `${g.reason} — ${g.ids.length}개${g.env ? ` (그중 ${g.env}개는 이 환경이라서 건너뜀)` : ""}`;

// 터미널에 찍는 결과표
export function formatReport(view) {
  const s = summarize(view);
  const out = [];
  out.push(`━━ 시험 결과표 ━━ ${view.platform} · Node.js ${view.node}`);
  out.push(`${s.line}  (기준 지점 ${view.baseline.base})`);
  out.push(`그 뒤 더한 시험 ${tallyText(s.added)}${s.added.missing ? ` · 없어짐 ${s.added.missing}` : ""}`);
  out.push(`전체 ${s.total.tests}개 · 통과 ${s.total.pass} · 실패 ${s.total.fail} · 건너뜀 ${s.total.skip}${s.total.todo ? ` · 할 일 표시 ${s.total.todo}` : ""}`);
  out.push("");
  if (s.groups.length) {
    out.push(`건너뛴 시험 ${s.total.skip}개 (사유별)`);
    for (const g of s.groups) {
      out.push(`  ▸ ${groupTitle(g)}`);
      if (g.why) out.push(`    왜 괜찮은가: ${g.why}`);
      for (const id of g.ids) out.push(`      - ${id}`);
    }
  } else {
    out.push("건너뛴 시험 없음");
  }
  out.push("");
  for (const note of view.notes ?? []) out.push(`참고: ${note}`);
  if (s.issues.length) {
    out.push(`✖ 문제 ${s.issues.length}건`);
    for (const issue of s.issues) out.push(`  · ${issue}`);
    for (const hint of s.hints) out.push(`  → ${hint}`);
  } else {
    out.push("✔ 문제 없음");
  }
  return out.join("\n");
}

// 깃허브 작업 요약(마크다운)에 적는 결과표
export function formatMarkdown(view) {
  const s = summarize(view);
  const cell = (text) => String(text).replace(/\|/g, "\\|");
  const out = [];
  out.push(`### 시험 결과표 — ${view.platform} · Node.js ${view.node}`, "");
  out.push("| | 개수 | 통과 | 실패 | 건너뜀 |", "|---|---:|---:|---:|---:|");
  out.push(`| 전체 | ${s.total.tests} | ${s.total.pass} | ${s.total.fail} | ${s.total.skip} |`);
  out.push(`| 기준선 (${cell(view.baseline.base)}) | ${s.frozen.listed - s.frozen.missing} / ${s.frozen.listed} | ${s.frozen.pass} | ${s.frozen.fail} | ${s.frozen.skip} |`);
  out.push(`| 그 뒤 더한 시험 | ${s.added.listed - s.added.missing} / ${s.added.listed} | ${s.added.pass} | ${s.added.fail} | ${s.added.skip} |`, "");
  out.push(`**${s.line}**`, "");
  for (const note of view.notes ?? []) out.push(`참고: ${note}`, "");
  if (s.issues.length) {
    out.push(`**✖ 문제 ${s.issues.length}건**`, "");
    for (const issue of s.issues) out.push(`- ${issue}`);
    for (const hint of s.hints) out.push(`- → ${hint}`);
  } else {
    out.push("**✔ 문제 없음**");
  }
  out.push("");
  if (s.groups.length) {
    out.push(`<details><summary>건너뛴 시험 ${s.total.skip}개 (사유별)</summary>`, "");
    for (const g of s.groups) {
      out.push(`- **${groupTitle(g)}**${g.why ? ` — ${g.why}` : ""}`);
      for (const id of g.ids) out.push(`  - \`${id.replace(/`/g, "'")}\``);
    }
    out.push("", "</details>", "");
  }
  return out.join("\n");
}
