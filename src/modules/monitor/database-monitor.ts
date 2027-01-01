import type { Knex } from "knex";
import sqlParser from "node-sql-parser";

const parser = new sqlParser.Parser();

interface SqlStat {
  id: number;
  sql: string;
  executeCount: number;
  totalTimeMs: number;
  maxTimeMs: number;
  errorCount: number;
  lastExecuteAt: Date;
}

interface WebStat {
  uri: string;
  requestCount: number;
  totalTimeMs: number;
  maxTimeMs: number;
  maxTimeAt: Date;
  lastAccessAt: Date;
  errorCount: number;
  runningCount: number;
  concurrentMax: number;
  histogram: number[];
}

type WallOperation = "select" | "delete" | "insert" | "update" | "alter" | "drop" | "create" | "truncate" | "replace";
type WallTableStat = Record<`${WallOperation}Count`, number> & { name: string };

export class DatabaseMonitor {
  private readonly startedAt = new Date();
  private resetCount = 0;
  private nextSqlId = 1;
  private readonly starts = new Map<string, number>();
  private readonly stats = new Map<string, SqlStat>();
  private readonly webStats = new Map<string, WebStat>();
  private readonly wallTables = new Map<string, WallTableStat>();
  private readonly wallFunctions = new Map<string, number>();
  private wallSyntaxErrorCount = 0;
  private readonly wallCache = new Map<string, { tables: [string, WallOperation][]; functions: string[] } | null>();

  constructor(private readonly db: Knex) {
    db.on("query", (query) => { if (query.__knexQueryUid) this.starts.set(query.__knexQueryUid, performance.now()); });
    db.on("query-response", (_response, query) => this.record(query, false));
    db.on("query-error", (_error, query) => this.record(query, true));
  }

  pool(): Record<string, unknown> {
    const pool = this.db.client.pool;
    return {
      client: String(this.db.client.config.client),
      min: pool?.min ?? 0,
      max: pool?.max ?? 0,
      activeCount: pool?.numUsed?.() ?? 0,
      poolingCount: pool?.numFree?.() ?? 0,
      waitThreadCount: pool?.numPendingAcquires?.() ?? 0,
      pendingCreates: pool?.numPendingCreates?.() ?? 0,
      sqlCount: this.stats.size
    };
  }

  sql(): Array<Record<string, unknown>> {
    return [...this.stats.values()].sort((a, b) => b.totalTimeMs - a.totalTimeMs).map((stat) => ({
      ...stat, averageTimeMs: Number((stat.totalTimeMs / stat.executeCount).toFixed(2))
    }));
  }

  basic(resetEnabled: boolean): Record<string, unknown> {
    return {
      Version: "1.2.28", Drivers: [String(this.db.client.config.client)], ResetEnable: resetEnabled,
      ResetCount: this.resetCount, JavaVMName: "Node.js", JavaVersion: process.version,
      JavaClassPath: process.execPath, StartTime: this.startedAt.toISOString()
    };
  }

  datasource(): Record<string, unknown> {
    const pool = this.pool();
    const connection = this.db.client.config.connection as Record<string, unknown> | string | undefined;
    return {
      Identity: 1, Name: "DataSource-1", DbType: String(this.db.client.config.client),
      DriverClassName: String(this.db.client.config.client), URL: typeof connection === "string" ? connection : String(connection?.database ?? connection?.filename ?? ""),
      UserName: typeof connection === "object" ? String(connection?.user ?? "") : "", FilterClassNames: "stat,wall",
      InitialSize: Number(pool.min ?? 0), MinIdle: Number(pool.min ?? 0), MaxActive: Number(pool.max ?? 0),
      ActiveCount: Number(pool.activeCount ?? 0), PoolingCount: Number(pool.poolingCount ?? 0), WaitThreadCount: Number(pool.waitThreadCount ?? 0),
      NotEmptyWaitCount: 0, NotEmptyWaitMillis: 0, PoolingPeak: Number(pool.poolingCount ?? 0), PoolingPeakTime: null,
      ActivePeak: Number(pool.activeCount ?? 0), ActivePeakTime: null,
      QueryTimeout: 0, TransactionQueryTimeout: 0, LoginTimeout: 0,
      ValidConnectionCheckerClassName: null, ExceptionSorterClassName: null,
      DefaultAutoCommit: true, DefaultReadOnly: false, DefaultTransactionIsolation: null,
      LogicConnectCount: 0, LogicCloseCount: 0, LogicConnectErrorCount: 0,
      PhysicalConnectCount: Number(pool.poolingCount ?? 0) + Number(pool.activeCount ?? 0), PhysicalCloseCount: 0, PhysicalConnectErrorCount: 0,
      DiscardCount: 0,
      ExecuteCount: [...this.stats.values()].reduce((total, stat) => total + stat.executeCount, 0),
      ExecuteUpdateCount: 0, ExecuteQueryCount: [...this.stats.values()].reduce((total, stat) => total + stat.executeCount, 0), ExecuteBatchCount: 0,
      ErrorCount: [...this.stats.values()].reduce((total, stat) => total + stat.errorCount, 0),
      CommitCount: 0, RollbackCount: 0, PSCacheAccessCount: 0, PSCacheHitCount: 0, PSCacheMissCount: 0,
      StartTransactionCount: 0, TransactionHistogram: zeroes(6), ConnectionHoldTimeHistogram: zeroes(8),
      RemoveAbandoned: false, ClobOpenCount: 0, BlobOpenCount: 0, KeepAliveCheckCount: 0,
      KeepAlive: false, FailFast: false, MaxWait: 60000, MaxWaitThreadCount: -1,
      PoolPreparedStatements: false, MaxPoolPreparedStatementPerConnectionSize: 10,
      MinEvictableIdleTimeMillis: 300000, MaxEvictableIdleTimeMillis: 900000,
      LogDifferentThread: false, RecycleErrorCount: 0, PreparedStatementOpenCount: 0, PreparedStatementClosedCount: 0,
      UseUnfairLock: false, InitGlobalVariants: false, InitVariants: false,
      TestOnBorrow: false, TestWhileIdle: true, TestOnReturn: false
    };
  }

  druidSql(): Array<Record<string, unknown>> {
    return this.sql().map((value) => ({
      ID: value.id, DataSource: 1, SQL: value.sql, ExecuteCount: value.executeCount, TotalTime: value.totalTimeMs,
      MaxTimespan: value.maxTimeMs, ErrorCount: value.errorCount, RunningCount: 0, ConcurrentMax: 1,
      LastTime: value.lastExecuteAt, InTransactionCount: 0, EffectedRowCount: 0, FetchRowCount: 0,
      MaxTimespanOccurTime: value.lastExecuteAt, BatchSizeMax: 0, BatchSizeTotal: 0,
      Name: null, File: null, LastErrorMessage: null, LastErrorClass: null, LastErrorStackTrace: null, LastErrorTime: null,
      DbType: String(this.db.client.config.client), URL: null, Histogram: zeroes(8), LastSlowParameters: null,
      ResultSetHoldTime: 0, ExecuteAndResultSetHoldTime: 0, FetchRowCountHistogram: zeroes(10),
      EffectedRowCountHistogram: zeroes(10), ExecuteAndResultHoldTimeHistogram: zeroes(8),
      EffectedRowCountMax: 0, FetchRowCountMax: 0, ClobOpenCount: 0, BlobOpenCount: 0,
      ReadStringLength: 0, ReadBytesLength: 0, InputStreamOpenCount: 0, ReaderOpenCount: 0,
      HASH: value.id
    }));
  }

  recordWeb(uri: string, durationMs: number, failed: boolean): void {
    if (uri.startsWith("/druid/")) return;
    const now = new Date();
    const value = this.webStats.get(uri) ?? {
      uri, requestCount: 0, totalTimeMs: 0, maxTimeMs: 0, maxTimeAt: now, lastAccessAt: now,
      errorCount: 0, runningCount: 0, concurrentMax: 1, histogram: zeroes(8)
    };
    value.requestCount += 1;
    value.totalTimeMs = Number((value.totalTimeMs + durationMs).toFixed(2));
    if (durationMs > value.maxTimeMs) {
      value.maxTimeMs = Number(durationMs.toFixed(2));
      value.maxTimeAt = now;
    }
    value.lastAccessAt = now;
    value.histogram[histogramIndex(durationMs, [1, 10, 100, 1000, 10000, 100000, 1000000])]! += 1;
    value.errorCount += Number(failed);
    this.webStats.set(uri, value);
  }

  druidWebUris(): Array<Record<string, unknown>> {
    return [...this.webStats.values()].sort((left, right) => right.totalTimeMs - left.totalTimeMs).map((value) => ({
      URI: value.uri, RequestCount: value.requestCount, RequestTimeMillis: value.totalTimeMs, RunningCount: value.runningCount,
      ConcurrentMax: value.concurrentMax, RequestTimeMillisMax: value.maxTimeMs, ErrorCount: value.errorCount,
      LastAccessTime: value.lastAccessAt, JdbcExecuteCount: 0, JdbcExecuteErrorCount: 0, JdbcExecutePeak: 0,
      JdbcExecuteTimeMillis: 0, JdbcCommitCount: 0, JdbcRollbackCount: 0, JdbcFetchRowCount: 0, JdbcFetchRowPeak: 0,
      JdbcUpdateCount: 0, JdbcUpdatePeak: 0, JdbcPoolConnectionOpenCount: 0, JdbcPoolConnectionCloseCount: 0,
      JdbcResultSetOpenCount: 0, JdbcResultSetCloseCount: 0, Histogram: value.histogram,
      RequestTimeMillisMaxOccurTime: value.maxTimeAt
    }));
  }

  druidWebUri(uri: string): Record<string, unknown> | null {
    return this.druidWebUris().find((value) => value.URI === uri) ?? null;
  }

  druidWebApps(sessionCount = 0): Array<Record<string, unknown>> {
    const values = [...this.webStats.values()];
    return [{
      ContextPath: "/", RunningCount: 0, ConcurrentMax: 1,
      RequestCount: values.reduce((total, value) => total + value.requestCount, 0),
      RequestTimeMillis: values.reduce((total, value) => total + value.totalTimeMs, 0),
      SessionCount: sessionCount, JdbcCommitCount: 0, JdbcRollbackCount: 0, JdbcExecuteCount: 0,
      JdbcExecuteTimeMillis: 0, JdbcFetchRowCount: 0, JdbcUpdateCount: 0
    }];
  }

  druidWall(dataSourceId?: number): Record<string, unknown> {
    if (dataSourceId !== undefined && dataSourceId !== 1) return {};
    const values = [...this.stats.values()];
    const checkCount = values.reduce((total, value) => total + value.executeCount, 0);
    return {
      checkCount, hardCheckCount: values.length, violationCount: 0, violationEffectRowCount: 0,
      blackListHitCount: 0, blackListSize: 0, whiteListHitCount: Math.max(0, checkCount - values.length),
      whiteListSize: values.length, syntaxErrorCount: this.wallSyntaxErrorCount,
      tables: [...this.wallTables.values()].map(compactWallTable),
      functions: [...this.wallFunctions].map(([name, invokeCount]) => ({ name, invokeCount })), blackList: [],
      whiteList: values.map((value) => ({ sql: value.sql, executeCount: value.executeCount }))
    };
  }

  poolingConnectionInfo(dataSourceId: number): Array<Record<string, unknown>> | null {
    if (dataSourceId !== 1) return null;
    const count = Number(this.pool().poolingCount ?? 0);
    return Array.from({ length: count }, (_, index) => ({
      id: index + 1, connectionId: index + 1, useCount: 0, connectTime: this.startedAt,
      holdability: 0, transactionIsolation: null, autoCommit: true, readoOnly: false, keepAliveCheckCount: 0
    }));
  }

  reset(): void {
    this.stats.clear();
    this.starts.clear();
    this.webStats.clear();
    this.wallCache.clear();
    this.wallTables.clear();
    this.wallFunctions.clear();
    this.wallSyntaxErrorCount = 0;
    this.resetCount += 1;
  }

  private record(query: { __knexQueryUid?: string; sql?: string }, failed: boolean): void {
    const uid = query.__knexQueryUid;
    const duration = uid && this.starts.has(uid) ? performance.now() - this.starts.get(uid)! : 0;
    if (uid) this.starts.delete(uid);
    const sql = normalizeSql(query.sql ?? "unknown");
    this.recordWall(sql);
    const current = this.stats.get(sql) ?? { id: this.nextSqlId++, sql, executeCount: 0, totalTimeMs: 0, maxTimeMs: 0, errorCount: 0, lastExecuteAt: new Date() };
    current.executeCount += 1;
    current.totalTimeMs = Number((current.totalTimeMs + duration).toFixed(2));
    current.maxTimeMs = Math.max(current.maxTimeMs, Number(duration.toFixed(2)));
    current.errorCount += Number(failed);
    current.lastExecuteAt = new Date();
    this.stats.set(sql, current);
  }

  private recordWall(sql: string): void {
    if (!this.wallCache.has(sql)) {
      if (this.wallCache.size >= 500) this.wallCache.delete(this.wallCache.keys().next().value!);
      this.wallCache.set(sql, this.analyseSql(sql));
    }
    const match = this.wallCache.get(sql);
    if (!match) { this.wallSyntaxErrorCount++; return; }
    for (const [name, operation] of match.tables) this.incrementWallTable(name, operation);
    for (const name of match.functions) this.wallFunctions.set(name, (this.wallFunctions.get(name) ?? 0) + 1);
  }

  private analyseSql(sql: string) {
    try {
      // Only the parser sees numeric placeholders. Knex still executes its original bound query.
      const sample = sql.replace(/\b(limit|offset)\s+\?/gi, "$1 1");
      const { tableList, ast } = parser.parse(sample, { database: this.sqlDialect() });
      const tables: [string, WallOperation][] = [];
      for (const relation of tableList) {
        const [kind, schema, name] = relation.split("::");
        if (!kind || !name) continue;
        const operation = kind === "insert" && !Array.isArray(ast) && ast.type === "replace" ? "replace" : kind.toLowerCase();
        if (["select", "delete", "insert", "update", "alter", "drop", "create", "truncate", "replace"].includes(operation)) {
          tables.push([schema && schema !== "null" ? schema + "." + name : name, operation as WallOperation]);
        }
      }
      return { tables, functions: Array.from(sqlFunctions(ast)) };
    } catch {
      return null;
    }
  }

  private incrementWallTable(name: string, operation: WallOperation): void {
    const normalized = name.toLowerCase();
    const value = this.wallTables.get(normalized) ?? newWallTable(normalized);
    value[`${operation}Count`] += 1;
    this.wallTables.set(normalized, value);
  }

  private sqlDialect(): string {
    const client = String(this.db.client.config.client).toLowerCase();
    if (client.includes("sqlite")) return "sqlite";
    if (client.includes("pg") || client.includes("postgres")) return "postgresql";
    return "mysql";
  }
}

function normalizeSql(sql: string): string { return sql.replace(/\s+/g, " ").trim().slice(0, 1000); }
function zeroes(length: number): number[] { return Array.from({ length }, () => 0); }
function histogramIndex(value: number, bounds: number[]): number {
  const index = bounds.findIndex((bound) => value < bound);
  return index === -1 ? bounds.length : index;
}

function newWallTable(name: string): WallTableStat {
  return {
    name, selectCount: 0, deleteCount: 0, insertCount: 0, updateCount: 0, alterCount: 0,
    dropCount: 0, createCount: 0, truncateCount: 0, replaceCount: 0
  };
}

function compactWallTable(value: WallTableStat): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => key === "name" || Number(item) > 0));
}

function* sqlFunctions(node: unknown): Generator<string> {
  if (!node || typeof node !== "object") return;
  const item = node as { type?: string; name?: string | { name?: Array<{ value?: string }> } };
  if (item.type === "function" || item.type === "aggr_func") {
    const name = typeof item.name === "string" ? item.name : item.name?.name?.map(part => part.value).join(".");
    if (name) yield name.toUpperCase();
  }
  for (const child of Object.values(node)) yield* sqlFunctions(child);
}
