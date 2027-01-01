import { randomUUID } from "node:crypto";
import Router from "@koa/router";
import type { Context, Middleware } from "koa";
import type { AuthService } from "../auth/auth.service.js";
import { DatabaseMonitor } from "./database-monitor.js";

const SESSION_TTL_MS = 30 * 60 * 1000;

export function createDruidRouter(_authService: AuthService, monitor: DatabaseMonitor): Router {
  const router = new Router();
  const sessions = new Map<string, number>();

  router.get("/druid", (ctx) => ctx.redirect("/druid/index.html"));
  router.get("/druid/", (ctx) => ctx.redirect("index.html"));
  router.get("/druid/login.html", html(LOGIN_HTML));
  router.post("/druid/submitLogin", (ctx) => {
    const body = objectBody(ctx.request.body);
    const username = String(ctx.query.loginUsername ?? body.loginUsername ?? "");
    const password = String(ctx.query.loginPassword ?? body.loginPassword ?? "");
    if (username !== ctx.deps.config.DRUID_LOGIN_USERNAME || password !== ctx.deps.config.DRUID_LOGIN_PASSWORD) {
      ctx.type = "text/plain";
      ctx.body = "error";
      return;
    }
    const sessionId = randomUUID().replaceAll("-", "");
    sessions.set(sessionId, Date.now() + SESSION_TTL_MS);
    ctx.cookies.set("JSESSIONID", sessionId, { httpOnly: true, sameSite: "lax", path: "/", secure: ctx.secure, maxAge: SESSION_TTL_MS });
    ctx.type = "text/plain";
    ctx.body = "success";
  });

  const authenticated: Middleware = async (ctx, next) => {
    const body = objectBody(ctx.request.body);
    const directLogin = ctx.deps.config.NODE_ENV !== "production" && String(ctx.query.loginUsername ?? body.loginUsername ?? "") === ctx.deps.config.DRUID_LOGIN_USERNAME
      && String(ctx.query.loginPassword ?? body.loginPassword ?? "") === ctx.deps.config.DRUID_LOGIN_PASSWORD;
    const sessionId = ctx.cookies.get("JSESSIONID");
    const expiresAt = sessionId ? sessions.get(sessionId) : undefined;
    if (!directLogin && (!sessionId || !expiresAt || expiresAt <= Date.now())) {
      if (sessionId) sessions.delete(sessionId);
      ctx.redirect("/druid/login.html");
      return;
    }
    if (sessionId && expiresAt) sessions.set(sessionId, Date.now() + SESSION_TTL_MS);
    await next();
  };

  const pages = ["index.html", "datasource.html", "sql.html", "wall.html", "webapp.html", "weburi.html", "weburi-detail.html",
    "websession.html", "websession-detail.html", "spring.html", "spring-detail.html", "connectionInfo.html", "activeConnectionStackTrace.html", "sql-detail.html"];
  for (const page of pages) router.get(`/druid/${page}`, authenticated, html(MONITOR_HTML));
  router.all("/druid/{*resource}.json", authenticated, (ctx) => {
    ctx.type = "application/json";
    const parameter = ctx.params.resource;
    const resource = Array.isArray(parameter) ? parameter.join("/") : String(parameter ?? "");
    ctx.body = druidResponse(resource, ctx, monitor, sessions);
  });
  return router;
}

function druidResponse(resource: string, ctx: Context, monitor: DatabaseMonitor, sessions: Map<string, number>): Record<string, unknown> {
  removeExpiredSessions(sessions);
  if (resource === "basic") return ok(monitor.basic(ctx.deps.config.DRUID_RESET_ENABLED));
  if (resource === "datasource") return ok([monitor.datasource()]);
  if (resource === "activeConnectionStackTrace") return ok([]);
  if (resource.startsWith("datasource-")) return Number(resource.slice("datasource-".length)) === 1 ? ok(monitor.datasource()) : fail(null);
  if (resource.startsWith("connectionInfo-")) {
    const value = monitor.poolingConnectionInfo(Number(resource.slice("connectionInfo-".length)));
    return value ? ok(value) : fail(null);
  }
  if (resource.startsWith("activeConnectionStackTrace-")) return fail("require set removeAbandoned=true");
  if (resource === "sql") {
    const dataSourceId = optionalNumber(ctx.query.dataSourceId);
    const rows = dataSourceId !== undefined && dataSourceId !== 1 ? [] : monitor.druidSql();
    return ok(orderRows(rows, ctx));
  }
  if (resource === "wall") return ok(orderWall(monitor.druidWall(optionalNumber(ctx.query.dataSourceId)), ctx));
  if (resource.startsWith("wall-")) return ok(monitor.druidWall(Number(resource.slice("wall-".length))));
  if (resource.startsWith("sql-")) {
    const id = Number(resource.slice("sql-".length));
    const value = monitor.druidSql().find((row) => Number(row.ID) === id);
    return value ? ok({
      ...value,
      formattedSql: value.SQL,
      parsedTable: "",
      parsedFields: "",
      parsedConditions: "",
      parsedRelationships: "",
      parsedOrderbycolumns: "",
      MaxTimespanOccurTime: formatDruidDate(value.MaxTimespanOccurTime)
    }) : fail(null);
  }
  if (resource === "weburi") return ok(orderRows(monitor.druidWebUris(), ctx));
  if (resource.startsWith("weburi-")) return ok(monitor.druidWebUri(resource.slice("weburi-".length)));
  if (resource === "webapp") return ok(orderRows(monitor.druidWebApps(0), ctx));
  if (resource === "websession" || resource.startsWith("websession-")) return ok(null);
  if (resource === "spring-detail" || resource === "spring") return ok(null);
  if (resource === "reset-all" || resource === "log-and-reset") {
    if (ctx.deps.config.NODE_ENV === "production" && (!ctx.deps.config.DRUID_RESET_ENABLED || ctx.method !== "POST")) return { ResultCode: -1, Content: null };
    monitor.reset();
    return ok(null);
  }
  return fail("Do not support this request, please contact with administrator.");
}

function orderRows(rows: Array<Record<string, unknown>>, ctx: Context): Array<Record<string, unknown>> | null {
  if (!rows.length) return null;
  const orderBy = String(ctx.query.orderBy ?? "SQL");
  const descending = String(ctx.query.orderType ?? "asc") === "desc";
  const ordered = [...rows].sort((left, right) => compare(left[orderBy], right[orderBy]) * (descending ? -1 : 1));
  const page = Number(ctx.query.page ?? 1);
  const perPageCount = Number(ctx.query.perPageCount ?? Number.MAX_SAFE_INTEGER);
  return ordered.slice((page - 1) * perPageCount, page * perPageCount);
}

function orderWall(wall: Record<string, unknown>, ctx: Context): Record<string, unknown> {
  const tables = Array.isArray(wall.tables) ? wall.tables as Array<Record<string, unknown>> : [];
  const functions = Array.isArray(wall.functions) ? wall.functions as Array<Record<string, unknown>> : [];
  return { ...wall, tables: orderRows(tables, ctx), functions: orderRows(functions, ctx) };
}

function compare(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === null || left === undefined) return -1;
  if (right === null || right === undefined) return 1;
  return typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
}

function removeExpiredSessions(sessions: Map<string, number>): void {
  const now = Date.now();
  for (const [id, expiresAt] of sessions) if (expiresAt <= now) sessions.delete(id);
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return Number(Array.isArray(value) ? value[0] : value);
}

function formatDruidDate(value: unknown): unknown {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return value;
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((item, index) => String(item).padStart(index === 0 ? 4 : 2, "0"));
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map((item) => String(item).padStart(2, "0")).join(":");
  return `${parts.join("/")} ${time}:${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function ok(content: unknown): Record<string, unknown> { return { ResultCode: 1, Content: content }; }
function fail(content: unknown): Record<string, unknown> { return { ResultCode: -1, Content: content }; }
function objectBody(value: unknown): Record<string, unknown> { return value && typeof value === "object" ? value as Record<string, unknown> : {}; }
function html(content: string): Middleware { return (ctx) => { ctx.type = "text/html"; ctx.set("Cache-Control", "max-age=36000"); ctx.body = content; }; }

const LOGIN_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Druid Monitor Login</title><style>
:root{color-scheme:light;--ink:#17202a;--muted:#66717c;--line:#d7dde2;--paper:#f3f5f6;--accent:#b42318;--focus:#155eef}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:Georgia,"Times New Roman",serif;min-height:100vh;display:grid;place-items:center}
main{width:min(380px,calc(100% - 32px));border-top:4px solid var(--accent);background:#fff;padding:34px 32px;box-shadow:0 16px 44px rgba(23,32,42,.12)}
h1{font-size:28px;margin:0 0 4px;letter-spacing:0}.sub{font:12px ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--muted);margin:0 0 28px;text-transform:uppercase}
label{display:block;font:700 12px ui-monospace,SFMono-Regular,Consolas,monospace;margin:16px 0 7px}input{width:100%;height:42px;border:1px solid var(--line);padding:0 11px;font:15px Georgia,serif;border-radius:2px}input:focus{outline:2px solid var(--focus);outline-offset:1px}
button{width:100%;height:42px;margin-top:22px;border:0;background:var(--ink);color:#fff;font:700 13px ui-monospace,SFMono-Regular,Consolas,monospace;cursor:pointer}button:hover{background:var(--accent)}
#error{display:none;color:var(--accent);font:12px ui-monospace,SFMono-Regular,Consolas,monospace;margin-top:14px}
</style></head><body><main><h1>Druid Monitor</h1><p class="sub">Datasource observability console</p><form id="login"><label for="user">Username</label><input id="user" name="loginUsername" autocomplete="username" autofocus><label for="pass">Password</label><input id="pass" name="loginPassword" type="password" autocomplete="current-password"><button type="submit">Sign in</button><p id="error">The username or password is incorrect.</p></form></main><script>
document.getElementById('login').addEventListener('submit',async function(event){event.preventDefault();var response=await fetch('submitLogin',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(new FormData(this))});if(await response.text()==='success')location.href='index.html';else{document.getElementById('error').style.display='block';document.getElementById('pass').value='';}});
</script></body></html>`;

const MONITOR_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Druid Monitor</title><style>
:root{--ink:#17202a;--muted:#66717c;--line:#d9dee3;--paper:#f5f6f7;--white:#fff;--red:#b42318;--green:#087443;--blue:#155eef}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:13px}header{height:58px;background:var(--ink);color:#fff;display:flex;align-items:center;padding:0 24px;gap:28px}h1{font:24px Georgia,"Times New Roman",serif;margin:0}.tag{color:#aab4bd;font-size:11px}nav{margin-left:auto;display:flex;gap:4px}nav button,.actions button{border:1px solid transparent;background:transparent;color:inherit;padding:8px 11px;cursor:pointer;font:inherit}nav button[aria-selected="true"]{border-color:#64717d;background:#29343e}.shell{max-width:1440px;margin:0 auto;padding:22px 24px 40px}.actions{display:flex;justify-content:flex-end;gap:8px;margin-bottom:14px}.actions button{background:var(--white);border-color:var(--line);color:var(--ink)}.actions .danger{color:var(--red)}
section[hidden]{display:none}.metrics{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));border:1px solid var(--line);background:var(--white);margin-bottom:18px}.metric{padding:18px;border-right:1px solid var(--line)}.metric:last-child{border-right:0}.metric b{display:block;font:28px Georgia,serif;margin-top:7px}.metric span{color:var(--muted);font-size:11px;text-transform:uppercase}.panel{background:var(--white);border:1px solid var(--line);margin-top:18px}.panel h2{font:19px Georgia,serif;margin:0;padding:15px 16px;border-bottom:1px solid var(--line)}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;min-width:760px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #e8ebee;vertical-align:top}th{font-size:10px;text-transform:uppercase;color:var(--muted);background:#fafbfb}td.sql{max-width:620px;white-space:normal;word-break:break-word}tr:last-child td{border-bottom:0}.status{color:var(--green)}.bar{height:4px;background:#e7eaed;margin-top:6px}.bar i{display:block;height:100%;background:var(--blue)}.empty{padding:30px;color:var(--muted)}
@media(max-width:760px){header{height:auto;padding:15px;flex-wrap:wrap;gap:8px}nav{width:100%;margin:8px 0 0}.shell{padding:14px}.metrics{grid-template-columns:1fr 1fr}.metric:nth-child(2){border-right:0}.metric:nth-child(-n+2){border-bottom:1px solid var(--line)}}
</style></head><body><header><h1>Druid Monitor</h1><span class="tag" id="version">loading</span><nav aria-label="Monitor views"><button data-tab="overview" aria-selected="true">Overview</button><button data-tab="datasource">Datasource</button><button data-tab="sql">SQL</button></nav></header><main class="shell"><div class="actions"><button id="refresh">Refresh</button><button id="reset" class="danger">Reset statistics</button></div>
<section id="overview"><div class="metrics"><div class="metric"><span>Active</span><b id="active">0</b></div><div class="metric"><span>Idle</span><b id="idle">0</b></div><div class="metric"><span>Waiting</span><b id="waiting">0</b></div><div class="metric"><span>SQL statements</span><b id="sqlCount">0</b></div></div><div class="panel"><h2>Runtime</h2><div class="scroll"><table><tbody id="runtime"></tbody></table></div></div></section>
<section id="datasource" hidden><div class="panel"><h2>Datasource</h2><div class="scroll"><table><thead><tr><th>Name</th><th>Driver</th><th>Pool</th><th>Connections</th><th>Wait</th><th>Execute</th></tr></thead><tbody id="datasources"></tbody></table></div></div></section>
<section id="sql" hidden><div class="panel"><h2>SQL statistics</h2><div class="scroll"><table><thead><tr><th>ID</th><th>SQL</th><th>Executions</th><th>Total ms</th><th>Max ms</th><th>Errors</th></tr></thead><tbody id="sqlRows"></tbody></table></div></div></section></main><script>
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]})};
async function json(path,options){var r=await fetch(path,options);if(r.redirected&&r.url.includes('login.html')){location.href='login.html';return null}return r.json()}
async function load(){var values=await Promise.all([json('basic.json'),json('datasource.json'),json('sql.json')]);if(values.some(function(v){return !v}))return;var basic=values[0].Content||{},ds=(values[1].Content||[])[0]||{},sql=values[2].Content||[];document.getElementById('version').textContent='compatible '+(basic.Version||'1.2.28');document.getElementById('active').textContent=ds.ActiveCount||0;document.getElementById('idle').textContent=ds.PoolingCount||0;document.getElementById('waiting').textContent=ds.WaitThreadCount||0;document.getElementById('sqlCount').textContent=sql.length;document.getElementById('runtime').innerHTML=[['Runtime',basic.JavaVMName],['Version',basic.JavaVersion],['Started',basic.StartTime],['Driver',(basic.Drivers||[]).join(', ')],['Reset count',basic.ResetCount]].map(function(x){return '<tr><th>'+esc(x[0])+'</th><td>'+esc(x[1])+'</td></tr>'}).join('');document.getElementById('datasources').innerHTML='<tr><td>'+esc(ds.Name)+'</td><td>'+esc(ds.DriverClassName)+'</td><td>'+esc(ds.MinIdle)+' / '+esc(ds.MaxActive)+'</td><td><span class="status">'+esc(ds.ActiveCount)+'</span> active, '+esc(ds.PoolingCount)+' idle</td><td>'+esc(ds.WaitThreadCount)+'</td><td>'+esc(ds.ExecuteCount)+'</td></tr>';document.getElementById('sqlRows').innerHTML=sql.length?sql.map(function(s){return '<tr><td>'+esc(s.ID)+'</td><td class="sql">'+esc(s.SQL)+'</td><td>'+esc(s.ExecuteCount)+'</td><td>'+esc(s.TotalTime)+'</td><td>'+esc(s.MaxTimespan)+'</td><td>'+esc(s.ErrorCount)+'</td></tr>'}).join(''):'<tr><td class="empty" colspan="6">No SQL statistics</td></tr>'}
document.querySelectorAll('nav button').forEach(function(button){button.onclick=function(){document.querySelectorAll('nav button').forEach(function(b){b.setAttribute('aria-selected',String(b===button))});document.querySelectorAll('main section').forEach(function(s){s.hidden=s.id!==button.dataset.tab})}});document.getElementById('refresh').onclick=load;document.getElementById('reset').onclick=async function(){if(confirm('Reset all datasource and SQL statistics?')){await json('reset-all.json',{method:'POST'});load()}};load();
</script></body></html>`;
