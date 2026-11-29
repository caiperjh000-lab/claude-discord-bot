// 임시 진단: 윈도우에서 git이 '빈 설정'을 가리키는 어떤 값을 받아들이는지
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "wc-"));
const ws = path.join(root, "ws"); fs.mkdirSync(ws);
spawnSync("git", ["-C", ws, "init", "-q"]);
const empty = path.join(root, "empty.cfg"); fs.writeFileSync(empty, "");
const emptyDir = path.join(root, "nohooks"); fs.mkdirSync(emptyDir);
console.log("os.devNull =", JSON.stringify(os.devNull), "git:", spawnSync("git", ["--version"], { encoding: "utf8" }).stdout.trim());
for (const dn of [os.devNull, "NUL", "nul", "/dev/null", empty]) {
  for (const hooks of [dn, emptyDir]) {
    const r = spawnSync("git", ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${hooks}`, "-c", "core.pager=cat", "-C", ws, "status", "--porcelain"],
      { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: dn, GIT_CONFIG_SYSTEM: dn, GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", GIT_EXTERNAL_DIFF: "" } });
    console.log(JSON.stringify({ config: dn === empty ? "(빈 파일)" : dn, hooks: hooks === emptyDir ? "(빈 폴더)" : hooks === empty ? "(빈 파일)" : hooks, code: r.status, err: (r.stderr || "").trim().slice(0, 160) }));
  }
}
// GIT_EXTERNAL_DIFF="" 가 문제인지
for (const ext of ["", undefined]) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: "1" }; if (ext !== undefined) env.GIT_EXTERNAL_DIFF = ext;
  const r = spawnSync("git", ["-C", ws, "status", "--porcelain"], { encoding: "utf8", env });
  console.log(JSON.stringify({ GIT_EXTERNAL_DIFF: ext === undefined ? "(없음)" : ext, code: r.status, err: (r.stderr || "").trim().slice(0, 160) }));
}
// .cmd / .ps1 / .exe 로 된 프로그램을 node가 바로 실행할 수 있는지
const cmd = path.join(root, "fake.cmd"); fs.writeFileSync(cmd, "@echo off\r\necho hi-from-cmd\r\n");
for (const [label, file, opts] of [["cmd 직접", cmd, {}], ["cmd shell", cmd, { shell: true }]]) {
  await new Promise((res) => { try { const c = spawn(file, [], opts); let o = ""; c.stdout.on("data", (d) => (o += d)); c.on("error", (e) => { console.log(label, "error", e.code); res(); }); c.on("close", (code) => { console.log(label, code, o.trim()); res(); }); } catch (e) { console.log(label, "throw", e.code); res(); } });
}
