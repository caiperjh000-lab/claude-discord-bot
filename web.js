// 웹 대시보드: 기기 상태와 보안 점검 결과를 브라우저로 본다.
//
// 할 수 있는 일은 '보기', '다시 점검', '봇 잠그기', '로그아웃'뿐이다.
// 명령을 실행하거나 설정을 바꾸는 기능은 일부러 넣지 않았다 (뚫려도 피해가 작게).
//
// 안전장치
//   - 이 PC(127.0.0.1) 또는 Tailscale 주소에서만 연다. 공유기 너머 인터넷에는 열지 않는다.
//   - 인증 앱의 6자리 코드로 로그인한다. 여러 번 틀리면 한동안 막힌다. 한 번 쓴 코드는 다시 못 쓴다.
//   - 로그인 상태는 쿠키(HttpOnly, SameSite=Strict)로 들고 있고, 가만히 두면 끊긴다.
//   - 버튼(POST)은 그 화면에서 누른 것인지 확인한다 (CSRF 토큰 + Origin 검사).
//   - 주소창의 호스트 이름이 다르면 받지 않는다 (DNS 리바인딩 방지).
//   - 스크립트를 전혀 쓰지 않고, 브라우저가 다른 곳에서 아무것도 불러오지 못하게 한다 (CSP).
//   - 토큰·키 같은 비밀값은 화면에 싣지 않는다.
import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";

/** HTML에 넣어도 안전하게 바꾼다. */
export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** 웹을 열 주소로 쓸 수 있는지. 문제가 있으면 이유를, 없으면 ""를 돌려준다. */
export function webHostProblem(host) {
  const h = String(host ?? "").trim().toLowerCase();
  if (h === "127.0.0.1" || h === "localhost" || h === "::1") return "";
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m && m.slice(1).every((x) => Number(x) <= 255)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127) return "";
    if (a === 100 && b >= 64 && b <= 127) return ""; // Tailscale이 쓰는 주소 (100.64.0.0/10)
    if (h === "0.0.0.0") return "0.0.0.0은 모든 곳에서 접속을 받는 주소라 쓸 수 없습니다. 127.0.0.1이나 이 PC의 Tailscale 주소(100.x.x.x)를 넣으세요.";
    return `${h}는 쓸 수 없습니다. 같은 공유기의 다른 기기나 인터넷에서 닿을 수 있는 주소이고, 이 웹은 암호화(https)를 쓰지 않습니다. 127.0.0.1이나 이 PC의 Tailscale 주소(100.x.x.x)를 넣으세요.`;
  }
  return `'${h}'는 쓸 수 없습니다. 127.0.0.1이나 이 PC의 Tailscale 주소(100.x.x.x)를 넣으세요.`;
}

const same = (a, b) => {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && timingSafeEqual(x, y);
};

const CSS = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#1c2430;--mute:#5d6b7c;--line:#dfe4ea;--ok:#1a7f4b;--warn:#a45c00;--bad:#b3261e;--accent:#2f5fd0}
@media (prefers-color-scheme:dark){:root{--bg:#12161c;--card:#1b212a;--ink:#e6eaf0;--mute:#9aa7b6;--line:#2c3541;--ok:#5fd39a;--warn:#f0b35a;--bad:#ff8a80;--accent:#8fb0ff}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif}
main{max-width:860px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.35rem;margin:0 0 4px}
h2{font-size:1.05rem;margin:0 0 10px}
p{margin:6px 0}
.sub{color:var(--mute);font-size:.9rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:14px 0}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
ul{list-style:none;margin:8px 0 0;padding:0}
li{padding:6px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
li:first-child{border-top:0}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad);font-weight:600}.info{color:var(--mute)}
.fix{display:block;color:var(--mute);font-size:.88rem;margin-top:2px}
.tag{display:inline-block;border:1px solid currentColor;border-radius:999px;padding:0 9px;font-size:.82rem;margin-left:6px}
code,pre{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.86rem}
pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;color:var(--mute)}
form{margin:0;display:inline}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
button.danger{background:#b3261e;border-color:#b3261e;color:#fff}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
input{font:inherit;padding:9px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);width:11em;letter-spacing:.2em}
.msg{border-left:4px solid var(--warn);padding:8px 12px;background:var(--card);margin:12px 0}
`;

const LEVEL_MARK = { ok: "✓", warn: "!", bad: "✕", info: "·" };
const LEVEL_WORD = { ok: "문제 없음", warn: "주의", bad: "위험" };

const ago = (t, now) => {
  if (!t) return "아직 점검하지 않음";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분 전`;
};

function findingsHtml(audit) {
  if (!audit) return '<p class="info">아직 점검하지 않았어요. 위의 "지금 다시 점검"을 누르세요.</p>';
  if (audit.error) return `<p class="bad">점검 실패: ${esc(audit.error)}</p>`;
  return `<ul>${audit.findings
    .map((f) => `<li class="${esc(f.level)}"><span aria-hidden="true">${LEVEL_MARK[f.level] || "·"}</span> ${esc(f.text)}${f.fix ? `<span class="fix">고치려면: <code>${esc(f.fix)}</code></span>` : ""}</li>`)
    .join("")}</ul>`;
}

const worstOf = (audit) => {
  if (!audit || audit.error) return null;
  if (audit.findings.some((f) => f.level === "bad")) return "bad";
  if (audit.findings.some((f) => f.level === "warn")) return "warn";
  return "ok";
};
const tag = (level) => (level ? `<span class="tag ${level}">${LEVEL_WORD[level]}</span>` : "");

/** 화면 전체의 틀. refresh가 있으면 그 초마다 화면을 새로 읽는다 (스크립트 없이). */
function page(title, body, { refresh = 0 } = {}) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${
    refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""
  }<meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"></head><body><main>${body}</main></body></html>`;
}

export function loginPage(message = "") {
  return page(
    "로그인 · 기기 관리",
    `<h1>기기 관리</h1><p class="sub">휴대폰 인증 앱에 보이는 6자리 코드를 넣으세요.</p>${message ? `<p class="msg">${esc(message)}</p>` : ""}
<div class="card"><form method="post" action="/login"><p><label for="code">인증 코드</label></p>
<p><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required autofocus> <button class="primary" type="submit">들어가기</button></p></form></div>
<p class="sub">이 화면은 보기 전용입니다. 여기서는 기기에 명령을 내릴 수 없고, 봇을 잠그는 것만 할 수 있어요.</p>`,
  );
}

export function dashboardPage(s, csrf, now, notice = "") {
  const btn = (action, label, cls = "") => `<form method="post" action="${action}"><input type="hidden" name="csrf" value="${esc(csrf)}"><button class="${cls}" type="submit">${esc(label)}</button></form>`;
  const al = s.alerts;
  const alertItems = al
    ? [
        [al.stranger, "허용되지 않은 사람이 봇에 말을 건 횟수"],
        [al.unlockFail, "잠금 해제 실패"],
        [al.lockedRequest, "잠긴 상태에서 온 요청"],
        [al.approvalFail, "승인 버튼·코드 거부"],
        [al.webFail ?? 0, "웹 로그인 실패"],
      ].filter(([n]) => n > 0)
    : [];
  const hostCards = (s.hosts || [])
    .map((h) => {
      const st = h.status;
      const up = st ? (st.ok ? `<span class="ok">● 접속됨</span> <span class="sub">${esc(st.text)}</span>` : `<span class="bad">● 접속 실패</span> <span class="sub">${esc(st.text)}</span>`) : '<span class="info">● 아직 확인하지 않음</span>';
      return `<div class="card"><div class="row"><h2>${esc(h.name)} ${tag(worstOf(h.audit))}</h2><span class="sub"><code>${esc(h.target)}</code>${h.note ? ` · ${esc(h.note)}` : ""}</span></div>
<p>${up}</p>${st && !st.ok ? "" : findingsHtml(h.audit)}<p class="sub">점검: ${esc(ago(h.audit?.at || st?.at, now))}</p></div>`;
    })
    .join("");
  return page(
    "기기 관리",
    `<div class="row"><div><h1>기기 관리</h1><p class="sub">${esc(s.bot.name)} · 1분마다 새로 읽음 · 보기 전용</p></div>
<div>${btn("/refresh", "지금 다시 점검")} ${btn("/logout", "로그아웃")}</div></div>
${notice ? `<p class="msg">${esc(notice)}</p>` : ""}
<div class="card"><div class="row"><h2>봇 ${s.bot.locked ? '<span class="tag ok">잠김</span>' : '<span class="tag warn">풀려 있음</span>'}</h2>${btn("/lock", "지금 봇 잠그기", "danger")}</div>
<p>${s.bot.locked ? "잠겨 있어요. 디스코드에서 <code>!unlock 코드</code>를 보내야 다시 쓸 수 있어요." : "풀려 있어요. 계정이 이상하다 싶으면 바로 잠그세요. 하던 작업도 함께 멈춥니다."}</p>
<p class="sub">하고 있는 작업 ${esc(s.bot.running)}개 · 예약 ${esc(s.bot.schedules)}개 · 켠 지 ${esc(ago(s.bot.startedAt, now).replace(" 전", ""))}</p></div>
<div class="card"><h2>최근 24시간</h2>${
      !al ? '<p class="info">기록이 아직 없어요.</p>' : alertItems.length ? `<ul>${alertItems.map(([n, label]) => `<li class="warn">! ${esc(label)}: ${esc(n)}회</li>`).join("")}</ul><p class="sub">본인이 한 일이 아니라면 봇을 잠그고 디스코드 비밀번호를 바꾸세요.</p>` : '<p class="ok">✓ 수상한 시도 없음</p>'
    }</div>
<div class="card"><h2>봇의 보호 장치</h2><ul>${(s.security || []).map((l) => `<li class="${esc(l.level)}">${esc(l.text)}</li>`).join("")}</ul></div>
<div class="card"><div class="row"><h2>이 PC · ${esc(s.self.hostname)} ${tag(worstOf(s.self.audit))}</h2><span class="sub">${esc((s.self.addrs || []).join(", "))}</span></div>${findingsHtml(s.self.audit)}<p class="sub">점검: ${esc(ago(s.self.audit?.at, now))}</p></div>
${hostCards || (s.remote ? '<div class="card"><p class="info">등록한 기기가 없어요. 디스코드에서 <code>!host add 이름 사용자@주소</code>로 등록하세요.</p></div>' : "")}
${s.log?.length ? `<div class="card"><h2>최근 경고 기록</h2><pre>${esc(s.log.join("\n"))}</pre></div>` : ""}
<p class="sub">여기서는 기기에 명령을 내릴 수 없어요. 고치는 일은 디스코드에서 봇에게 시키거나 그 기기에서 직접 하세요.</p>`,
    { refresh: 60 },
  );
}

/**
 * 웹 서버를 만든다 (listen은 호출한 쪽에서).
 * deps:
 *   gate            UnlockGate. check("web", code)로 코드를 확인한다
 *   getState()      화면에 보여줄 상태
 *   lock(ip)        봇을 잠근다
 *   refresh()       기기 상태와 보안 점검을 다시 돌린다 (Promise)
 *   host, port      주소창에 올 수 있는 호스트 이름을 정하는 데 쓴다
 *   log             { info, warn }
 */
export function createWeb({ gate, getState, lock, refresh, host, port, log = console, now = () => Date.now(), idleMs = 30 * 60_000, maxMs = 4 * 3600_000, maxSessions = 5 }) {
  const sessions = new Map(); // 쿠키 값 → { csrf, created, seen }
  // 주소창에 올 수 있는 이름들 (IPv6 주소는 브라우저가 대괄호로 감싸 보낸다)
  const names = () => new Set([String(host).includes(":") ? `[${host}]:${port}` : `${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`].map((x) => x.toLowerCase()));

  const headers = (extra = {}) => ({
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    // no-referrer로 하면 브라우저가 같은 사이트의 폼 전송에도 Origin을 "null"로 보내서, 아래 출처 검사를 통과하지 못한다
    "Referrer-Policy": "same-origin",
    "Cache-Control": "no-store",
    ...extra,
  });
  const send = (res, code, body, type = "text/html; charset=utf-8", extra = {}) => {
    res.writeHead(code, headers({ "Content-Type": type, ...extra }));
    res.end(body);
  };
  const redirect = (res, to, extra = {}) => {
    res.writeHead(303, headers({ Location: to, ...extra }));
    res.end();
  };
  const cookie = (v, maxAge) => `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;

  const sessionOf = (req) => {
    const m = /(?:^|;\s*)sid=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || "");
    if (!m) return null;
    const s = sessions.get(m[1]);
    if (!s) return null;
    const t = now();
    if (t - s.seen > idleMs || t - s.created > maxMs) {
      sessions.delete(m[1]);
      return null;
    }
    s.seen = t;
    return { id: m[1], ...s };
  };

  const readForm = (req) =>
    new Promise((resolve) => {
      if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers["content-type"] || "")) return resolve(null);
      let size = 0;
      const parts = [];
      req.on("data", (d) => {
        size += d.length;
        if (size > 2048) {
          resolve(null); // 너무 큰 요청은 읽지 않는다
          req.destroy();
        } else parts.push(d);
      });
      req.on("end", () => resolve(new URLSearchParams(Buffer.concat(parts).toString("utf8"))));
      req.on("error", () => resolve(null));
    });

  let notice = "";

  async function handle(req, res) {
    const ip = req.socket?.remoteAddress || "?";
    // 주소창의 호스트 이름이 우리가 연 주소가 아니면 받지 않는다
    if (!names().has(String(req.headers.host || "").toLowerCase())) return send(res, 400, "잘못된 요청", "text/plain; charset=utf-8");
    const url = (req.url || "/").split("?")[0];
    if (req.method !== "GET" && req.method !== "POST") return send(res, 405, "쓸 수 없는 방식", "text/plain; charset=utf-8", { Allow: "GET, POST" });

    if (req.method === "GET") {
      if (url === "/style.css") return send(res, 200, CSS, "text/css; charset=utf-8", { "Cache-Control": "no-cache" });
      if (url === "/login") return sessionOf(req) ? redirect(res, "/") : send(res, 200, loginPage());
      if (url === "/") {
        const s = sessionOf(req);
        if (!s) return redirect(res, "/login");
        const n = notice;
        notice = "";
        return send(res, 200, dashboardPage(getState(), s.csrf, now(), n));
      }
      return send(res, 404, "없는 주소", "text/plain; charset=utf-8");
    }

    // POST: 다른 사이트가 대신 보낸 요청은 받지 않는다
    const origin = req.headers.origin;
    if (origin && !names().has(String(origin).replace(/^https?:\/\//i, "").toLowerCase())) {
      log.warn(`웹: 다른 출처의 요청 거부 ip=${ip} origin=${String(origin).slice(0, 80)}`);
      return send(res, 403, "거부됨", "text/plain; charset=utf-8");
    }
    const form = await readForm(req);
    if (!form) return send(res, 400, "잘못된 요청", "text/plain; charset=utf-8");

    if (url === "/login") {
      const code = String(form.get("code") || "").replace(/\s/g, "");
      const r = gate.check("web", code);
      if (!r.ok) {
        log.warn(`웹 로그인 실패(${r.reason}): ip=${ip}`);
        const msg =
          r.reason === "blocked"
            ? `여러 번 틀려서 ${Math.ceil(r.retryMs / 60000)}분 동안 로그인할 수 없어요.`
            : r.reason === "reused"
              ? "이미 쓴 코드예요. 인증 앱에서 새 코드로 바뀌면 다시 넣으세요."
              : "코드가 맞지 않아요.";
        return send(res, 401, loginPage(msg));
      }
      if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value); // 가장 오래된 로그인부터 끊는다
      const id = randomBytes(32).toString("base64url");
      sessions.set(id, { csrf: randomBytes(24).toString("base64url"), created: now(), seen: now() });
      log.info(`웹 로그인: ip=${ip}`);
      return redirect(res, "/", { "Set-Cookie": cookie(id, Math.floor(maxMs / 1000)) });
    }

    const s = sessionOf(req);
    if (!s) return redirect(res, "/login");
    if (!same(form.get("csrf"), s.csrf)) {
      log.warn(`웹: 확인 값이 맞지 않는 요청 거부 ip=${ip} path=${url}`);
      return send(res, 403, "거부됨", "text/plain; charset=utf-8");
    }
    if (url === "/lock") {
      lock(ip);
      notice = "봇을 잠갔어요. 하던 작업도 멈췄습니다.";
      return redirect(res, "/");
    }
    if (url === "/refresh") {
      try {
        const r = await refresh();
        notice = r === false ? "방금 점검했어요. 잠시 뒤에 다시 눌러 주세요." : "다시 점검했어요.";
      } catch (e) {
        notice = "점검 중 오류가 났어요.";
        log.warn(`웹: 점검 오류 ${e?.message}`);
      }
      return redirect(res, "/");
    }
    if (url === "/logout") {
      sessions.delete(s.id);
      return redirect(res, "/login", { "Set-Cookie": cookie("", 0) });
    }
    return send(res, 404, "없는 주소", "text/plain; charset=utf-8");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.warn(`웹: 처리 오류 ${e?.message}`);
      if (!res.headersSent) send(res, 500, "오류", "text/plain; charset=utf-8");
      else res.end();
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 50;
  return { server, sessions };
}
