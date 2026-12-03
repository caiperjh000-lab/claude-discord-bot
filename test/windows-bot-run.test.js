// 윈도우 봇 관리 도구(manage.bat → scripts/windows-bot.ps1)로 가짜 봇을 실제로 켜고 끈다. 윈도우에서만 돈다.
// 폴더 이름에 공백·한글·대괄호를 넣어 그런 경로에서도 되는지 함께 본다.
// 자동 시작(작업 스케줄러) 등록은 PC 설정을 바꾸므로 여기서 하지 않는다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const repo = path.resolve(import.meta.dirname, "..");
const skip = process.platform === "win32" ? false : "윈도우에서만";
const tmp = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-manage-")));

function makeBotDir(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules", "discord.js"), { recursive: true });
  for (const f of ["manage.bat", "scripts/windows-bot.ps1", "scripts/run-logged.cjs"]) fs.copyFileSync(path.join(repo, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, ".env"), "DISCORD_BOT_TOKEN=test\n");
  // 접속한 척 로그를 남기는 가짜 봇. 진짜 봇처럼 자기 번호를 bot.pid에 적는다.
  fs.writeFileSync(
    path.join(dir, "bot.js"),
    [
      'const fs = require("fs");',
      'const path = require("path");',
      'fs.writeFileSync(path.join(__dirname, "bot.pid"), String(process.pid));',
      'fs.writeFileSync(path.join(__dirname, "started.json"), JSON.stringify({ pid: process.pid, cwd: process.cwd() }));',
      'console.log("로그인: 시험봇#0000");',
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );
  return dir;
}

/** manage.bat을 더블클릭했을 때와 같은 길로 부른다 (cmd → chcp 65001 → PowerShell). */
function manage(dir, action) {
  const r = spawnSync("cmd.exe", ["/d", "/s", "/c", `""${path.join(dir, "manage.bat")}" ${action}"`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsVerbatimArguments: true,
    windowsHide: true,
    timeout: 120_000,
  });
  return `${r.stdout}${r.stderr}`;
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidOf = (out) => Number(out.match(/봇: 켜져 있음 \(PID (\d+)/)?.[1]);
async function gone(pid, ms = 5000) {
  for (const until = Date.now() + ms; Date.now() < until && alive(pid); ) await new Promise((ok) => setTimeout(ok, 50));
  return !alive(pid);
}

test("켜기 → 상태 → 끄기 (창 없이 뒤에서 돌고, 두 개가 켜지지 않는다)", { skip, timeout: 300_000 }, async () => {
  const dir = makeBotDir("봇 [1] 폴더");
  let out = manage(dir, "status");
  assert.match(out, /봇: 꺼져 있음/, out);
  assert.doesNotMatch(out, /자동 시작: 등록됨/, "다른 폴더의 봇이 등록한 자동 시작을 내 것으로 치지 않음");

  out = manage(dir, "start");
  assert.match(out, /봇을 켰습니다\. 창 없이 돌고 있습니다\./, out);
  assert.match(out, /로그인: 시험봇#0000/, "켠 뒤 로그를 보여줌");
  const pid = pidOf(manage(dir, "status"));
  assert.ok(pid > 0 && alive(pid));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "started.json"), "utf8")).pid, pid);

  out = manage(dir, "start");
  assert.match(out, /봇이 이미 켜져 있습니다\./);
  assert.equal(manage(dir, "status").match(/봇: 켜져 있음/g).length, 1);

  out = manage(dir, "stop");
  assert.match(out, /봇을 껐습니다\./, out);
  assert.ok(await gone(pid));
  assert.match(manage(dir, "stop"), /봇이 꺼져 있습니다\./);
});

test("봇 폴더에서 node bot.js로 켠 봇은 찾고, 이름만 같은 다른 폴더의 bot.js는 건드리지 않는다", { skip, timeout: 300_000 }, async () => {
  const dir = makeBotDir("봇 [2] 폴더");
  const other = makeBotDir("다른 프로그램");
  const mine = spawn(process.execPath, ["bot.js"], { cwd: dir, stdio: "ignore", windowsHide: true });
  const theirs = spawn(process.execPath, ["bot.js"], { cwd: other, stdio: "ignore", windowsHide: true });
  try {
    for (let i = 0; i < 100 && !(fs.existsSync(path.join(dir, "started.json")) && fs.existsSync(path.join(other, "started.json"))); i++) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const out = manage(dir, "status");
    assert.equal(pidOf(out), mine.pid, out);
    assert.equal(out.match(/봇: 켜져 있음/g).length, 1, "다른 폴더의 bot.js는 이 봇으로 치지 않음");
    assert.match(manage(dir, "stop"), /봇을 껐습니다\./);
    assert.ok(await gone(mine.pid));
    assert.ok(alive(theirs.pid), "이름만 같은 다른 프로그램은 끄지 않음");
  } finally {
    for (const c of [mine, theirs]) {
      try {
        c.kill();
      } catch {}
    }
  }
});

test("링크(정션)로 연 폴더에서 켜도 그 봇을 찾고, 하나 더 켜지 않는다", { skip, timeout: 300_000 }, async () => {
  // 봇 폴더를 다른 드라이브에 두고 링크로 쓰는 경우. 예전에는 관리 도구가 자기가 켠 봇을 알아보지 못해서
  // "켜기"를 누를 때마다 봇이 하나씩 더 켜졌다 (같은 답이 여러 번 올라옴).
  const real = makeBotDir("진짜 폴더");
  const link = path.join(tmp, "링크 폴더");
  fs.symlinkSync(real, link, "junction");
  let pid = 0;
  try {
    let out = manage(link, "start");
    assert.match(out, /봇을 켰습니다\. 창 없이 돌고 있습니다\./, out);
    out = manage(link, "status");
    pid = pidOf(out);
    assert.ok(pid > 0 && alive(pid), out);
    assert.equal(JSON.parse(fs.readFileSync(path.join(real, "started.json"), "utf8")).pid, pid);

    assert.match(manage(link, "start"), /봇이 이미 켜져 있습니다\./, "한 번 더 켜도 새로 켜지 않음");
    assert.equal(manage(link, "status").match(/봇: 켜져 있음/g).length, 1);

    assert.match(manage(link, "stop"), /봇을 껐습니다\./);
    assert.ok(await gone(pid));
    assert.match(manage(link, "status"), /봇: 꺼져 있음/);
  } finally {
    // 시험이 중간에 실패해도 켜 둔 가짜 봇이 남지 않게 한다 (관리 도구가 못 찾은 경우까지 생각해 기록 파일의 번호도 본다)
    let started = 0;
    try {
      started = JSON.parse(fs.readFileSync(path.join(real, "started.json"), "utf8")).pid;
    } catch {}
    for (const p of [pid, started]) {
      if (!p || !alive(p)) continue;
      try {
        process.kill(p);
      } catch {}
    }
  }
});

test("준비가 안 됐으면 켜지 않고 무엇을 해야 하는지 알려준다", { skip, timeout: 120_000 }, () => {
  const dir = makeBotDir("봇 [3] 폴더");
  fs.rmSync(path.join(dir, ".env"));
  assert.match(manage(dir, "start"), /\.env가 없습니다.*npm run setup/);
});

test.after(async () => {
  if (!tmp) return;
  // 시험이 중간에 실패해서 가짜 봇이 켜진 채 남았으면 끈다 (남아 있으면 폴더도 지워지지 않는다)
  for (const name of fs.readdirSync(tmp)) {
    try {
      const { pid } = JSON.parse(fs.readFileSync(path.join(tmp, name, "started.json"), "utf8"));
      if (alive(pid)) {
        process.kill(pid);
        await gone(pid);
      }
    } catch {}
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
