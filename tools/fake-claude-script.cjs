#!/usr/bin/env node
// 대본대로 답하는 가짜 Claude. 검토·중재 흐름을 Claude 사용량 없이, 매번 같은 결과로 시험할 때 쓴다.
//
// FAKE_SCRIPT : 대본 JSON 파일. { "owner": [단계...], "review": [...], "arbiter": [...], "verify": [...] }
//               단계 = { "text": "답변", "write": { "파일 이름": "내용" } }  (write는 작업 폴더에 파일을 쓴다)
//               역할마다 차례로 하나씩 꺼내 쓰고, 다 쓰면 마지막 단계를 되풀이한다.
// FAKE_STATE  : 몇 번째 차례인지와 호출 기록(calls.jsonl)을 남기는 폴더
//
// 역할은 봇이 넘긴 지시문의 첫머리로 알아낸다 (bot.js의 reviewPrompt, arbiterPrompt, verifyPrompt).
// 윈도우에서는 스크립트를 바로 실행할 수 없어서, 시험이 이것을 실행 파일(.exe)로 묶어 쓴다.
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const streamIn = args.includes("--input-format") && args[args.indexOf("--input-format") + 1] === "stream-json";

function roleOf(prompt) {
  const p = prompt.replace(/^\s*\[참고:[\s\S]*?\[참고 끝\]\s*/, "");
  if (p.startsWith("너는 코드 검토자(리뷰어)다")) return "review";
  if (p.startsWith("너는 중재자다. 네가 내린 FIX")) return "verify";
  if (p.startsWith("너는 중재자다.")) return "arbiter";
  return "owner";
}

function answer(prompt) {
  const role = roleOf(prompt);
  const stateDir = process.env.FAKE_STATE;
  const script = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, "utf8"));
  const countFile = path.join(stateDir, `count-${role}`);
  const n = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, "utf8")) : 0;
  fs.writeFileSync(countFile, String(n + 1));
  const steps = script[role] || [{ text: "(대본 없음)" }];
  const step = steps[Math.min(n, steps.length - 1)];
  for (const [name, content] of Object.entries(step.write || {})) {
    fs.writeFileSync(path.resolve(process.cwd(), name), content);
  }
  const at = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  fs.appendFileSync(
    path.join(stateDir, "calls.jsonl"),
    JSON.stringify({ role, n, tools: at("--tools"), allowed: at("--allowedTools"), denied: at("--disallowedTools"), mode: at("--permission-mode") }) + "\n",
  );
  const result = { type: "result", subtype: "success", is_error: false, result: step.text, session_id: "fake-session", num_turns: 1, usage: {} };
  process.stdout.write(JSON.stringify(result) + "\n");
  process.exit(0);
}

// stream-json 입력이면 첫 줄(사용자 메시지)만 읽고 바로 답한다. 봇은 결과가 나올 때까지 표준 입력을 열어 둔다.
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  if (!streamIn) return;
  const nl = buf.indexOf("\n");
  if (nl < 0) return;
  let text = buf.slice(0, nl);
  try {
    const ev = JSON.parse(text);
    const c = ev.message?.content;
    text = typeof c === "string" ? c : (c || []).map((b) => b.text || "").join("");
  } catch {}
  answer(text);
});
process.stdin.on("end", () => answer(buf));
