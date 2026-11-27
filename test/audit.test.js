// 기기 보안 점검: 점검 명령의 출력에서 약점을 제대로 읽어내는지
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { AUDIT_COMMAND, auditFindings, exposedPorts, formatAudit, parseAudit, worst } from "../audit.js";

const out = (o) => Object.entries(o).map(([k, v]) => `@@${k}\n${[].concat(v).join("\n")}`).join("\n") + "\n@@end\n";
const GOOD = {
  os: "Ubuntu 24.04.1 LTS", updates: "0", secupdates: "0", reboot: "no",
  autoupdate: ['APT::Periodic::Unattended-Upgrade "1";'],
  sshd: ["PasswordAuthentication no", "PermitRootLogin no"],
  ufw: "ENABLED=yes", listen: ["127.0.0.1:631", "100.101.102.103:22", "[::1]:631"],
  sudo: "password", root: "root", keys: "1", fails: "0", tailscale: "up", disk: "41%",
};
const has = (f, level, re) => f.some((x) => x.level === level && re.test(x.text));

test("잘 잠긴 기기는 문제 없음으로 나온다", () => {
  const f = auditFindings(parseAudit(out(GOOD)));
  assert.equal(worst(f), "ok", JSON.stringify(f.filter((x) => x.level !== "ok" && x.level !== "info")));
  assert.ok(has(f, "ok", /업데이트: 모두 설치됨/));
  assert.ok(has(f, "ok", /비밀번호 로그인: 꺼짐/));
  assert.ok(has(f, "ok", /방화벽\(ufw\): 켜짐/));
  assert.ok(has(f, "info", /밖에서 닿는 포트: 22$/), "이 기기 안에서만 열린 포트는 세지 않음");
  assert.match(formatAudit("작업PC", "Ubuntu 24.04.1 LTS", f), /^✅ \*\*작업PC\*\* · Ubuntu 24\.04\.1 LTS/);
  assert.match(formatAudit("작업PC", "", f, { brief: true }), /눈에 띄는 문제 없음/);
});

test("약점을 찾아 위험도와 고치는 방법을 붙인다", () => {
  const f = auditFindings(parseAudit(out({
    ...GOOD, updates: "37", secupdates: "5", reboot: "yes", autoupdate: [],
    sshd: ["PermitRootLogin yes", "PasswordAuthentication yes"],
    ufw: "ENABLED=no", listen: ["0.0.0.0:22", "0.0.0.0:5900", "*:6379", "[::]:3389", "127.0.0.1:5432"],
    sudo: "nopasswd", root: ["root", "toor"], keys: "3", fails: "812", tailscale: "down", disk: "96%",
  })));
  assert.equal(worst(f), "bad");
  assert.ok(has(f, "bad", /업데이트: 37개 밀림 \(그중 보안 업데이트 5개\)/));
  assert.ok(has(f, "warn", /재시작 필요/));
  assert.ok(has(f, "warn", /자동 보안 업데이트: 꺼짐/));
  assert.ok(has(f, "warn", /ssh 비밀번호 로그인: 켜짐/));
  assert.ok(has(f, "bad", /root 직접 로그인: 허용됨/));
  assert.ok(has(f, "warn", /방화벽\(ufw\): 꺼짐/));
  assert.ok(has(f, "bad", /위험한 포트: 3389\(원격 데스크톱\), 5900\(VNC\), 6379\(Redis\)/), "안에서만 열린 5432는 빼고");
  assert.ok(has(f, "bad", /uid 0.*toor/));
  assert.ok(has(f, "warn", /비밀번호 없이 sudo/));
  assert.ok(has(f, "info", /ssh 키: 3개.*모르는 키/));
  assert.ok(has(f, "warn", /로그인 실패: 812회/));
  assert.ok(has(f, "warn", /디스크: 96%/));
  assert.ok(f.filter((x) => x.level === "bad" || x.level === "warn").every((x) => x.level === "warn" ? true : x.fix), "위험 항목에는 고치는 방법이 있음");
  const brief = formatAudit("서버", "Ubuntu", f, { brief: true });
  assert.match(brief, /^🚨 \*\*서버\*\*/);
  assert.doesNotMatch(brief, /✅/, "요약에는 문제 있는 항목만");
  assert.match(brief, /고치려면: sudo apt update/);
});

test("설정이 없으면 기본값으로 판단하고, 볼 수 없는 것은 단정하지 않는다", () => {
  const f = auditFindings(parseAudit(out({ os: "Ubuntu", updates: "", sshd: [], ufw: "missing", listen: [], sudo: "password", root: "root" })));
  assert.ok(has(f, "info", /업데이트: 확인하지 못함/));
  assert.ok(has(f, "warn", /ssh 비밀번호 로그인: 기본값\(켜짐\)/));
  assert.ok(has(f, "ok", /root 직접 로그인: 비밀번호로는 막힘/));
  assert.ok(has(f, "warn", /방화벽\(ufw\): 설치되지 않음/));
  assert.ok(has(f, "info", /밖에서 닿는 포트: 없음/));
  assert.equal(f.some((x) => /로그인 실패/.test(x.text)), false, "기록을 못 읽었으면 0회라고 하지 않음");
  // 먼저 나온 설정이 적용된다 (sshd_config.d가 sshd_config보다 먼저)
  const g = auditFindings(parseAudit(out({ ...GOOD, sshd: ["PasswordAuthentication no", "PasswordAuthentication yes"] })));
  assert.ok(has(g, "ok", /비밀번호 로그인: 꺼짐/));
});

test("점검이 끝까지 돌지 못했으면 그렇다고 알린다", () => {
  assert.ok(has(auditFindings(parseAudit("@@os\nUbuntu\n@@updates\n3\n")), "info", /끝까지 하지 못했어요/));
  assert.ok(has(auditFindings(parseAudit("")), "info", /끝까지 하지 못했어요/));
  assert.ok(has(auditFindings(undefined), "info", /끝까지 하지 못했어요/));
});

test("밖에서 닿는 포트 가려내기", () => {
  assert.deepEqual(exposedPorts(["0.0.0.0:22", "127.0.0.1:631", "127.0.0.53%lo:53", "[::1]:631", "[::]:80", "*:443", "100.64.0.1:8787", "이상한줄"]), [22, 80, 443, 8787]);
  assert.deepEqual(exposedPorts(undefined), []);
});

test("점검 명령은 읽기만 한다", () => {
  // 지우거나, 쓰거나, 설치하거나, 서비스를 바꾸는 낱말이 없어야 한다
  for (const bad of [/\brm\b/, /\bmv\b/, /\bchmod\b/, /\bchown\b/, /\btee\b/, /apt(-get)?\s+(install|upgrade|remove|update)/, /systemctl\s+(start|stop|restart|enable|disable)/, /\bufw\s+(enable|disable|allow|deny)/, /\bkill\b/, /\bcurl\b|\bwget\b/, /\bdd\b/]) {
    assert.doesNotMatch(AUDIT_COMMAND, bad);
  }
  // 파일로 내보내는 것은 /dev/null뿐
  for (const m of AUDIT_COMMAND.matchAll(/>+\s*(\S+)/g)) assert.ok(m[1].startsWith("/dev/null") || m[1].startsWith("&"), m[0]);
  assert.match(AUDIT_COMMAND, /sudo -n true/, "sudo는 '되는지'만 확인");
  assert.equal((AUDIT_COMMAND.match(/\bsudo\s/g) || []).length, 1, "sudo로 실행하는 명령은 그것 하나뿐");
});

test("이 PC에서 실제로 돌려도 끝까지 돈다", { skip: process.platform !== "linux" }, () => {
  const a = parseAudit(execFileSync("sh", ["-c", AUDIT_COMMAND], { encoding: "utf8", timeout: 30_000 }));
  assert.ok("end" in a);
  assert.ok(auditFindings(a).length >= 3);
});
