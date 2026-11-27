// 웹 대시보드: 실제로 서버를 띄워 요청을 보내며 안전장치를 확인한다
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { UnlockGate, generateSecret, totpAt, totpCounter } from "../security.js";
import { createWeb, esc, webHostProblem } from "../web.js";

const servers = [];
after(() => servers.forEach((s) => s.close()));

async function boot({ state, idleMs, maxMs } = {}) {
  const secret = generateSecret();
  const clock = { t: Date.now() };
  const gate = new UnlockGate({ secret, now: () => clock.t });
  const calls = { lock: [], refresh: 0 };
  const logs = [];
  const st = state || {
    bot: { name: "봇", locked: false, running: 1, schedules: 2, startedAt: clock.t - 60_000 },
    remote: true,
    self: { hostname: "mypc", addrs: ["100.64.0.1"], audit: { at: clock.t, os: "Ubuntu", findings: [{ level: "ok", text: "업데이트: 모두 설치됨" }] } },
    hosts: [{ name: "작업PC", target: "me@100.101.102.103", note: '<script>alert("x")</script>', status: { ok: true, text: "가동 3 days", at: clock.t }, audit: { at: clock.t, os: "Ubuntu", findings: [{ level: "bad", text: "root 직접 로그인: 허용됨", fix: "PermitRootLogin no <b>" }] } }],
    security: [{ level: "ok", text: "인증 앱 코드 잠금: 켜짐" }],
    alerts: { stranger: 2, unlockFail: 0, lockedRequest: 0, approvalFail: 0, webFail: 1 },
    log: ['2026-11-28 [WARNING] 거부: user=666 <img src=x onerror=alert(1)>'],
  };
  const web = createWeb({
    gate, getState: () => st, lock: (ip) => calls.lock.push(ip), refresh: async () => { calls.refresh += 1; return true; },
    host: "127.0.0.1", port: 0, now: () => clock.t, idleMs, maxMs, log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  });
  await new Promise((r) => web.server.listen(0, "127.0.0.1", r));
  servers.push(web.server);
  const port = web.server.address().port;
  // 실제 봇에서는 port를 알고 만들지만, 시험에서는 띄운 뒤에야 알 수 있어서 호스트 이름 검사를 통과시키려고 Host를 직접 준다
  const req = (method, path, { body, cookie, host = `127.0.0.1:0`, origin, type = "application/x-www-form-urlencoded" } = {}) =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port, method, path, headers: { Host: host, ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}), ...(body !== undefined ? { "Content-Type": type, "Content-Length": Buffer.byteLength(body) } : {}) } }, (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      });
      r.on("error", reject);
      r.end(body);
    });
  const code = (offset = 0) => totpAt(secret, totpCounter(clock.t) + offset);
  const login = async () => {
    const r = await req("POST", "/login", { body: `code=${code()}` });
    assert.equal(r.status, 303, r.body.slice(0, 200));
    const cookie = r.headers["set-cookie"][0].split(";")[0];
    const page = await req("GET", "/", { cookie });
    return { cookie, page, csrf: /name="csrf" value="([^"]+)"/.exec(page.body)[1], setCookie: r.headers["set-cookie"][0] };
  };
  return { req, code, login, calls, logs, clock, web, gate, secret };
}

test("열 수 있는 주소: 이 PC와 Tailscale만", () => {
  for (const h of ["127.0.0.1", "localhost", "::1", "100.64.0.1", "100.101.102.103", "100.127.255.254"]) assert.equal(webHostProblem(h), "", h);
  for (const h of ["0.0.0.0", "192.168.0.5", "10.0.0.2", "8.8.8.8", "100.63.0.1", "100.128.0.1", "example.com", "", "::"]) assert.notEqual(webHostProblem(h), "", h);
  assert.match(webHostProblem("0.0.0.0"), /모든 곳에서/);
});

test("로그인 전에는 아무것도 보여주지 않는다", async () => {
  const { req } = await boot();
  const home = await req("GET", "/");
  assert.equal(home.status, 303);
  assert.equal(home.headers.location, "/login");
  const login = await req("GET", "/login");
  assert.equal(login.status, 200);
  assert.doesNotMatch(login.body, /작업PC|mypc|100\.101/);
  for (const p of ["/lock", "/refresh", "/logout"]) {
    const r = await req("POST", p, { body: "csrf=x" });
    assert.equal(r.status, 303, p);
    assert.equal(r.headers.location, "/login");
  }
  assert.equal((await req("GET", "/nowhere")).status, 404);
  assert.equal((await req("GET", "/../../etc/passwd")).status, 404);
  assert.equal((await req("PUT", "/")).status, 405);
  assert.equal((await req("DELETE", "/lock")).status, 405);
});

test("브라우저 보호 헤더", async () => {
  const { req } = await boot();
  const r = await req("GET", "/login");
  assert.match(r.headers["content-security-policy"], /default-src 'none'/);
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.doesNotMatch(r.headers["content-security-policy"], /unsafe-inline|script-src/);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(r.headers["referrer-policy"], "same-origin");
  assert.doesNotMatch(r.body, /<script/i, "스크립트를 쓰지 않음");
  assert.equal((await req("GET", "/style.css")).headers["content-type"], "text/css; charset=utf-8");
});

test("맞는 코드로만 들어가고, 쿠키는 스크립트가 못 읽게", async () => {
  const { req, code, login, logs } = await boot();
  for (const bad of ["code=000000", "code=abcdef", "x=1"]) {
    const r = await req("POST", "/login", { body: bad });
    assert.equal(r.status, 401, bad);
    assert.equal(r.headers["set-cookie"], undefined);
    assert.match(r.body, /코드가 맞지 않아요/);
  }
  const s = await login();
  assert.match(s.setCookie, /HttpOnly/);
  assert.match(s.setCookie, /SameSite=Strict/);
  assert.match(s.setCookie, /Path=\//);
  assert.match(s.setCookie, /^sid=[A-Za-z0-9_-]{40,};/);
  assert.equal(s.page.status, 200);
  assert.match(s.page.body, /작업PC/);
  assert.ok(logs.some((l) => /웹 로그인 실패\(invalid\)/.test(l)));
  assert.ok(logs.some((l) => /웹 로그인: ip=/.test(l)));
  // 같은 코드는 다시 못 씀
  const again = await req("POST", "/login", { body: `code=${code()}` });
  assert.equal(again.status, 401);
  assert.match(again.body, /이미 쓴 코드/);
  // 지어낸 쿠키로는 못 들어감
  assert.equal((await req("GET", "/", { cookie: "sid=" + "a".repeat(43) })).status, 303);
});

test("여러 번 틀리면 한동안 막는다 (맞는 코드도 안 받음)", async () => {
  const { req, code } = await boot();
  for (let i = 0; i < 5; i++) await req("POST", "/login", { body: "code=000000" });
  const r = await req("POST", "/login", { body: `code=${code()}` });
  assert.equal(r.status, 401);
  assert.match(r.body, /15분 동안 로그인할 수 없어요/);
});

test("화면에 넣는 값은 모두 글자로만 보여준다 (스크립트 주입 방지)", async () => {
  const { login } = await boot();
  const { page } = await login();
  assert.doesNotMatch(page.body, /<script|<img|<b>/i);
  assert.match(page.body, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(page.body, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(page.body, /PermitRootLogin no &lt;b&gt;/);
  assert.equal(esc(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  assert.match(page.body, /위험/, "위험 표시");
  assert.match(page.body, /허용되지 않은 사람이 봇에 말을 건 횟수: 2회/);
  assert.match(page.body, /웹 로그인 실패: 1회/);
  assert.match(page.body, /보기 전용/);
});

test("버튼은 그 화면에서 누른 것만 받는다", async () => {
  const { req, login, calls, logs } = await boot();
  const s = await login();
  // 확인 값 없이, 틀린 값으로
  assert.equal((await req("POST", "/lock", { cookie: s.cookie, body: "" })).status, 403);
  assert.equal((await req("POST", "/lock", { cookie: s.cookie, body: "csrf=wrong" })).status, 403);
  // 다른 사이트에서 보낸 요청
  assert.equal((await req("POST", "/lock", { cookie: s.cookie, body: `csrf=${s.csrf}`, origin: "https://evil.example" })).status, 403);
  assert.equal((await req("POST", "/login", { body: "code=123456", origin: "http://evil.example" })).status, 403);
  // 폼이 아닌 본문, 너무 큰 본문
  assert.equal((await req("POST", "/lock", { cookie: s.cookie, body: JSON.stringify({ csrf: s.csrf }), type: "application/json" })).status, 400);
  assert.equal((await req("POST", "/lock", { cookie: s.cookie, body: `csrf=${s.csrf}&pad=${"x".repeat(5000)}` }).catch(() => ({ status: 400 }))).status, 400);
  assert.deepEqual(calls.lock, [], "거부된 요청은 아무 일도 하지 않음");
  assert.ok(logs.some((l) => /다른 출처의 요청 거부/.test(l)));
  // 주소창의 호스트 이름이 다르면 (DNS 리바인딩)
  assert.equal((await req("GET", "/", { cookie: s.cookie, host: "evil.example" })).status, 400);
  assert.equal((await req("GET", "/login", { host: "evil.example:8787" })).status, 400);
  // 제대로 누르면 동작
  const ok = await req("POST", "/lock", { cookie: s.cookie, body: `csrf=${s.csrf}`, origin: "http://127.0.0.1:0" });
  assert.equal(ok.status, 303);
  assert.equal(calls.lock.length, 1);
  assert.match((await req("GET", "/", { cookie: s.cookie })).body, /봇을 잠갔어요/);
  assert.equal((await req("POST", "/refresh", { cookie: s.cookie, body: `csrf=${s.csrf}` })).status, 303);
  assert.equal(calls.refresh, 1);
  // GET으로는 아무 동작도 일어나지 않음
  assert.equal((await req("GET", "/lock", { cookie: s.cookie })).status, 404);
  assert.equal(calls.lock.length, 1);
});

test("로그아웃하거나 가만히 두면 끊긴다", async () => {
  const { req, login, clock, web } = await boot({ idleMs: 1000, maxMs: 5000 });
  const s = await login();
  const out = await req("POST", "/logout", { cookie: s.cookie, body: `csrf=${s.csrf}` });
  assert.equal(out.headers.location, "/login");
  assert.equal((await req("GET", "/", { cookie: s.cookie })).status, 303, "로그아웃한 쿠키는 못 씀");
  clock.t += 31_000;
  const s2 = await login();
  clock.t += 900;
  assert.equal((await req("GET", "/", { cookie: s2.cookie })).status, 200);
  clock.t += 1100; // 가만히 둔 시간이 한도를 넘음
  assert.equal((await req("GET", "/", { cookie: s2.cookie })).status, 303);
  clock.t += 31_000;
  const s3 = await login();
  for (let i = 0; i < 6; i++) { clock.t += 900; await req("GET", "/", { cookie: s3.cookie }); }
  assert.equal((await req("GET", "/", { cookie: s3.cookie })).status, 303, "계속 써도 최대 시간이 지나면 끊김");
  assert.equal(web.sessions.size, 0);
});

test("로그인은 한 번에 몇 개까지만 유지한다", async () => {
  const { login, clock, web, req } = await boot();
  const first = await login();
  for (let i = 0; i < 5; i++) { clock.t += 31_000; await login(); }
  assert.equal(web.sessions.size, 5);
  assert.equal((await req("GET", "/", { cookie: first.cookie })).status, 303, "가장 오래된 로그인이 끊김");
});

test("화면에 명령을 실행하는 기능이 없다", async () => {
  const { login } = await boot();
  const { page } = await login();
  const actions = [...page.body.matchAll(/<form method="post" action="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(actions)], ["/lock", "/logout", "/refresh"]);
  assert.doesNotMatch(page.body, /<textarea|type="text"|name="command"|name="cmd"/);
});
