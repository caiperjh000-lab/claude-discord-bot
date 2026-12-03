// 리눅스·macOS 봇 관리 스크립트(manage.sh, scripts/linux-bot.sh)와 설치 스크립트(install.sh, scripts/linux-setup.sh).
// 글자로 확인할 수 있는 것은 어디서나 확인하고, 실제로 켜고 끄고 설치하는 것은 리눅스·macOS에서 가짜 봇으로 확인한다.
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
const helper = read("scripts/linux-setup.sh");
const installer = read("install.sh");
const codeOf = (text) => text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
const code = codeOf(sh);

test("셸 스크립트는 LF 줄바꿈이고, 윈도우에서 받아도 그대로 유지된다", () => {
  for (const [name, text, first] of [
    ["scripts/linux-bot.sh", sh, "#!/usr/bin/env bash"],
    ["scripts/linux-setup.sh", helper, "#!/usr/bin/env bash"],
    ["install.sh", installer, "#!/usr/bin/env bash"],
    ["manage.sh", launcher, "#!/bin/sh"],
  ]) {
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
  const files = ["install.sh", "manage.sh", "scripts/linux-bot.sh", "scripts/linux-setup.sh"];
  const out = execFileSync("git", ["ls-files", "-s", ...files], { cwd: repo, encoding: "utf8" });
  const modes = Object.fromEntries(out.trim().split("\n").map((l) => [l.split("\t")[1], l.split(" ")[0]]));
  assert.deepEqual(modes, Object.fromEntries(files.map((f) => [f, "100755"])), out);
});

test("관리자 권한을 쓰지 않고, 받아 온 글을 실행하지 않고, .env 내용을 읽지 않는다", () => {
  assert.doesNotMatch(code, /(^|[;&|(]\s*)sudo\s/m, "sudo를 실행하지 않음 (안내 글에만 나옴)");
  assert.doesNotMatch(code, /\b(curl|wget|eval)\b/);
  for (const line of code.split("\n").filter((l) => /systemctl/.test(l))) {
    assert.match(line, /systemctl --user|command -v systemctl/, `사용자 서비스만 다룸: ${line.trim()}`);
  }
  assert.doesNotMatch(code, /\b(cat|source|grep|sed|awk|head|tail)\b[^\n]*\.env\b/, ".env는 있는지만 확인");
});

test("설치 스크립트: 정해진 곳에서만 받고, 받기 전에 묻고, 관리자 권한은 꼭 필요한 배포판 패키지(git, Node.js가 쓰는 라이브러리)를 설치할 때만 쓴다", () => {
  const helperCode = codeOf(helper);
  const installCode = codeOf(installer);
  // 받아 오는 주소는 이 목록에 있는 것뿐이다 (안내 글에 나오는 주소 포함)
  const allowed = [
    "https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.sh",
    "https://github.com/caiperjh000-lab/claude-discord-bot.git",
    "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh",
    "https://github.com/nvm-sh/nvm",
    "https://claude.ai/install.sh",
    "https://nodejs.org",
    "https://nodejs.org/ko/download",
    "https://code.claude.com/docs/ko/setup",
  ];
  for (const [name, text] of [["scripts/linux-setup.sh", helper], ["install.sh", installer], ["scripts/linux-bot.sh", sh]]) {
    for (const url of text.match(/https?:\/\/[^\s"'`)}]+/g) || []) assert.ok(allowed.includes(url), `${name}: 목록에 없는 주소 ${url}`);
  }
  assert.match(helper, /^NVM_VERSION="v\d+\.\d+\.\d+"/m, "nvm은 정해 둔 버전을 받는다 (그때그때 바뀌는 최신 버전이 아님)");
  // 받아서 실행하는 곳은 둘뿐이고, 둘 다 바로 앞에서 물어본다 (INSTALL_ONE_LINER는 화면에 보여주는 글이다)
  const piped = helperCode.split("\n").filter((l) => /\|\s*bash\b/.test(l) && !l.startsWith("INSTALL_ONE_LINER=")).map((l) => l.trim());
  assert.deepEqual(piped, ['download "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" | bash', "download https://claude.ai/install.sh | bash"]);
  assert.match(helper, /confirm 'nvm으로 Node\.js\(LTS 버전\)를 설치할까요\?' Y; then[^]*?\n  need_downloader \|\| return 1\n[^]*?nvm-sh\/nvm\/\$NVM_VERSION\/install\.sh" \| bash/);
  assert.match(helper, /confirm 'Claude Code를 설치할까요\?' Y; then[^]*?\n    need_downloader \|\| return 1\n    download https:\/\/claude\.ai\/install\.sh \| bash/);
  assert.doesNotMatch(installCode, /\|\s*(bash|sh)\b/, "install.sh는 받아 온 글을 실행하지 않고, git으로 받은 저장소의 도우미를 실행한다");
  assert.doesNotMatch(helperCode, /\beval\b/);
  assert.doesNotMatch(installCode, /\beval\b/);

  // sudo를 실행하는 곳은 파일마다 한 곳뿐이고, 실행할 명령을 보여주고 물어본 뒤에 쓴다 (그 밖에는 안내 글에만 나옴)
  const sudoLines = (text) => text.split("\n").filter((l) => /(^|[;&|(]\s*|then\s+)sudo\s/.test(l)).map((l) => l.trim());
  const runAsAdmin = 'if [ -n "$sudo" ]; then sudo sh -c "$cmd"; else sh -c "$cmd"; fi';
  assert.deepEqual(sudoLines(installCode), [runAsAdmin], "install.sh: sudo는 git 설치 한 곳에서만");
  assert.match(installer, /say "다음 명령으로 설치합니다: {2}\$\{sudo\}sh -c '\$cmd'"\n[^]*?if ! confirm 'git을 설치할까요\?'; then[^]*?\n    fi\n    if \[ -n "\$sudo" \]; then sudo sh -c "\$cmd"/, "git도 명령을 보여주고 물어본 뒤에 설치");
  assert.deepEqual(sudoLines(helperCode), [runAsAdmin], "설치 도우미: sudo는 Node.js가 쓰는 라이브러리 설치 한 곳에서만");
  assert.match(
    helper,
    /say " {2}다음 명령으로 설치합니다: {2}\$\{sudo\}sh -c '\$cmd'"\n[^]*?if ! confirm '빠진 라이브러리를 설치할까요\?' Y; then[^]*?\n {2}fi\n {2}if \[ -n "\$sudo" \]; then sudo sh -c "\$cmd"/,
    "라이브러리도 명령을 보여주고 물어본 뒤에 설치",
  );
  // 관리자 권한으로 실행하는 명령은 정해 둔 것뿐이다 (받아 온 글이나 변수로 만든 명령이 아님)
  const adminCmds = (text) => [...text.matchAll(/^\s*cmd='([^'\n]*)'$/gm)].map((m) => m[1]);
  assert.deepEqual(adminCmds(helper), ["apt-get update && apt-get install -y libatomic1", "dnf install -y libatomic", "yum install -y libatomic"]);
  assert.deepEqual(adminCmds(installer), [
    "apt-get update && apt-get install -y git",
    "dnf install -y git",
    "yum install -y git",
    "pacman -Sy --noconfirm git",
    "zypper --non-interactive install git",
    "apk add git",
  ]);
  // 켜지지 않는 Node.js는 까닭을 보여준다: 빠진 라이브러리 이름을 알려주고, 모르는 오류는 그대로 보여준다
  assert.match(helper, /lib=\$\(printf '%s\\n' "\$out" \| sed -n 's\/\.\*error while loading shared libraries: \\\(\[\^:\]\*\\\):\.\*\/\\1\/p' \| head -n 1\)/);
  assert.match(helper, /err "Node\.js를 켜는 데 필요한 라이브러리\(\$lib\)가 이 컴퓨터에 없습니다\."/);
  assert.match(helper, /err "Node\.js가 켜지지 않습니다: \$node"\n\s+printf '%s\\n' "\$out" \| head -n 5/);

  // 물어볼 수 없으면 아무것도 받지 않는다: 답을 못 받으면 "아니오"
  assert.match(helper, /none\)\n\s+# 물어볼 수 없으면 아무것도 받거나 바꾸지 않는다[^]*?return 1\n\s+;;/);
  assert.match(installer, /if \[ "\$tty" != 1 \]; then\n\s+# 물어볼 수 없으면 아무것도 받거나 바꾸지 않는다[^]*?return 1\n\s+fi/);

  // 받는 도중에 끊기거나 업데이트로 파일이 바뀌어도 반쯤 읽은 내용이 실행되지 않게, 맨 끝 한 줄에서 부른다
  assert.equal(installer.trimEnd().split("\n").at(-1), 'main "$@"');
  assert.equal(helper.trimEnd().split("\n").at(-1), 'main "$@"; exit $?');
  assert.match(sh, /^setup \| update\)\n  helper "\$1"\n  exit \$\?\n  ;;$/m, "관리 도구는 도우미가 끝나면 바로 끝난다 (업데이트로 바뀐 자기 파일을 이어 읽지 않음)");

  // 켜기 전에 점검한다: 토큰이 틀렸거나 로그인이 안 된 채로 켜지 않는다
  assert.match(helper, /if ! \(cd "\$BOT_DIR" && "\$NODE" tools\/selftest\.mjs check\); then[^]*?return 1\n  fi\n  say ''\n  turn_on/);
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
  let r = manage(dir, [], { input: " 4 \nx\n0\n" });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.match(/==== Claude 디스코드 봇 관리 ====/g).length, 3);
  assert.match(r.out, /── bot\.log \(마지막 30줄\) ──\n\(아직 없음\)/);
  assert.match(r.out, /0~9 중에서 골라 주세요\./);
  assert.match(r.out, /8\. 설치·설정 도우미 \(처음 설치, 설정 바꾸기\)\n\s+9\. 업데이트 \(새 버전 받기\)/);
  assert.doesNotMatch(r.out, /아직 설치가 끝나지 않았습니다/, "설치가 끝난 폴더에서는 안내를 띄우지 않음");
  r = manage(dir, [], { input: "" });
  assert.equal(r.status, 0);
  assert.equal(r.out.match(/==== Claude 디스코드 봇 관리 ====/g).length, 1);

  // 설정(.env)이 아직 없으면 무엇부터 해야 하는지 메뉴에서 알려준다
  fs.rmSync(path.join(dir, ".env"));
  r = manage(dir, [], { input: "0\n" });
  assert.match(r.out, /아직 설치가 끝나지 않았습니다\. 8번\(설치·설정 도우미\)부터 하세요\./);
});

// ── 설치·설정 도우미와 업데이트 (리눅스·macOS) ─────────
// 진짜 프로그램을 받아 설치하지 않도록, Claude Code 자리에 가짜를 두고 봇 폴더에는 가짜 점검 도구를 둔다.
// 봇을 켜거나 자동 시작을 등록하는 일은 하지 않는다 (CLAUDE_BOT_NO_START=1).
const fakeBin = canRun ? path.join(tmp, "fake-bin") : "";
if (canRun) {
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.writeFileSync(path.join(fakeBin, "claude"), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.300 (Claude Code)"; exit 0; fi\necho "가짜 claude: $*" >&2\nexit 1\n', { mode: 0o755 });
}
/** 가짜 점검 도구: 로그인 여부와 점검 결과를 환경변수로 정한다 (FAKE_LOGIN, FAKE_CHECK = 끝나는 값). */
function addHelper(dir) {
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  fs.copyFileSync(path.join(repo, "scripts/linux-setup.sh"), path.join(dir, "scripts/linux-setup.sh"));
  fs.writeFileSync(
    path.join(dir, "tools", "selftest.mjs"),
    'const mode = process.argv[2];\nif (mode === "check") console.log("가짜 점검을 했습니다");\nprocess.exit(Number(process.env[mode === "login" ? "FAKE_LOGIN" : "FAKE_CHECK"] ?? 0));\n',
  );
  return dir;
}
const helperEnv = (more = {}) => ({ ...env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, CLAUDE_BOT_YES: "1", CLAUDE_BOT_NO_START: "1", ...more });
// detached: 터미널과 떨어뜨려서 돌린다 (터미널에서 npm test를 해도 물음이 내 키보드를 기다리지 않게)
const helperRun = (dir, args, more = {}) => manage(dir, args, { env: helperEnv(more), detached: true, input: "" });
const hasGit = canRun && has("git");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

test("설치·설정 도우미: 설정이 없고 물어볼 수 없으면 3으로 끝나고, 무엇을 하면 되는지 알려준다", { skip: skipRun }, () => {
  const dir = addHelper(makeBotDir("봇 폴더 f"));
  fs.rmSync(path.join(dir, ".env"));
  const r = helperRun(dir, ["setup"]);
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /\[1\/5\] Node\.js\n✓ Node\.js v\d+/);
  assert.match(r.out, /\[2\/5\] Claude Code\n✓ Claude Code 2\.1\.300/);
  assert.match(r.out, /\[3\/5\] 봇에 필요한 패키지\n✓ 봇에 필요한 패키지가 이미 설치돼 있습니다\./);
  assert.match(r.out, /\[4\/5\] 설정\n설정\(봇 토큰 등\)은 물음에 답해야 해서 여기서는 할 수 없습니다\. 터미널에서 \.\/manage\.sh setup 을 실행해 이어서 하세요\./);
  assert.doesNotMatch(r.out, /\[5\/5\]/);
  assert.equal(fs.existsSync(path.join(dir, ".env")), false, "설정 파일을 만들지 않음");
});

test("설치·설정 도우미: 점검에서 고칠 것이 나오면 봇을 켜지 않는다. 다 맞으면 끝까지 간다", { skip: skipRun }, () => {
  const dir = addHelper(makeBotDir("봇 폴더 g"));
  let r = helperRun(dir, ["setup"], { FAKE_LOGIN: "1", FAKE_CHECK: "1" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /✓ 설정 파일\(\.env\)이 이미 있습니다\.\n설정을 바꿀까요\? \(봇 토큰, 작업 폴더, 코드 잠금 등\) → 아니오 \(묻지 않고 진행\)/);
  assert.match(r.out, /Claude에 아직 로그인돼 있지 않습니다\./);
  assert.match(r.out, /터미널에서 실행하세요: {2}\S*claude auth login/);
  assert.match(r.out, /가짜 점검을 했습니다/);
  assert.match(r.out, /아직 고칠 것이 남아 있어서 봇을 켜지 않았습니다\./);
  assert.doesNotMatch(r.out, /끝났습니다/);

  r = helperRun(dir, ["setup"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /✓ Claude에 로그인돼 있습니다\./);
  assert.match(r.out, /봇을 켜지 않고 끝냅니다 \(CLAUDE_BOT_NO_START=1\)\./);
  assert.match(r.out, /끝났습니다\n\s+· 디스코드에서 봇에게 DM으로 {2}!도움말 {2}을 보내 보세요\./);
  assert.match(manage(dir, ["status"]).out, /봇: 꺼져 있음/);
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "DISCORD_BOT_TOKEN=test\n", "설정 파일은 그대로");
});

test("설치·설정 도우미: 물어볼 수 없고 '묻지 않고 진행'도 아니면, 아무것도 받거나 켜지 않는다", { skip: skipRun }, () => {
  const dir = addHelper(makeBotDir("봇 폴더 h"));
  // Claude Code가 없는 것처럼: 가짜 claude가 없는 PATH와, 비어 있는 홈 폴더
  const home = path.join(tmp, "빈 홈");
  fs.mkdirSync(home, { recursive: true });
  const bare = (process.env.PATH || "").split(path.delimiter).filter((p) => p && !fs.existsSync(path.join(p, "claude"))).join(path.delimiter);
  const r = manage(dir, ["setup"], { env: { ...env, PATH: bare, HOME: home, NVM_DIR: path.join(home, ".nvm") }, detached: true, input: "" });
  // /usr/local/bin 같은 곳에 진짜 Claude Code가 있으면 이 시험은 설치를 묻는 데까지 가지 않는다
  if (/✓ Claude Code/.test(r.out)) return;
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /Claude Code가 설치돼 있지 않습니다\./);
  assert.match(r.out, /Claude Code를 설치할까요\? → 건너뜀 \(물어볼 수 없는 환경\)/);
  assert.match(r.out, /묻지 않고 기본 답으로 진행하려면 CLAUDE_BOT_YES=1 을 앞에 붙여 다시 실행하세요\./);
  assert.equal(fs.existsSync(path.join(home, ".local")), false, "아무것도 설치하지 않음");
  assert.equal(fs.existsSync(path.join(home, ".claude")), false);
});

test("업데이트: git으로 받은 폴더가 아니면 한 줄 설치로 바꾸는 방법을 알려준다", { skip: hasGit ? false : "리눅스·macOS에서만 (bash, pgrep, git 필요)" }, () => {
  const dir = addHelper(makeBotDir("봇 폴더 i"));
  const r = helperRun(dir, ["update"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /이 폴더는 git으로 받은 것이 아니라서 여기서는 업데이트할 수 없습니다\./);
  assert.ok(r.out.includes("curl -fsSL https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.sh | bash"), r.out);
});

/** 저장소 흉내: 봇 폴더 하나를 git 저장소로 만들어 "받아 올 곳"으로 쓴다. (받아 온 쪽에서 npm install이 인터넷을 쓰지 않게 패키지는 비워 둔다) */
function makeUpstream(name) {
  const up = addHelper(makeBotDir(name));
  fs.rmSync(path.join(up, "node_modules"), { recursive: true });
  fs.rmSync(path.join(up, ".env"));
  fs.copyFileSync(path.join(repo, "install.sh"), path.join(up, "install.sh"));
  fs.writeFileSync(path.join(up, "package.json"), '{ "name": "fake-bot", "version": "1.0.0", "private": true }\n');
  fs.writeFileSync(path.join(up, ".gitignore"), ".env\nnode_modules/\nlogs/\nstarted.json\nstopped.txt\n");
  git(up, "init", "-q", "-b", "main");
  git(up, "add", "-A");
  git(up, "commit", "-q", "-m", "첫 버전");
  return up;
}

test("업데이트: 새 버전을 받고 패키지를 다시 맞춘다. 이미 최신이면 그렇다고 알려준다", { skip: hasGit ? false : "리눅스·macOS에서만 (bash, pgrep, git 필요)" }, () => {
  const up = makeUpstream("저장소 a");
  const dir = path.join(tmp, "받은 폴더 a");
  git(tmp, "clone", "-q", up, dir);

  let r = helperRun(dir, ["update"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /✓ 이미 최신 버전입니다\./);

  fs.writeFileSync(path.join(up, "새 파일.txt"), "새 버전\n");
  git(up, "add", "-A");
  git(up, "commit", "-q", "-m", "둘째 버전: 새 파일");
  r = helperRun(dir, ["update"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /바뀐 내용:\n[0-9a-f]{7,} 둘째 버전: 새 파일/);
  assert.match(r.out, /✓ 패키지를 설치했습니다\./);
  assert.match(r.out, /✓ 새 버전을 받았습니다 \(CLAUDE_BOT_NO_START=1 이라 봇은 건드리지 않습니다\)\./);
  assert.equal(fs.readFileSync(path.join(dir, "새 파일.txt"), "utf8"), "새 버전\n");
  assert.equal(fs.existsSync(path.join(dir, "package-lock.json")), false, "저장소에 없는 잠금 파일을 만들지 않음 (다음 업데이트를 막지 않게)");
  assert.equal(git(dir, "status", "--porcelain").trim(), "", "받은 폴더에 바뀐 파일이 남지 않음");

  // 봇 파일을 직접 고쳐서 새 버전과 부딪치면, 덮어쓰지 않고 멈춘다
  fs.writeFileSync(path.join(dir, "새 파일.txt"), "내가 고침\n");
  fs.writeFileSync(path.join(up, "새 파일.txt"), "셋째 버전\n");
  git(up, "add", "-A");
  git(up, "commit", "-q", "-m", "셋째 버전");
  r = helperRun(dir, ["update"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /새 버전을 받지 못했습니다\./);
  assert.match(r.out, /고친 파일:\n M "?[^\n]*\.txt"?/);
  assert.equal(fs.readFileSync(path.join(dir, "새 파일.txt"), "utf8"), "내가 고침\n", "내가 고친 파일을 덮어쓰지 않음");
});

// ── 한 줄 설치 (install.sh) ────────────────────────────
const installRun = (more) => {
  const r = spawnSync("bash", [path.join(repo, "install.sh")], { encoding: "utf8", env: helperEnv(more), timeout: 180_000, detached: true, input: "" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const skipInstall = hasGit ? false : "리눅스·macOS에서만 (bash, pgrep, git 필요)";

test("한 줄 설치: 봇을 내려받고 설치·설정 도우미로 이어진다", { skip: skipInstall }, () => {
  const up = makeUpstream("저장소 b");
  const dir = path.join(tmp, "새로 받는 폴더");
  const r = installRun({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /==== Claude 디스코드 봇 설치 ====\n받을 폴더: [^\n]*새로 받는 폴더/);
  assert.match(r.out, /봇을 내려받습니다: /);
  assert.match(r.out, /==== Claude 디스코드 봇 설치·설정 도우미 ====\n봇 폴더: [^\n]*새로 받는 폴더/);
  assert.match(r.out, /✓ 패키지를 설치했습니다\./);
  assert.match(r.out, /설정\(봇 토큰 등\)은 물음에 답해야 해서 여기서는 할 수 없습니다\./);
  assert.ok(fs.existsSync(path.join(dir, ".git")), "업데이트를 받을 수 있는 폴더로 받음");
  assert.equal(fs.existsSync(path.join(dir, "package-lock.json")), false);

  // 같은 줄을 다시 실행하면 새로 받지 않고 이어서 한다
  const again = installRun({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(again.status, 3, again.out);
  assert.match(again.out, /이미 받아 둔 봇이 있습니다\. 새 버전이 있는지 확인합니다/);
  assert.match(again.out, /✓ 봇에 필요한 패키지가 이미 설치돼 있습니다\.|✓ 패키지를 설치했습니다\./);
});

test("한 줄 설치: 압축 파일로 받아 쓰던 폴더는 설정과 기록을 그대로 두고 새 버전으로 바꾼다", { skip: skipInstall }, () => {
  const up = makeUpstream("저장소 c");
  const dir = path.join(tmp, "쓰던 폴더");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "bot.js"), "// 내가 고친 옛 버전\n");
  fs.writeFileSync(path.join(dir, "package.json"), '{ "name": "old-bot" }\n');
  fs.writeFileSync(path.join(dir, ".env"), "DISCORD_BOT_TOKEN=내설정\n");
  fs.writeFileSync(path.join(dir, "sessions.json"), '{"기록":1}\n');
  fs.writeFileSync(path.join(dir, "내 메모.txt"), "지우면 안 됨\n");

  const r = installRun({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /봇 폴더가 이미 있지만 git으로 받은 것이 아닙니다/);
  assert.match(r.out, /계속할까요\? → 예 \(묻지 않고 진행\)/);
  assert.match(r.out, /새 버전으로 바꿨습니다\./);
  assert.match(r.out, /끝났습니다/);
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "DISCORD_BOT_TOKEN=내설정\n", "설정은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "sessions.json"), "utf8"), '{"기록":1}\n', "기록은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "내 메모.txt"), "utf8"), "지우면 안 됨\n", "내 파일은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "bot.js"), "utf8"), fs.readFileSync(path.join(up, "bot.js"), "utf8"), "봇 파일은 새 버전으로");
  assert.equal(git(dir, "rev-parse", "HEAD").trim(), git(up, "rev-parse", "HEAD").trim(), "이제 업데이트를 받을 수 있는 폴더");
});

test("한 줄 설치: 봇과 상관없는 폴더는 건드리지 않고, 물어볼 수 없으면 쓰던 폴더도 바꾸지 않는다", { skip: skipInstall }, () => {
  const up = makeUpstream("저장소 d");
  const other = path.join(tmp, "다른 폴더");
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, "사진.txt"), "봇과 상관없는 파일\n");
  let r = installRun({ CLAUDE_BOT_DIR: other, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /폴더가 이미 있고 비어 있지 않습니다/);
  assert.deepEqual(fs.readdirSync(other), ["사진.txt"]);

  const old = path.join(tmp, "쓰던 폴더 2");
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, "bot.js"), "// 옛 버전\n");
  fs.writeFileSync(path.join(old, "package.json"), "{}\n");
  r = installRun({ CLAUDE_BOT_DIR: old, CLAUDE_BOT_REPO: up, CLAUDE_BOT_YES: "" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /계속할까요\? → 건너뜀 \(물어볼 수 없는 환경\)/);
  assert.equal(fs.readFileSync(path.join(old, "bot.js"), "utf8"), "// 옛 버전\n");
  assert.equal(fs.existsSync(path.join(old, ".git")), false);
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
