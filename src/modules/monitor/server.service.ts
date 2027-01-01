import { cpus, freemem, hostname, networkInterfaces, platform, totalmem } from "node:os";
import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { getHeapStatistics } from "node:v8";

export async function serverInfo(): Promise<Record<string, unknown>> {
  const before = cpuTimes();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const after = cpuTimes();
  const ticks = {
    user: after.user - before.user,
    nice: after.nice - before.nice,
    sys: after.sys - before.sys,
    idle: after.idle - before.idle,
    irq: after.irq - before.irq
  };
  const totalTicks = Object.values(ticks).reduce((total, value) => total + value, 0);
  const totalMemory = totalmem();
  const freeMemory = freemem();
  const processMemory = process.memoryUsage();
  const heapTotal = processMemory.heapTotal;
  const heapFree = Math.max(0, heapTotal - processMemory.heapUsed);
  const disk = await statfs("/");
  const diskTotal = Number(disk.blocks) * Number(disk.bsize);
  const diskFree = Number(disk.bavail) * Number(disk.bsize);
  const started = new Date(Date.now() - process.uptime() * 1000);

  return {
    cpu: {
      cpuNum: cpus().length,
      total: round(totalTicks * 100, 2),
      sys: ratio(ticks.sys, totalTicks),
      used: ratio(ticks.user, totalTicks),
      wait: 0,
      free: ratio(ticks.idle, totalTicks)
    },
    mem: {
      total: gibibytes(totalMemory),
      used: gibibytes(totalMemory - freeMemory),
      free: gibibytes(freeMemory),
      usage: ratio(totalMemory - freeMemory, totalMemory)
    },
    jvm: {
      total: mebibytes(heapTotal),
      max: mebibytes(getHeapStatistics().heap_size_limit),
      free: mebibytes(heapFree),
      used: mebibytes(processMemory.heapUsed),
      usage: ratio(processMemory.heapUsed, heapTotal),
      name: "Node.js",
      version: process.version,
      home: dirname(process.execPath),
      startTime: formatDateTime(started),
      runTime: duration(process.uptime()),
      inputArgs: `[${process.execArgv.join(", ")}]`
    },
    sys: {
      computerName: hostname(),
      computerIp: hostIp(),
      userDir: process.cwd(),
      osName: platformName(),
      osArch: process.arch
    },
    sysFiles: [{
      dirName: "/",
      sysTypeName: String(disk.type),
      typeName: "root",
      total: fileSize(diskTotal),
      free: fileSize(diskFree),
      used: fileSize(diskTotal - diskFree),
      usage: ratio(diskTotal - diskFree, diskTotal)
    }]
  };
}

function cpuTimes(): { user: number; nice: number; sys: number; idle: number; irq: number } {
  return cpus().reduce((result, cpu) => ({
    user: result.user + cpu.times.user,
    nice: result.nice + cpu.times.nice,
    sys: result.sys + cpu.times.sys,
    idle: result.idle + cpu.times.idle,
    irq: result.irq + cpu.times.irq
  }), { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 });
}

function gibibytes(bytes: number): number { return round(bytes / 1024 ** 3, 2); }
function mebibytes(bytes: number): number { return round(bytes / 1024 ** 2, 2); }
function ratio(used: number, total: number): number { return total ? round(Math.round(used / total * 10_000) / 100, 2) : 0; }
function round(value: number, places: number): number { return Number(value.toFixed(places)); }

function duration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return `${days}天${hours}小时${minutes}分钟`;
}

function formatDateTime(date: Date): string {
  const values = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  return `${values[0]}-${pad(values[1]!)}-${pad(values[2]!)} ${pad(values[3]!)}:${pad(values[4]!)}:${pad(values[5]!)}`;
}

function pad(value: number): string { return String(value).padStart(2, "0"); }

function hostIp(): string {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) if (entry.family === "IPv4" && !entry.internal) return entry.address;
  }
  return "127.0.0.1";
}

function platformName(): string {
  if (platform() === "win32") return "Windows";
  if (platform() === "darwin") return "Mac OS X";
  return platform() === "linux" ? "Linux" : platform();
}

function fileSize(size: number): string {
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (size >= gb) return `${(size / gb).toFixed(1)} GB`;
  if (size >= mb) { const value = size / mb; return `${value > 100 ? value.toFixed(0) : value.toFixed(1)} MB`; }
  if (size >= kb) { const value = size / kb; return `${value > 100 ? value.toFixed(0) : value.toFixed(1)} KB`; }
  return `${Math.trunc(size)} B`;
}
