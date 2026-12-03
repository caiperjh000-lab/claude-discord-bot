// 봇을 켜고, 봇이 내는 글을 logs 폴더의 파일에 남긴다. 봇이 끝날 때까지 기다렸다가 같은 값으로 끝난다.
// 윈도우의 자동 시작과 "켜기"(scripts/windows-bot.ps1의 run)가 쓴다.
// PowerShell의 Start-Process는 폴더 이름에 [ ] 가 들어 있으면 로그 파일을 만들지 못해서, 이 일을 Node.js로 한다.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const botDir = path.dirname(__dirname);
const logDir = path.join(botDir, "logs");
fs.mkdirSync(logDir, { recursive: true });
for (const name of ["bot.log", "bot.err.log"]) {
  // 앞에 켰을 때의 로그는 .prev.log로 옮겨 둔다
  try {
    fs.renameSync(path.join(logDir, name), path.join(logDir, name.replace(/\.log$/, ".prev.log")));
  } catch {
    /* 처음 켜는 것이면 옮길 파일이 없다 */
  }
}
const out = fs.openSync(path.join(logDir, "bot.log"), "a");
const err = fs.openSync(path.join(logDir, "bot.err.log"), "a");

const child = spawn(process.execPath, [path.join(botDir, "bot.js")], { cwd: botDir, stdio: ["ignore", out, err], windowsHide: true });
child.on("error", (e) => {
  fs.writeSync(err, `봇을 켜지 못했습니다: ${e.message}\n`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
