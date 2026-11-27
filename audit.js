// 기기 보안 점검: 우분투(데비안 계열) 기기에서 읽기만 하는 명령을 돌려, 눈에 띄는 약점을 찾는다.
// 아무것도 바꾸지 않고, 관리자 권한(sudo)도 쓰지 않는다. 그래서 볼 수 없는 항목은 '확인 못 함'으로 둔다.

// 기기에서 실행할 점검 명령 (하나의 셸 문장). 각 항목은 "@@이름" 줄로 나눈다.
// 봇이 ssh의 인자로 그대로 넘기므로(이 PC의 셸을 거치지 않음) 따옴표와 $를 써도 된다.
export const AUDIT_COMMAND = [
  'echo "@@os"; (. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")',
  'echo "@@updates"; apt list --upgradable 2>/dev/null | grep -c "upgradable"',
  'echo "@@secupdates"; apt list --upgradable 2>/dev/null | grep -ci "security"',
  'echo "@@reboot"; [ -f /var/run/reboot-required ] && echo yes || echo no',
  'echo "@@autoupdate"; grep -hs "Unattended-Upgrade" /etc/apt/apt.conf.d/*auto-upgrades* 2>/dev/null',
  'echo "@@sshd"; grep -Ehis "^[[:space:]]*(PasswordAuthentication|PermitRootLogin|KbdInteractiveAuthentication)[[:space:]]" /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config 2>/dev/null',
  'echo "@@ufw"; grep -is "^ENABLED" /etc/ufw/ufw.conf 2>/dev/null || echo missing',
  'echo "@@listen"; ss -tlnH 2>/dev/null | awk \'{print $4}\' | sort -u',
  'echo "@@sudo"; sudo -n true 2>/dev/null && echo nopasswd || echo password',
  'echo "@@root"; awk -F: \'$3==0{print $1}\' /etc/passwd',
  'echo "@@keys"; cat ~/.ssh/authorized_keys 2>/dev/null | grep -vc "^[[:space:]]*\\(#\\|$\\)"',
  'echo "@@fails"; journalctl -u ssh -u sshd --since "24 hours ago" --no-pager 2>/dev/null | grep -Ec "Failed password|Invalid user|authentication failure"',
  'echo "@@tailscale"; (command -v tailscale >/dev/null 2>&1 && (tailscale status >/dev/null 2>&1 && echo up || echo down)) || echo none',
  'echo "@@disk"; df -P / 2>/dev/null | awk \'NR==2{print $5}\'',
  'echo "@@end"',
].join("; ");

/** 점검 명령의 출력을 { 항목 이름: [줄, …] }으로 나눈다. */
export function parseAudit(stdout) {
  const out = {};
  let key = null;
  for (const raw of String(stdout ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^@@(\w+)$/.exec(line);
    if (m) {
      key = m[1];
      out[key] = [];
    } else if (key && line) {
      out[key].push(line);
    }
  }
  return out;
}

// 밖에서 접속할 수 있게 열려 있으면 특히 위험한 포트
const RISKY_PORTS = {
  21: "FTP", 23: "텔넷", 445: "파일 공유(SMB)", 3306: "MySQL", 3389: "원격 데스크톱", 5432: "PostgreSQL",
  5900: "VNC", 5901: "VNC", 6379: "Redis", 9200: "Elasticsearch", 27017: "MongoDB", 2375: "Docker API",
};

/** 'ss'의 주소 목록에서, 이 기기 밖에서도 닿는 포트 번호만 뽑는다. */
export function exposedPorts(lines) {
  const ports = new Set();
  for (const a of lines || []) {
    const m = /^(.*):(\d+)$/.exec(a);
    if (!m) continue;
    const host = m[1].replace(/^\[|\]$/g, "").replace(/%.*$/, "");
    if (host.startsWith("127.") || host === "::1" || host === "localhost") continue; // 이 기기 안에서만
    ports.add(Number(m[2]));
  }
  return [...ports].sort((a, b) => a - b);
}

/** sshd 설정 줄들에서 항목의 값을 찾는다 (먼저 나온 것이 적용됨). 없으면 null. */
function sshdValue(lines, name) {
  for (const l of lines || []) {
    const m = /^(\S+)\s+(\S+)/.exec(l);
    if (m && m[1].toLowerCase() === name.toLowerCase()) return m[2].toLowerCase();
  }
  return null;
}

const num = (lines) => {
  const n = Number((lines || [])[0]);
  return Number.isFinite(n) ? n : null;
};

/**
 * 점검 결과를 판정 목록으로 바꾼다.
 * 각 항목: { level: "ok" | "warn" | "bad" | "info", text, fix? }
 *   bad  = 바로 고쳐야 함, warn = 고치길 권함, info = 참고, ok = 문제 없음
 */
export function auditFindings(a) {
  const f = [];
  const add = (level, text, fix) => f.push(fix ? { level, text, fix } : { level, text });
  if (!a || !("end" in a)) {
    add("info", "점검을 끝까지 하지 못했어요 (우분투·데비안 계열이 아니거나 접속이 끊겼을 수 있어요).");
  }

  // 업데이트
  const up = num(a?.updates);
  const sec = num(a?.secupdates) ?? 0;
  if (up === null) add("info", "업데이트: 확인하지 못함");
  else if (up === 0) add("ok", "업데이트: 모두 설치됨");
  else if (sec > 0) add("bad", `업데이트: ${up}개 밀림 (그중 보안 업데이트 ${sec}개)`, "sudo apt update && sudo apt upgrade");
  else add("warn", `업데이트: ${up}개 밀림`, "sudo apt update && sudo apt upgrade");
  if ((a?.reboot || [])[0] === "yes") add("warn", "재시작 필요: 설치한 업데이트가 재시작해야 적용돼요", "sudo reboot");

  const auto = (a?.autoupdate || []).some((l) => /Unattended-Upgrade\s+"1"/.test(l));
  if (a?.autoupdate) add(auto ? "ok" : "warn", `자동 보안 업데이트: ${auto ? "켜짐" : "꺼짐"}`, auto ? undefined : "sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades");

  // ssh
  if (a?.sshd) {
    const pw = sshdValue(a.sshd, "PasswordAuthentication");
    if (pw === "no") add("ok", "ssh 비밀번호 로그인: 꺼짐 (키로만 접속)");
    else add("warn", `ssh 비밀번호 로그인: ${pw === "yes" ? "켜짐" : "기본값(켜짐)"}. 비밀번호를 맞히려는 공격을 받을 수 있어요`, "키 접속이 되는 것을 확인한 뒤 /etc/ssh/sshd_config.d/ 에 'PasswordAuthentication no'를 넣고 sudo systemctl restart ssh");
    const root = sshdValue(a.sshd, "PermitRootLogin");
    if (root === "yes") add("bad", "ssh로 root 직접 로그인: 허용됨", "sshd 설정에 'PermitRootLogin no'를 넣고 sudo systemctl restart ssh");
    else add("ok", `ssh로 root 직접 로그인: ${root === "no" ? "막힘" : "비밀번호로는 막힘 (기본값)"}`);
  }

  // 방화벽과 열린 포트
  const ufw = ((a?.ufw || [])[0] || "").toLowerCase();
  const ports = exposedPorts(a?.listen);
  if (a?.ufw) {
    if (/enabled\s*=\s*yes/.test(ufw)) add("ok", "방화벽(ufw): 켜짐");
    else add("warn", `방화벽(ufw): ${ufw === "missing" ? "설치되지 않음" : "꺼짐"}`, "sudo ufw allow in on tailscale0 && sudo ufw default deny incoming && sudo ufw enable  (Tailscale로만 접속할 때. 켜기 전에 접속이 끊기지 않는지 확인)");
  }
  if (a?.listen) {
    const risky = ports.filter((p) => RISKY_PORTS[p]);
    if (risky.length) add("bad", `밖에서 닿는 위험한 포트: ${risky.map((p) => `${p}(${RISKY_PORTS[p]})`).join(", ")}`, "쓰지 않는 서비스는 끄고, 써야 하면 방화벽으로 Tailscale에서만 닿게 하세요");
    add("info", ports.length ? `밖에서 닿는 포트: ${ports.join(", ")}` : "밖에서 닿는 포트: 없음");
  }

  // 계정과 권한
  const roots = (a?.root || []).filter((u) => u !== "root");
  if (roots.length) add("bad", `root 권한(uid 0)을 가진 다른 계정: ${roots.join(", ")}`, "본인이 만든 계정이 아니라면 침입을 의심하세요");
  const sudo = (a?.sudo || [])[0];
  if (sudo === "nopasswd") add("warn", "이 계정은 비밀번호 없이 sudo를 쓸 수 있어요. 이 계정이 뚫리면 기기 전체가 넘어가요", "봇에 필요한 명령만 /etc/sudoers.d/ 에 적고, 전체 허용(NOPASSWD: ALL)은 지우세요");
  else if (sudo === "password") add("ok", "sudo: 비밀번호가 필요함");
  const keys = num(a?.keys);
  if (keys !== null) add("info", `이 계정에 접속할 수 있는 ssh 키: ${keys}개${keys > 1 ? " (모르는 키가 없는지 ~/.ssh/authorized_keys를 확인하세요)" : ""}`);

  // 접속 시도
  const fails = num(a?.fails);
  if (fails !== null && a?.fails?.length) {
    if (fails >= 50) add("warn", `최근 24시간 ssh 로그인 실패: ${fails}회. 밖에서 비밀번호를 맞히려는 시도가 있어요`, "ssh를 Tailscale에서만 닿게 하고 비밀번호 로그인을 끄세요");
    else add(fails ? "info" : "ok", `최근 24시간 ssh 로그인 실패: ${fails}회`);
  }

  const ts = (a?.tailscale || [])[0];
  if (ts === "up") add("ok", "Tailscale: 연결됨");
  else if (ts === "down") add("info", "Tailscale: 설치돼 있지만 연결되지 않음");

  const disk = Number(String((a?.disk || [])[0] || "").replace("%", ""));
  if (a?.disk?.length && Number.isFinite(disk)) {
    if (disk >= 90) add("warn", `디스크: ${disk}% 사용. 가득 차면 업데이트와 로그 기록이 멈춰요`);
    else add("ok", `디스크: ${disk}% 사용`);
  }
  return f;
}

const ICON = { ok: "✅", warn: "⚠️", bad: "🚨", info: "➖" };

/** 가장 나쁜 판정 하나로 요약: "bad" | "warn" | "ok" */
export function worst(findings) {
  if (findings.some((x) => x.level === "bad")) return "bad";
  if (findings.some((x) => x.level === "warn")) return "warn";
  return "ok";
}

/** 디스코드에 올릴 글. brief면 문제 있는 항목만 보여준다. */
export function formatAudit(title, os, findings, { brief = false } = {}) {
  const w = worst(findings);
  const head = `${w === "bad" ? "🚨" : w === "warn" ? "⚠️" : "✅"} **${title}**${os ? ` · ${os}` : ""}`;
  const shown = brief ? findings.filter((x) => x.level === "bad" || x.level === "warn") : findings;
  const lines = shown.map((x) => `${ICON[x.level]} ${x.text}${x.fix ? `\n-# 　고치려면: ${x.fix}` : ""}`);
  if (brief && !lines.length) lines.push("눈에 띄는 문제 없음");
  return [head, ...lines].join("\n");
}
