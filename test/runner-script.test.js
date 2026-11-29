// 윈도우 실행기 설치 스크립트: 이 환경에서는 PowerShell을 돌릴 수 없어서, 글자로 확인할 수 있는 것만 확인한다
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const raw = fs.readFileSync(new URL("../scripts/windows-runner-setup.ps1", import.meta.url));
const text = raw.toString("utf8");
const workflow = fs.readFileSync(new URL("../.github/workflows/windows-test.yml", import.meta.url), "utf8");

test("윈도우 PowerShell이 한글을 제대로 읽도록 저장돼 있다", () => {
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM이 있어야 PowerShell 5.1이 UTF-8로 읽음");
  assert.ok(text.includes("\r\n"), "줄바꿈은 CRLF");
});

test("괄호와 따옴표의 짝이 맞다", () => {
  const code = text.split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n");
  for (const [a, b] of [["{", "}"], ["(", ")"], ["[", "]"]]) {
    assert.equal(code.split(a).length, code.split(b).length, `${a} ${b}`);
  }
  for (const line of code.split("\n")) {
    const noSingle = line.replace(/'[^']*'/g, "");
    assert.equal((noSingle.match(/"/g) || []).length % 2, 0, `큰따옴표 짝: ${line.trim().slice(0, 80)}`);
  }
});

test("안전장치가 들어 있다", () => {
  assert.match(text, /공개 저장소에는 등록하지 않습니다/);
  assert.match(text, /\$AllowPublic/);
  assert.match(text, /Get-FileHash[^\n]*SHA256/);
  assert.match(text, /해시가 공지된 값과 다릅니다/);
  assert.match(text, /\^https:\/\/github\\\.com\/actions\/runner\/releases\/download\//, "공식 배포 주소만 받음");
  assert.match(text, /--runasservice/);
  assert.doesNotMatch(text, /--windowslogonaccount/, "서비스 계정은 기본값(권한이 낮은 NETWORK SERVICE)");
  assert.match(text, /-AsSecureString/, "토큰은 가려서 입력받음");
  assert.doesNotMatch(text, /Set-Content[^\n]*\$(tok|Token)|Out-File[^\n]*\$(tok|Token)/i, "토큰을 파일에 쓰지 않음");
  assert.match(text, /Type='Driver'/, "드라이버는 윈도우 업데이트에서만");
  assert.doesNotMatch(text, /Invoke-Expression|\biex\b|DownloadString/i, "받아 온 글을 그대로 실행하지 않음");
  assert.doesNotMatch(text, /Set-ExecutionPolicy|Disable-|Set-MpPreference|netsh\s+advfirewall/i, "보안 설정을 끄지 않음");
});

test("입력값을 검사한다", () => {
  assert.match(text, /\$Repo -notmatch/);
  assert.match(text, /\$Name -notmatch/);
  assert.match(text, /\$Labels -notmatch/);
  assert.match(text, /\$Token -notmatch/);
});

test("워크플로는 내 PC에서 남의 코드를 돌리지 않는다", () => {
  assert.doesNotMatch(workflow.replace(/^\s*#.*$/gm, ""), /pull_request/);
  assert.match(workflow, /if: vars\.WINDOWS_RUNNER == 'true'/, "변수를 켜기 전에는 건너뜀");
  assert.match(workflow, /runs-on: \[self-hosted, Windows\]/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /timeout-minutes: \d+/);
});

test("해시를 공지 글의 두 가지 표기에서 모두 읽는다", () => {
  const m = text.match(/\[regex\]::Escape\(\$zipName\) \+ '([^']+)'/);
  assert.ok(m, "해시 찾는 식");
  const zip = "actions-runner-win-x64-2.338.0.zip";
  const re = new RegExp(zip.replace(/\./g, "\\.") + m[1]);
  const hash = "f48e0750a21812bca5f82de5f7f5aeae71abee647fab5a582f1742d07eba455f";
  assert.equal(re.exec(`- ${zip} <!-- BEGIN SHA win-x64 -->${hash}<!-- END SHA win-x64 -->`)[1], hash);
  assert.equal(re.exec(`${zip} ${hash}`)[1], hash);
  assert.equal(re.exec(`actions-runner-win-arm64-2.338.0.zip ${hash}`), null, "다른 파일의 해시는 쓰지 않음");
});

test("powershell -File 로 실행해도 -Tools 목록과 gh 오류 출력에 걸리지 않는다", () => {
  assert.match(text, /\$Tools = @\(\$Tools \| ForEach-Object \{ "\$_"\.Split\(","\) \}/);
  assert.doesNotMatch(text, /2>\$null/, "PowerShell 5.1에서 멈추는 쓰기");
});

test("드라이버는 기본으로 자동 설치하고, 실패해도 등록은 계속한다", () => {
  assert.match(text, /if \(\$NoDrivers\)/);
  assert.doesNotMatch(text, /if \(-not \$Drivers\)/);
  assert.match(text, /드라이버를 설치하지 못했습니다/);
});
