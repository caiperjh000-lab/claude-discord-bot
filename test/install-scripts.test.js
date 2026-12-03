// 윈도우 설치 스크립트(install.ps1, scripts/windows-setup.ps1)와 저장소·문서의 정리 상태.
// 글자로 확인할 수 있는 것은 어디서나 확인하고, 실제로 돌려 보는 것은 윈도우에서 가짜 봇 폴더로 확인한다.
// (리눅스·macOS 쪽 설치 스크립트는 linux-bot-script.test.js에서 같은 방식으로 확인한다.)
// 진짜 프로그램을 받아 설치하거나, 봇을 켜거나, 자동 시작을 등록하는 일은 하지 않는다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { NODE_MIN } from "../version.js";

const repo = path.resolve(import.meta.dirname, "..");
const bytes = (p) => fs.readFileSync(path.join(repo, p));
const text = (p) => bytes(p).toString("utf8");
/** 설명 줄(#으로 시작)을 뺀 내용 */
const codeOf = (t) => t.split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n");
const urlsIn = (t) => t.match(/https?:\/\/[^\s"'`)}]+/g) || [];

const helper = text("scripts/windows-setup.ps1");
const stub = text("install.ps1");
const ONE_LINER_WIN = "irm https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.ps1 | iex";
const ONE_LINER_SH = "curl -fsSL https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.sh | bash";

const tracked = (() => {
  try {
    const out = execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const files = out.split("\n").filter(Boolean);
    return files.includes("bot.js") ? files : null;
  } catch {
    return null;
  }
})();
const skipGit = tracked ? false : "깃 저장소가 아님";

// ── 글자로 확인 ──────────────────────────────────────
test("윈도우 설치 도우미는 PowerShell 5.1이 한글을 제대로 읽도록 저장돼 있다 (UTF-8 BOM, CRLF)", () => {
  const raw = bytes("scripts/windows-setup.ps1");
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM");
  assert.equal(helper.replace(/\r\n/g, "").includes("\n"), false, "LF만 있는 줄이 없어야 함");
  assert.match(text(".gitattributes"), /^\*\.ps1 text eol=crlf\r?$/m);
});

test("한 줄 설치 파일(install.ps1)은 영문으로만, BOM 없이 저장돼 있다", () => {
  // 'irm … | iex'는 BOM이 있는 글을 실행하지 못하고, PowerShell 5.1은 BOM이 없는 파일의 한글을 잘못 읽는다.
  // 그래서 이 파일에는 한글을 두지 않고, 한글 안내가 든 도우미는 파일로 받아서 실행한다.
  const raw = bytes("install.ps1");
  assert.equal(raw.findIndex((b) => b > 0x7f), -1, "영문·숫자·기호만");
  const code = codeOf(stub);
  assert.match(code, /^& \{\n/, "한 덩어리로 실행: 붙여 넣은 창에 변수를 남기지 않는다");
  assert.equal(code.trimEnd().split("\n").at(-1), "}");
  assert.match(code, /Invoke-WebRequest -UseBasicParsing -Uri "\$raw\/scripts\/windows-setup\.ps1" -OutFile \$file/);
  assert.match(code, /& powershell\.exe -NoProfile -ExecutionPolicy Bypass -File \$file -Mode install/);
  assert.match(code, /finally \{\s*Remove-Item -LiteralPath \$file -Force/, "받아 둔 파일은 끝나면 지운다");
  assert.doesNotMatch(code, /\biex\b|Invoke-Expression|Set-ExecutionPolicy|\bexit\b/i, "받은 글을 바로 실행하지 않고, 보안 설정을 바꾸지 않고, 붙여 넣은 창을 닫지 않는다");
  assert.ok(stub.includes(ONE_LINER_WIN), "파일 머리에 한 줄 명령을 적어 둔다");
  assert.deepEqual(
    [...new Set(urlsIn(stub))].sort(),
    ["https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/$branch", "https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.ps1"],
  );
});

test("윈도우 설치 도우미: 보안 설정을 바꾸지 않고, 정해진 곳에서만 받고, 받기 전에 묻는다", () => {
  const code = codeOf(helper);
  assert.doesNotMatch(code, /Set-ExecutionPolicy|-RunLevel Highest|-Verb RunAs|DownloadString|DownloadFile|Invoke-WebRequest|Start-BitsTransfer/i);
  assert.doesNotMatch(code, /Get-Content[^\n]*\.env/, ".env 내용을 읽지 않음 (있는지만 확인)");
  const allowed = [
    "https://github.com/caiperjh000-lab/claude-discord-bot.git",
    "https://raw.githubusercontent.com/caiperjh000-lab/claude-discord-bot/main/install.ps1",
    "https://claude.ai/install.ps1",
    "https://git-scm.com/download/win",
    "https://nodejs.org/ko/download",
    "https://code.claude.com/docs/ko/setup",
  ];
  for (const url of urlsIn(helper)) assert.ok(allowed.includes(url), `목록에 없는 주소 ${url}`);

  // 받아서 실행하는 곳은 Claude Code 공식 설치 프로그램 한 곳뿐이고, 바로 앞에서 묻는다 ($OneLiner는 화면에 보여주는 글이다)
  const runs = code.split("\n").filter((l) => /\biex\b|Invoke-Expression/i.test(l) && !l.startsWith("$OneLiner = "));
  assert.equal(runs.length, 1, runs.join("\n"));
  // 그 명령은 따로 띄운 PowerShell의 입력으로 넘긴다. 실행 줄에 "받아서 바로 실행"을 적어 띄우면 백신이 막는 일이 있다.
  assert.match(
    code,
    /Confirm-Ask 'Claude Code를 설치할까요\?' \$true\)\) \{[^]*?return\n\s+\}\n\s+\$command = '[^'\n]*irm https:\/\/claude\.ai\/install\.ps1 \| iex'\n\s+\$command \| & powershell\.exe -NoProfile -Command -\n/,
  );
  assert.doesNotMatch(code, /powershell(\.exe)?\b[^\n]*\s-(Command|c|EncodedCommand|e|ec)\s+[^-\s]/i, "명령을 실행 줄에 적어서 PowerShell을 띄우지 않는다");
  // Git과 Node.js는 윈도우의 설치 도구(winget)로, 이름이 정확히 맞는 것만, 물어본 뒤에
  assert.match(code, /& \$winget install --id \$Id --exact --source winget /);
  assert.deepEqual(code.match(/Install-WithWinget '[^']+'/g), ["Install-WithWinget 'Git.Git'", "Install-WithWinget 'OpenJS.NodeJS.LTS'"]);
  assert.match(code, /Confirm-Ask 'Git을 설치할까요\?' \$true\)\) \{[^]*?return\n\s+\}\n\s+Install-WithWinget 'Git\.Git'/);
  assert.match(code, /Confirm-Ask 'Node\.js를 설치할까요\?' \$true\)\) \{[^]*?return\n\s+\}\n\s+Install-WithWinget 'OpenJS\.NodeJS\.LTS'/);
  // 물어볼 수 없으면 모든 물음에 "아니오"
  assert.match(code, /if \(\$Ask -eq 'none'\) \{[^]*?return \$false\n\s+\}/);
  // 다른 폴더의 봇이 자동 시작으로 등록돼 있으면, 묻지 않고 진행할 때에도 바꾸지 않는다 (엔터만 쳤을 때의 답이 "아니오")
  assert.match(code, /Confirm-Ask '이 폴더의 봇으로 바꿔 등록할까요\? \(전에 등록한 폴더의 봇은 꺼집니다\)' \$false/);
  // 켜기 전에 점검한다: 토큰이 틀렸거나 로그인이 안 된 채로 켜지 않는다
  assert.match(code, /if \(-not \$checked\) \{[^]*?return\n\s+\}\n\s+Step-TurnOn/);
  // 관리 스크립트를 불러다 쓸 때 그쪽의 $Action과 섞이지 않게, 이 파일은 -Mode로 받는다
  assert.match(code, /\[ValidateSet\('install', 'setup', 'update'\)\]\n\s+\[string\]\$Mode = 'setup'/);
  assert.match(code, /& \$npm install --no-audit --no-fund --no-package-lock/, "저장소에 없는 잠금 파일을 만들지 않는다 (다음 업데이트를 막지 않게)");
});

test("필요한 버전이 파일마다 같다 (Node.js, Claude Code)", () => {
  const min = NODE_MIN.join(".");
  assert.equal(/\$NodeMin = \[version\]'([\d.]+)'/.exec(helper)[1], `${min}.0`, "windows-setup.ps1의 $NodeMin");
  assert.ok(helper.includes(`(${min} 이상 필요)`), "윈도우 도우미의 안내 글");
  assert.ok(text("scripts/linux-setup.sh").includes(`(${min} 이상 필요)`), "리눅스 도우미의 안내 글");
  assert.equal(JSON.parse(text("package.json")).engines.node, `>=${min}`);

  const claudeMin = /\$ClaudeMin = \[version\]'([\d.]+)'/.exec(helper)[1];
  assert.equal(/^CLAUDE_MIN="([\d.]+)"/m.exec(text("scripts/linux-setup.sh"))[1], claudeMin, "두 도우미가 같은 버전을 요구한다");
  assert.ok(text("bot.js").includes(`Claude Code ${claudeMin} 이상 필요`), "bot.js 머리의 설명");
  for (const doc of ["README.md", "docs/install.md"]) {
    assert.ok(text(doc).includes(claudeMin), `${doc}: Claude Code ${claudeMin}`);
    assert.ok(text(doc).includes(`Node.js ${min}`), `${doc}: Node.js ${min}`);
  }
});

test("manage.bat: PowerShell을 부르는 줄이 마지막 줄이고, 끝난 값을 그대로 돌려준다", () => {
  // cmd는 배치 파일을 한 줄씩 읽는다. 업데이트가 이 파일을 바꿔도, 이미 읽어 둔 마지막 한 줄은 끝까지 그대로 실행된다.
  const lines = text("manage.bat").split("\r\n");
  assert.equal(lines.at(-1), "", "파일은 줄바꿈으로 끝난다");
  assert.equal(
    lines.at(-2),
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\\windows-bot.ps1" %* & (if not "%~1"=="" pause) & call exit /b %%ERRORLEVEL%%',
  );
  assert.equal(lines.filter((l) => /^(powershell|pwsh)/i.test(l)).length, 1);
  assert.equal(lines.some((l) => /^:|\bgoto\b|call :/i.test(l)), false, "파일을 다시 읽게 만드는 이름표(:label)를 쓰지 않는다");
});

test("저장소: 줄바꿈이 섞여 올라간 파일이 없다", { skip: skipGit }, () => {
  // CRLF로 올라간 파일은 받을 때마다 '바뀐 파일'로 보여서 git pull(업데이트)을 막는다
  const out = execFileSync("git", ["ls-files", "--eol"], { cwd: repo, encoding: "utf8", windowsHide: true });
  const bad = out.split("\n").filter((l) => l && !/^i\/(lf|none|-text)\s/.test(l));
  assert.deepEqual(bad, []);
});

test("저장소: 지운 파일을 가리키는 곳이 없고, 잠금 파일을 올리지 않는다", { skip: skipGit }, () => {
  const gone = [".github/workflows/windows-test.yml", "docs/windows-runner.md", "scripts/totp-setup.js", "scripts/windows-runner-setup.ps1", "start.bat", "test/runner-script.test.js"];
  assert.deepEqual(tracked.filter((f) => gone.includes(f)), []);
  assert.equal(tracked.includes("package-lock.json"), false);
  assert.match(text(".gitignore"), /^package-lock\.json\r?$/m);
  const stale = /start\.bat|totp-setup|windows-runner|windows-test\.yml|runner-script/;
  const me = "test/install-scripts.test.js";
  const hits = [];
  for (const f of tracked) {
    if (f === me) continue;
    text(f).split(/\r?\n/).forEach((line, i) => stale.test(line) && hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`));
  }
  assert.deepEqual(hits, []);
});

test("자동 확인(GitHub Actions)이 가리키는 파일이 모두 있다", () => {
  const yml = text(".github/workflows/windows-check.yml");
  const names = new Set();
  for (const m of yml.matchAll(/(?<![\w./\\$-])((?:scripts|tools|docs|test)[\\/][\w.\\/-]+\.[a-z0-9]+|(?:bot|security|remote|ui|version)\.js|install\.(?:sh|ps1)|manage\.(?:sh|bat))(?![\w/])/g)) {
    names.add(m[1].replace(/\\/g, "/"));
  }
  assert.ok(names.size >= 12, [...names].join(", "));
  const missing = [...names].filter((f) => !fs.existsSync(path.join(repo, f)));
  assert.deepEqual(missing, []);
  for (const f of ["scripts/windows-bot.ps1", "scripts/windows-setup.ps1", "install.ps1", "scripts/linux-bot.sh", "scripts/linux-setup.sh", "install.sh", "manage.sh", "scripts/setup.js"]) {
    assert.ok(names.has(f), `자동 확인에 빠진 파일: ${f}`);
  }
});

// ── 문서 ─────────────────────────────────────────────
const docs = ["README.md", ...fs.readdirSync(path.join(repo, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

test("문서: 한 줄 설치 명령이 스크립트에 적힌 것과 같다", () => {
  const readme = text("README.md");
  assert.ok(readme.includes(ONE_LINER_WIN), "README의 윈도우 한 줄 설치");
  assert.ok(readme.includes(ONE_LINER_SH), "README의 리눅스·macOS 한 줄 설치");
  assert.ok(helper.includes(`$OneLiner = '${ONE_LINER_WIN}'`));
  assert.ok(text("scripts/linux-setup.sh").includes(`INSTALL_ONE_LINER='${ONE_LINER_SH}'`));
  assert.ok(text("install.sh").includes(ONE_LINER_SH));
  assert.ok(text("docs/install.md").includes(ONE_LINER_WIN) && text("docs/install.md").includes(ONE_LINER_SH));
});

test("문서: 링크가 가리키는 파일이 모두 있다", () => {
  const broken = [];
  for (const doc of docs) {
    for (const m of text(doc).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const file = path.join(repo, path.dirname(doc), decodeURIComponent(target.split("#")[0]));
      if (!fs.existsSync(file)) broken.push(`${doc} → ${target}`);
    }
  }
  assert.deepEqual(broken, []);
  // 스크립트와 봇이 안내하는 문서도 실제로 있어야 한다
  for (const [from, target] of [["scripts/linux-setup.sh", "docs/install.md"], ["scripts/setup.js", "docs/settings.md"], ["scripts/setup.js", "docs/remote-access.md"]]) {
    assert.ok(text(from).includes(target), `${from}가 ${target}를 안내함`);
    assert.ok(fs.existsSync(path.join(repo, target)), `${target} (${from}가 안내하는 문서)`);
  }
});

test("문서: 적혀 있는 명령어는 봇이 실제로 알아듣는 명령어다", async () => {
  // 봇을 불러오는 동안만 시험용 설정을 넣고, 끝나면 되돌린다 (뒤의 시험이 띄우는 프로그램에 넘어가지 않게)
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), "bot-docs-"));
  fs.mkdirSync(path.join(tmpState, "ws"));
  const forBot = {
    DISCORD_BOT_TOKEN: "test-token",
    ALLOWED_USER_IDS: "1",
    CLAUDE_BIN: process.execPath,
    STATE_DIR: path.join(tmpState, "state"),
    WORKING_DIR: path.join(tmpState, "ws"),
    REMOTE: "false",
    TOTP_SECRET: "",
  };
  const before = Object.fromEntries(Object.keys(forBot).map((k) => [k, process.env[k]]));
  Object.assign(process.env, forBot);
  let normalizeCommand;
  try {
    ({ normalizeCommand } = await import("../bot.js"));
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  const english = ["help", "review", "schedule", "context", "compact", "usage", "status", "system", "security", "cancel", "reset", "hosts", "host", "lock", "unlock"];
  const unknown = [];
  const seen = new Set();
  for (const doc of docs) {
    for (const m of text(doc).matchAll(/(?<![\w!\[(/\\])!([A-Za-z가-힣]+)/g)) {
      seen.add(m[1]);
      const known = english.includes(m[1]) || normalizeCommand(`!${m[1]}`) !== `!${m[1]}`;
      if (!known) unknown.push(`${doc}: !${m[1]}`);
    }
  }
  assert.deepEqual(unknown, []);
  // 한국어 명령은 README나 사용법 문서에 빠짐없이 나온다
  for (const ko of ["도움말", "검토", "예약", "맥락", "요약", "사용량", "상태", "시스템", "보안", "중단", "초기화", "기기", "잠금", "잠금해제"]) {
    assert.ok(seen.has(ko), `문서에 없는 명령: !${ko}`);
  }
});

// ── 실제로 돌려 보기 (윈도우) ─────────────────────────
const isWin = process.platform === "win32";
const skip = isWin ? false : "윈도우에서만";
// .native: 줄여 쓴 폴더 이름(RUNNER~1 같은 8.3 이름)을 원래 이름으로 푼다. 스크립트가 화면에 보여주는 경로와 견주려면 같아야 한다.
const tmp = isWin ? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bot-install-"))) : "";
const fakeBin = isWin ? path.join(tmp, "fake-bin") : "";
if (isWin) {
  fs.mkdirSync(fakeBin);
  // 가짜 Claude Code: 버전만 답한다 (진짜를 받아 설치하지 않게 PATH 맨 앞에 둔다)
  fs.writeFileSync(path.join(fakeBin, "claude.cmd"), ["@echo off", 'if "%~1"=="--version" (', "  echo 2.1.300 ^(Claude Code^)", "  exit /b 0", ")", "echo fake claude: %* 1>&2", "exit /b 1", ""].join("\r\n"));
}

/** 가짜 봇 폴더. 점검 도구는 가짜다: 로그인 여부와 점검 결과를 환경변수로 정한다 (FAKE_LOGIN, FAKE_CHECK = 끝나는 값). */
function makeBotDir(name, { env = true, packages = true } = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  for (const f of ["manage.bat", "version.js", "scripts/windows-bot.ps1", "scripts/windows-setup.ps1", "scripts/run-logged.cjs"]) fs.copyFileSync(path.join(repo, f), path.join(dir, f));
  if (packages) fs.mkdirSync(path.join(dir, "node_modules", "discord.js"), { recursive: true });
  if (env) fs.writeFileSync(path.join(dir, ".env"), "DISCORD_BOT_TOKEN=test\n");
  fs.writeFileSync(path.join(dir, "bot.js"), "// 가짜 봇 (이 시험에서는 켜지 않는다)\n");
  // 받아 올 패키지가 없는 package.json: npm install이 인터넷을 쓰지 않고 바로 끝난다
  fs.writeFileSync(path.join(dir, "package.json"), '{ "name": "fake-bot", "version": "1.0.0", "private": true }\n');
  fs.writeFileSync(
    path.join(dir, "tools", "selftest.mjs"),
    'const mode = process.argv[2];\nif (mode === "check") console.log("가짜 점검을 했습니다");\nprocess.exit(Number(process.env[mode === "login" ? "FAKE_LOGIN" : "FAKE_CHECK"] ?? 0));\n',
  );
  return dir;
}

/** 시험용 환경: 가짜 Claude를 맨 앞에 두고, 묻지 않고 진행하며, 봇은 켜지 않는다. claude: false면 Claude Code가 없는 PC처럼 만든다. */
function childEnv({ claude = true, ...more } = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) e[k] = v;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter((d) => d && !["claude.exe", "claude.cmd"].some((n) => fs.existsSync(path.join(d, n))));
  e.Path = [...(claude ? [fakeBin] : []), ...dirs].join(path.delimiter);
  return { ...e, CLAUDE_BOT_YES: "1", CLAUDE_BOT_NO_START: "1", ...more };
}
const result = (r) => ({ status: r.status, out: `${r.stdout}${r.stderr}`.replace(/\r\n/g, "\n") });
const cmdOpts = (more) => ({ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsVerbatimArguments: true, windowsHide: true, timeout: 300_000, env: childEnv(more) });

/** manage.bat을 더블클릭했을 때와 같은 길로 부른다 (cmd → chcp 65001 → PowerShell). 끝난 값도 함께 돌려준다. */
const manage = (dir, action, more) => result(spawnSync("cmd.exe", ["/d", "/s", "/c", `""${path.join(dir, "manage.bat")}" ${action}"`], cmdOpts(more)));
/** 한 줄 설치가 받아서 실행하는 것과 같은 명령: 저장소의 설치 도우미를 install로 부른다 */
const install = (more) =>
  result(spawnSync("cmd.exe", ["/d", "/s", "/c", `"chcp 65001 >nul & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${path.join(repo, "scripts", "windows-setup.ps1")}" -Mode install"`], cmdOpts(more)));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

/** 저장소 흉내: 가짜 봇 폴더를 git 저장소로 만들어 "받아 올 곳"으로 쓴다 */
function makeUpstream(name) {
  const up = makeBotDir(name, { env: false, packages: false });
  fs.writeFileSync(path.join(up, ".gitignore"), ".env\nnode_modules/\nlogs/\nbot.pid\n");
  fs.writeFileSync(path.join(up, ".gitattributes"), "* -text\n"); // 줄바꿈을 바꾸지 않는다 (받은 파일을 그대로 견주려고)
  git(up, "init", "-q", "-b", "main");
  git(up, "add", "-A");
  git(up, "commit", "-q", "-m", "첫 버전");
  return up;
}

test("PowerShell 5.1이 세 파일을 오류 없이 읽는다 (깃허브에서 받은 LF 줄바꿈 그대로도)", { skip, timeout: 120_000 }, () => {
  const parser = path.join(tmp, "parse.ps1");
  fs.writeFileSync(
    parser,
    [
      "$bad = 0",
      "foreach ($f in $args) {",
      "  $errs = $null; $tokens = $null",
      "  [System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$tokens, [ref]$errs) | Out-Null",
      "  foreach ($e in $errs) { Write-Output ('{0}:{1}: {2}' -f $f, $e.Extent.StartLineNumber, $e.Message); $bad = 1 }",
      "}",
      "exit $bad",
      "",
    ].join("\r\n"),
  );
  const files = [];
  for (const f of ["scripts/windows-bot.ps1", "scripts/windows-setup.ps1", "install.ps1"]) {
    files.push(path.join(repo, f));
    // 한 줄 설치는 깃허브에 저장된 그대로(LF 줄바꿈) 받아서 실행한다
    const lf = path.join(tmp, `lf-${path.basename(f)}`);
    fs.writeFileSync(lf, Buffer.from(bytes(f).toString("latin1").replace(/\r\n/g, "\n"), "latin1"));
    files.push(lf);
  }
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", parser, ...files], { encoding: "utf8", windowsHide: true, timeout: 100_000 });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test("설치·설정 도우미(윈도우): 설정이 없고 물어볼 수 없으면 3으로 끝나고, 무엇을 하면 되는지 알려준다", { skip, timeout: 300_000 }, () => {
  const dir = makeBotDir("봇 [f] 폴더", { env: false });
  const r = manage(dir, "setup");
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /==== Claude 디스코드 봇 설치·설정 도우미 ====\n봇 폴더: [^\n]*봇 \[f\] 폴더/);
  assert.match(r.out, /\[1\/6\] Git\n✓ Git \(/);
  assert.match(r.out, /\[2\/6\] Node\.js\n✓ Node\.js \d+\.\d+\.\d+ \(/);
  assert.match(r.out, /\[3\/6\] Claude Code\n✓ Claude Code 2\.1\.300 \(/);
  assert.match(r.out, /\[4\/6\] 봇에 필요한 패키지\n✓ 봇에 필요한 패키지가 이미 설치돼 있습니다\./);
  assert.match(r.out, /\[5\/6\] 설정\n설정\(봇 토큰 등\)은 물음에 답해야 해서 여기서는 할 수 없습니다\. 봇 폴더의 manage\.bat을 더블클릭하고 8번을 고르면 이어서 합니다\./);
  assert.doesNotMatch(r.out, /\[6\/6\]/);
  assert.equal(fs.existsSync(path.join(dir, ".env")), false, "설정 파일을 만들지 않음");
});

test("설치·설정 도우미(윈도우): 점검에서 고칠 것이 나오면 봇을 켜지 않는다. 다 맞으면 끝까지 간다", { skip, timeout: 300_000 }, () => {
  const dir = makeBotDir("봇 [g] 폴더");
  let r = manage(dir, "setup", { FAKE_LOGIN: "1", FAKE_CHECK: "1" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /✓ 설정 파일\(\.env\)이 이미 있습니다\.\n설정을 바꿀까요\? \(봇 토큰, 작업 폴더, 코드 잠금 등\) → 아니오 \(묻지 않고 진행\)/);
  assert.match(r.out, /\[6\/6\] Claude 로그인과 봇 켜기\nClaude에 아직 로그인돼 있지 않습니다\./);
  assert.match(r.out, /명령 프롬프트에서 실행하세요: {2}claude auth login/);
  assert.match(r.out, /가짜 점검을 했습니다/);
  assert.match(r.out, /아직 고칠 것이 남아 있어서 봇을 켜지 않았습니다\./);
  assert.doesNotMatch(r.out, /끝났습니다/);

  r = manage(dir, "setup");
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /✓ Claude에 로그인돼 있습니다\./);
  assert.match(r.out, /봇을 켜지 않고 끝냅니다 \(CLAUDE_BOT_NO_START=1\)\./);
  assert.match(r.out, /끝났습니다\n\s+· 디스코드에서 봇에게 DM으로 {2}!도움말 {2}을 보내 보세요\./);
  assert.match(manage(dir, "status").out, /봇: 꺼져 있음/);
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "DISCORD_BOT_TOKEN=test\n", "설정 파일은 그대로");
  assert.equal(fs.existsSync(path.join(dir, "logs")), false, "봇을 켜지 않았으니 로그도 없다");
});

test("설치·설정 도우미(윈도우): 물어볼 수 없고 '묻지 않고 진행'도 아니면, 아무것도 받거나 켜지 않는다", { skip, timeout: 300_000 }, () => {
  const dir = makeBotDir("봇 [h] 폴더");
  // Claude Code가 없는 PC처럼: PATH에서 빼고, 홈 폴더도 빈 폴더로 바꾼다
  const home = path.join(tmp, "빈 홈");
  fs.mkdirSync(home);
  const r = manage(dir, "setup", { claude: false, CLAUDE_BOT_YES: "", USERPROFILE: home });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /\[3\/6\] Claude Code\nClaude Code가 설치돼 있지 않습니다\./);
  assert.match(r.out, /Claude Code를 설치할까요\? → 건너뜀 \(물어볼 수 없는 환경\)/);
  assert.match(r.out, /묻지 않고 기본 답으로 진행하려면 환경변수 CLAUDE_BOT_YES=1 을 주고 다시 실행하세요\./);
  assert.doesNotMatch(r.out, /\[4\/6\]/);
  // (PowerShell이 스스로 만드는 AppData 폴더는 생길 수 있다)
  for (const made of [".local", ".claude", ".claude.json"]) assert.equal(fs.existsSync(path.join(home, made)), false, `아무것도 설치하지 않음: ${made}`);
});

test("업데이트(윈도우): git으로 받은 폴더가 아니면 한 줄 설치로 바꾸는 방법을 알려준다", { skip, timeout: 300_000 }, () => {
  const dir = makeBotDir("봇 [i] 폴더");
  const r = manage(dir, "update");
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /이 폴더는 git으로 받은 것이 아니라서 여기서는 업데이트할 수 없습니다\./);
  assert.ok(r.out.includes(`  $env:CLAUDE_BOT_DIR = '${dir}'\n  ${ONE_LINER_WIN}\n`), r.out);
});

test("업데이트(윈도우): 새 버전을 받고 패키지를 다시 맞춘다. 이미 최신이면 그렇다고 알려준다", { skip, timeout: 600_000 }, () => {
  const up = makeUpstream("저장소 a");
  const dir = path.join(tmp, "받은 폴더 a");
  git(tmp, "clone", "-q", up, dir);

  let r = manage(dir, "update");
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /✓ 이미 최신 버전입니다\./);

  fs.writeFileSync(path.join(up, "새 파일.txt"), "새 버전\n");
  git(up, "add", "-A");
  git(up, "commit", "-q", "-m", "둘째 버전: 새 파일");
  r = manage(dir, "update");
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
  r = manage(dir, "update");
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /새 버전을 받지 못했습니다\./);
  assert.match(r.out, /고친 파일:\n M "?[^\n]*\.txt"?/);
  assert.equal(fs.readFileSync(path.join(dir, "새 파일.txt"), "utf8"), "내가 고침\n", "내가 고친 파일을 덮어쓰지 않음");
});

test("한 줄 설치(윈도우): 봇을 내려받고 설치·설정 도우미로 이어진다", { skip, timeout: 600_000 }, () => {
  const up = makeUpstream("저장소 b");
  const dir = path.join(tmp, "새로 받는 폴더");
  const r = install({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /==== Claude 디스코드 봇 설치 ====\n받을 폴더: [^\n]*새로 받는 폴더/);
  assert.match(r.out, /봇을 내려받습니다: /);
  assert.match(r.out, /==== Claude 디스코드 봇 설치·설정 도우미 ====\n봇 폴더: [^\n]*새로 받는 폴더/);
  assert.match(r.out, /✓ 패키지를 설치했습니다\./);
  assert.match(r.out, /설정\(봇 토큰 등\)은 물음에 답해야 해서 여기서는 할 수 없습니다\./);
  assert.ok(fs.existsSync(path.join(dir, ".git")), "업데이트를 받을 수 있는 폴더로 받음");
  assert.equal(fs.existsSync(path.join(dir, "package-lock.json")), false);

  // 같은 줄을 다시 실행하면 새로 받지 않고 이어서 한다
  const again = install({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(again.status, 3, again.out);
  assert.match(again.out, /이미 받아 둔 봇이 있습니다\. 새 버전이 있는지 확인합니다/);
});

test("한 줄 설치(윈도우): 압축 파일로 받아 쓰던 폴더는 설정과 기록을 그대로 두고 새 버전으로 바꾼다", { skip, timeout: 600_000 }, () => {
  const up = makeUpstream("저장소 c");
  const dir = path.join(tmp, "쓰던 폴더");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "bot.js"), "// 내가 고친 옛 버전\n");
  fs.writeFileSync(path.join(dir, "package.json"), '{ "name": "old-bot" }\n');
  fs.writeFileSync(path.join(dir, ".env"), "DISCORD_BOT_TOKEN=내설정\n");
  fs.writeFileSync(path.join(dir, "sessions.json"), '{"기록":1}\n');
  fs.writeFileSync(path.join(dir, "내 메모.txt"), "지우면 안 됨\n");

  const r = install({ CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /봇 폴더가 이미 있지만 git으로 받은 것이 아닙니다/);
  assert.match(r.out, /계속할까요\? → 예 \(묻지 않고 진행\)/);
  assert.match(r.out, /✓ 새 버전으로 바꿨습니다\./);
  assert.match(r.out, /끝났습니다/);
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "DISCORD_BOT_TOKEN=내설정\n", "설정은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "sessions.json"), "utf8"), '{"기록":1}\n', "기록은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "내 메모.txt"), "utf8"), "지우면 안 됨\n", "내 파일은 그대로");
  assert.equal(fs.readFileSync(path.join(dir, "bot.js"), "utf8"), fs.readFileSync(path.join(up, "bot.js"), "utf8"), "봇 파일은 새 버전으로");
  assert.equal(git(dir, "rev-parse", "HEAD").trim(), git(up, "rev-parse", "HEAD").trim(), "이제 업데이트를 받을 수 있는 폴더");
});

test("한 줄 설치(윈도우): 봇과 상관없는 폴더는 건드리지 않고, 물어볼 수 없으면 쓰던 폴더도 바꾸지 않는다", { skip, timeout: 600_000 }, () => {
  const up = makeUpstream("저장소 d");
  const other = path.join(tmp, "다른 폴더");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "사진.txt"), "봇과 상관없는 파일\n");
  let r = install({ CLAUDE_BOT_DIR: other, CLAUDE_BOT_REPO: up });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /폴더가 이미 있고 비어 있지 않습니다/);
  assert.deepEqual(fs.readdirSync(other), ["사진.txt"]);

  const old = path.join(tmp, "쓰던 폴더 2");
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, "bot.js"), "// 옛 버전\n");
  fs.writeFileSync(path.join(old, "package.json"), "{}\n");
  r = install({ CLAUDE_BOT_DIR: old, CLAUDE_BOT_REPO: up, CLAUDE_BOT_YES: "" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /계속할까요\? → 건너뜀 \(물어볼 수 없는 환경\)/);
  assert.equal(fs.readFileSync(path.join(old, "bot.js"), "utf8"), "// 옛 버전\n");
  assert.equal(fs.existsSync(path.join(old, ".git")), false);
});

// 한 줄 설치를 실제 명령 그대로 돌려 본다:  irm 주소/install.ps1 | iex
// 깃허브 대신 이 시험이 띄운 서버가 파일을 내준다 (깃허브에 저장된 것과 같은 LF 줄바꿈으로).
test("한 줄 설치(윈도우): 'irm … | iex' 한 줄이 도우미를 받아 실행하고, 받아 둔 파일을 지운다", { skip, timeout: 600_000 }, async () => {
  const up = makeUpstream("저장소 e");
  const dir = path.join(tmp, "한 줄로 받는 폴더");
  const temp = path.join(tmp, "임시 폴더");
  fs.mkdirSync(temp);
  const asServed = (f) => Buffer.from(bytes(f).toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  const asked = [];
  let broken = false;
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const f = { "/install.ps1": "install.ps1", "/scripts/windows-setup.ps1": "scripts/windows-setup.ps1" }[req.url];
    if (!f || (broken && f !== "install.ps1")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404: Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(asServed(f));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  // 사람이 PowerShell 창에 붙여 넣는 것처럼, 한 줄 명령을 PowerShell의 입력으로 넘긴다. 이어서 한 줄을 더 넘겨 창이 살아 있는지도 본다.
  // (실행 줄에 'irm … | iex'를 적어서 띄우지 않는다: 백신이 악성 프로그램의 수법으로 잘못 보고 막는 일이 있다)
  const oneLine = (more) =>
    new Promise((done) => {
      const child = spawn("cmd.exe", ["/d", "/s", "/c", `"chcp 65001 >nul & powershell.exe -NoProfile -Command -"`], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsVerbatimArguments: true,
        windowsHide: true,
        env: childEnv({ CLAUDE_BOT_RAW: base, CLAUDE_BOT_DIR: dir, CLAUDE_BOT_REPO: up, TEMP: temp, TMP: temp, ...more }),
      });
      child.stdin.on("error", () => {}); // 먼저 끝나 버려도(입력을 다 읽기 전에) 시험이 죽지 않게
      child.stdin.end(`irm ${base}/install.ps1 | iex\r\nWrite-Output 'window-still-open'\r\n`);
      let out = "";
      for (const s of [child.stdout, child.stderr]) {
        s.setEncoding("utf8");
        s.on("data", (d) => (out += d));
      }
      child.on("close", (status) => done({ status, out: out.replace(/\r\n/g, "\n") }));
    });
  try {
    const r = await oneLine();
    assert.deepEqual(asked, ["/install.ps1", "/scripts/windows-setup.ps1"], r.out);
    assert.match(r.out, /==== Claude 디스코드 봇 설치 ====\n받을 폴더: [^\n]*한 줄로 받는 폴더/, "받아 온 도우미의 한글이 깨지지 않음");
    assert.match(r.out, /봇을 내려받습니다: /);
    assert.match(r.out, /설정\(봇 토큰 등\)은 물음에 답해야 해서 여기서는 할 수 없습니다\./);
    assert.ok(fs.existsSync(path.join(dir, ".git")));
    assert.deepEqual(fs.readdirSync(temp).filter((f) => f.startsWith("claude-discord-bot-setup-")), [], "받아 둔 도우미 파일을 지움");
    assert.match(r.out, /window-still-open\n$/, "설치가 끝난 뒤에도 붙여 넣은 창은 닫히지 않는다");

    // 도우미를 받지 못하면(인터넷 문제 등) 이유를 알려주고 끝난다. 붙여 넣은 창은 닫히지 않는다.
    broken = true;
    const failed = await oneLine();
    assert.match(failed.out, /Install failed: /);
    assert.match(failed.out, /Check your internet connection and run the same line again\./);
    assert.match(failed.out, /window-still-open\n$/, "실패해도 붙여 넣은 창은 닫히지 않는다");
    assert.deepEqual(fs.readdirSync(temp).filter((f) => f.startsWith("claude-discord-bot-setup-")), []);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});

test.after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
