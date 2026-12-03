// 리눅스·macOS 봇 관리 스크립트(manage.sh, scripts/linux-bot.sh).
// 글자로 확인할 수 있는 것은 어디서나 확인하고, 실제로 켜고 끄는 것은 리눅스·macOS에서 가짜 봇으로 확인한다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";

const repo = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const sh = read("scripts/linux-bot.sh");
const launcher = read("manage.sh");
const code = sh.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

test("셸 스크립트는 LF 줄바꿈이고, 윈도우에서 받아도 그대로 유지된다", () => {
  for (const [name, text, first] of [["scripts/linux-bot.sh", sh, "#!/usr/bin/env bash"], ["manage.sh", launcher, "#!/bin/sh"]]) {
    assert.equal(text.includes("\r"), false, `${name}: CRLF가 섞이면 리눅스에서 실행되지 않음`);
    assert.equal(text.split("\n")[0], first, name);
  }
  assert.match(read(".gitattributes"), /^\*\.sh text eol=lf\r?$/m);
  assert.match(launcher, /exec bash "[^\n]*\/scripts\/linux-bot\.sh" "\$@"/, "실행 권한이 없어도 돌도록 bash로 부름");
});

const inGit = (() => {
  try {
    return execFileSync("git", ["ls-files", "manage.sh"], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "manage.sh";
  } catch {
    return false;
  }
})();
test("깃에 실행 권한이 켜진 채로 올라가 있다 (./manage.sh로 바로 실행)", { skip: inGit ? false : "깃 저장소가 아님" }, () => {
  const out = execFileSync("git", ["ls-files", "-s", "manage.sh", "scripts/linux-bot.sh"], { cwd: repo, encoding: "utf8" });
  const modes = out.trim().split("\n").map((l) => l.split(" ")[0]);
  assert.deepEqual(modes, ["100755", "100755"], out);
});

test("관리자 권한을 쓰지 않고, 받아 온 글을 실행하지 않고, .env 내용을 읽지 않는다", () => {
  assert.doesNotMatch(code, /(^|[;&|(]\s*)sudo\s/m, "sudo를 실행하지 않음 (안내 글에만 나옴)");
  assert.doesNotMatch(code, /\b(curl|wget|eval)\b/);
  for (const line of code.split("\n").filter((l) => /systemctl/.test(l))) {
    assert.match(line, /systemctl --user|command -v systemctl/, `사용자 서비스만 다룸: ${line.trim()}`);
  }
  assert.doesNotMatch(code, /\b(cat|source|grep|sed|awk|head|tail)\b[^\n]*\.env\b/, ".env는 있는지만 확인");
});

test("자동 시작: 내 터미널의 PATH를 적어 두고, 오류로 끝나면 다시 켜고, 이미 켜져 있으면 하나 더 켜지 않는다", () => {
  assert.match(sh, /^Environment=\$\(unit_quote "PATH=\$path_now"\)$/m, "자동 시작은 PATH가 짧아 claude와 nvm의 node를 못 찾는다");
  assert.match(sh, /^Restart=on-failure$/m);
  assert.match(sh, /^WantedBy=default\.target$/m);
  assert.match(sh, /run_bot\(\) \{\n  if is_running; then return 0; fi/, "이미 켜져 있으면 하나 더 켜지 않음");
  assert.match(sh, /kill -TERM "\$pid"/, "끌 때는 먼저 정상 종료를 부탁 (봇이 하던 Claude 작업을 멈춤)");
  assert.match(sh, /exec "\$NODE" "\$BOT_JS" >>"\$OUT_LOG" 2>>"\$ERR_LOG"/, "뒤에서 돌 때 로그를 남김");
});

// ── 실제로 켜고 끄기 (리눅스·macOS) ───────────────────
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" }).status === 0;
const canRun = process.platform !== "win32" && has("bash") && has("pgrep");
const skipRun = canRun ? false : "리눅스·macOS에서만 (bash와 pgrep 필요)";

const tmp = canRun ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-manage-"))) : "";
const env = { ...process.env, NO_COLOR: "1", XDG_CONFIG_HOME: path.join(tmp, "config") };

/** 가짜 봇이 든 봇 폴더를 만든다. 폴더 이름에 공백과 한글을 넣어 그런 경로에서도 되는지 함께 본다. */
function makeBotDir(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules", "discord.js"), { recursive: true });
  for (const f of ["manage.sh", "version.js", "scripts/linux-bot.sh"]) fs.copyFileSync(path.join(repo, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, ".env"), "DISCORD_BOT_TOKEN=test\n");
  // 접속한 척 로그를 남기고, 끄라는 신호를 받으면 표시를 남기고 끝나는 가짜 봇
  fs.writeFileSync(
    path.join(dir, "bot.js"),
    [
      'const fs = require("fs");',
      'const path = require("path");',
      'fs.writeFileSync(path.join(__dirname, "started.json"), JSON.stringify({ pid: process.pid, cwd: process.cwd(), path: process.env.PATH }));',
      'console.log("로그인: 시험봇#0000");',
      'console.error("[권장] 시험용 경고");',
      'process.on("SIGTERM", () => { fs.writeFileSync(path.join(__dirname, "stopped.txt"), "SIGTERM"); process.exit(0); });',
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );
  return dir;
}
const manage = (dir, args = [], opts = {}) => {
  const r = spawnSync("bash", [path.join(dir, "manage.sh"), ...args], { encoding: "utf8", env, timeout: 90_000, ...opts });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidOf = (out) => Number(out.match(/봇: 켜져 있음 \(PID (\d+)/)?.[1]);
/** 프로세스가 완전히 사라질 때까지 잠깐 기다린다 (끝난 직후에는 흔적이 잠시 남는다). */
async function gone(pid, ms = 5000) {
  for (const until = Date.now() + ms; Date.now() < until && alive(pid); ) await new Promise((ok) => setTimeout(ok, 50));
  return !alive(pid);
}

test("켜기 → 상태 → 끄기: 터미널과 떨어져 뒤에서 돌고, 끌 때는 정상 종료를 부탁한다", { skip: skipRun }, async () => {
  const dir = makeBotDir("봇 폴더 a");
  let r = manage(dir, ["status"]);
  assert.match(r.out, /봇: 꺼져 있음/);
  assert.match(r.out, /자동 시작: 등록 안 됨/);

  r = manage(dir, ["start"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /봇을 켰습니다\. 터미널을 닫아도 계속 돕니다\./);
  assert.match(r.out, /로그인: 시험봇#0000/, "켠 뒤 로그를 보여줌");
  assert.match(r.out, /\[권장\] 시험용 경고/, "오류 로그도 보여줌");

  r = manage(dir, ["status"]);
  const pid = pidOf(r.out);
  assert.ok(pid > 0 && alive(pid), r.out);
  const started = JSON.parse(fs.readFileSync(path.join(dir, "started.json"), "utf8"));
  assert.equal(started.pid, pid);
  assert.equal(started.cwd, dir, "봇 폴더에서 켬");

  r = manage(dir, ["start"]);
  assert.match(r.out, /봇이 이미 켜져 있습니다\./);
  assert.equal(manage(dir, ["status"]).out.match(/봇: 켜져 있음/g).length, 1, "두 개가 켜지지 않음");
  r = manage(dir, ["foreground"]);
  assert.equal(r.status, 1);
  assert.match(r.out, /여기서는 켜지 않습니다/);

  r = manage(dir, ["stop"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /봇을 껐습니다\./);
  assert.ok(await gone(pid));
  assert.equal(fs.readFileSync(path.join(dir, "stopped.txt"), "utf8"), "SIGTERM", "강제로 끄지 않고 정상 종료를 부탁함");
  assert.match(manage(dir, ["stop"]).out, /봇이 꺼져 있습니다\./);

  // 다시 켜면 앞의 로그는 .prev.log로 옮긴다
  r = manage(dir, ["restart"]);
  assert.equal(r.status, 0, r.out);
  assert.ok(fs.existsSync(path.join(dir, "logs", "bot.prev.log")));
  assert.equal(manage(dir, ["stop"]).status, 0);
});

test("봇 폴더에서 npm start(node bot.js)로 켠 봇도 찾아서 끈다. 다른 폴더의 봇은 건드리지 않는다", { skip: skipRun }, async () => {
  const dir = makeBotDir("봇 폴더 b");
  const other = makeBotDir("봇 폴더 c");
  const mine = spawn(process.execPath, ["bot.js"], { cwd: dir, stdio: "ignore", detached: true });
  const theirs = spawn(process.execPath, ["bot.js"], { cwd: other, stdio: "ignore", detached: true });
  try {
    for (let i = 0; i < 50 && !(fs.existsSync(path.join(dir, "started.json")) && fs.existsSync(path.join(other, "started.json"))); i++) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.equal(pidOf(manage(dir, ["status"]).out), mine.pid);
    assert.match(manage(dir, ["start"]).out, /봇이 이미 켜져 있습니다\./, "두 개를 켜지 않음");
    const exited = new Promise((ok) => mine.once("exit", (exitCode) => ok(exitCode)));
    assert.match(manage(dir, ["stop"]).out, /봇을 껐습니다\./);
    assert.equal(await exited, 0, "정상 종료");
    assert.equal(pidOf(manage(other, ["status"]).out), theirs.pid, "다른 폴더의 봇은 그대로");
  } finally {
    for (const c of [mine, theirs]) {
      try {
        c.kill("SIGKILL");
      } catch {}
    }
  }
});

test("준비가 안 됐으면 켜지 않고 무엇을 해야 하는지 알려준다", { skip: skipRun }, () => {
  const dir = makeBotDir("봇 폴더 d");
  fs.rmSync(path.join(dir, "node_modules"), { recursive: true });
  let r = manage(dir, ["start"]);
  assert.equal(r.status, 1);
  assert.match(r.out, /패키지가 설치돼 있지 않습니다.*npm install/);
  fs.rmSync(path.join(dir, ".env"));
  r = manage(dir, ["start"]);
  assert.equal(r.status, 1);
  assert.match(r.out, /\.env가 없습니다.*npm run setup/);
  r = manage(dir, ["nonsense"]);
  assert.equal(r.status, 2);
  assert.match(r.out, /쓰는 법/);
});

test("메뉴: 번호로 고르고, 입력이 끝나면 나간다 (무한 반복하지 않음)", { skip: skipRun }, () => {
  const dir = makeBotDir("봇 폴더 e");
  let r = manage(dir, [], { input: " 4 \n9\n0\n" });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.match(/==== Claude 디스코드 봇 관리 ====/g).length, 3);
  assert.match(r.out, /── bot\.log \(마지막 30줄\) ──\n\(아직 없음\)/);
  assert.match(r.out, /0~7 중에서 골라 주세요\./);
  r = manage(dir, [], { input: "" });
  assert.equal(r.status, 0);
  assert.equal(r.out.match(/==== Claude 디스코드 봇 관리 ====/g).length, 1);
});

// systemd 자동 시작은 실제 사용자 서비스 폴더에 등록해야 확인할 수 있다.
// 내 컴퓨터의 등록을 건드리지 않도록, 확인용 서버(CI)에서 아직 등록이 없을 때만 돌린다.
const realUnit = path.join(os.homedir(), ".config", "systemd", "user", "claude-discord-bot.service");
const canSystemd =
  canRun && process.platform === "linux" && process.env.CI && !fs.existsSync(realUnit) && spawnSync("systemctl", ["--user", "show-environment"], { stdio: "ignore" }).status === 0;
test("자동 시작 등록 → systemd가 봇을 켬 → 끄기 → 등록 해제", { skip: canSystemd ? false : "확인용 서버(CI)의 리눅스에서, systemd 사용자 서비스를 쓸 수 있을 때만" }, async () => {
  const dir = makeBotDir("봇 폴더 s");
  const realEnv = { ...process.env, NO_COLOR: "1" };
  delete realEnv.XDG_CONFIG_HOME;
  const run = (...args) => manage(dir, args, { env: realEnv });
  const sc = (...args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });
  try {
    let r = run("install");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /자동 시작을 등록했습니다\./);
    assert.match(r.out, /봇을 켰습니다\./);
    const unit = fs.readFileSync(realUnit, "utf8");
    assert.ok(unit.includes(`# 봇 폴더: ${dir}\n`), unit);
    assert.ok(unit.includes(`ExecStart=/usr/bin/env bash "${dir}/scripts/linux-bot.sh" run\n`), unit);
    assert.equal(sc("is-enabled", "claude-discord-bot.service").stdout.trim(), "enabled");
    assert.equal(sc("is-active", "claude-discord-bot.service").stdout.trim(), "active");

    r = run("status");
    assert.match(r.out, /자동 시작: 등록됨/);
    const pid = pidOf(r.out);
    assert.ok(pid > 0 && alive(pid), r.out);
    assert.equal(Number(sc("show", "-p", "MainPID", "--value", "claude-discord-bot.service").stdout.trim()), pid, "systemd가 켠 프로세스가 곧 봇 (신호가 바로 전달됨)");
    const started = JSON.parse(fs.readFileSync(path.join(dir, "started.json"), "utf8"));
    assert.ok(started.path.split(":").includes(path.dirname(process.execPath)), `자동 시작에서도 node를 찾음: ${started.path}`);
    assert.equal(started.cwd, dir);

    r = run("stop");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /봇을 껐습니다\./);
    assert.ok(await gone(pid));
    assert.equal(fs.readFileSync(path.join(dir, "stopped.txt"), "utf8"), "SIGTERM");
    assert.notEqual(sc("is-active", "claude-discord-bot.service").stdout.trim(), "active");

    r = run("start");
    assert.equal(r.status, 0, r.out);
    assert.equal(sc("is-active", "claude-discord-bot.service").stdout.trim(), "active", "등록돼 있으면 systemd로 켬");

    r = run("uninstall");
    assert.match(r.out, /자동 시작 등록을 지웠습니다\./);
    assert.equal(fs.existsSync(realUnit), false);
    assert.match(run("status").out, /봇: 꺼져 있음[^]*자동 시작: 등록 안 됨/);
  } finally {
    sc("stop", "claude-discord-bot.service");
    sc("disable", "claude-discord-bot.service");
    fs.rmSync(realUnit, { force: true });
    sc("daemon-reload");
  }
});

test.after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});
