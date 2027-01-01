// Offline extension API 1. All inputs are aggregate counts or timings, with no customer fields.
export const manifest = {
  component: "support-analysis", version: "1.0.0", releasedAt: Date.UTC(2026, 11, 31), core: ["0.6"],
  changes: "按优先级统计首响履约率、待回复与逾期，汇总近 30 天各模块故障。"
};

export function analyse({ now, tickets, failures }) {
  const groups = ["P1", "P2", "P3"].map(priority => {
    const rows = tickets.filter(item => item.priority === priority);
    const covered = rows.filter(item => item.due !== null);
    const settled = covered.filter(item => item.replied !== null || item.due < now);
    const onTime = settled.filter(item => item.replied !== null && item.replied <= item.due).length;
    const first = rows.filter(item => item.replied !== null).map(item => item.replied - item.created).sort((a, b) => a - b);
    return {
      priority, total: rows.length, awaiting: rows.filter(item => item.replied === null).length,
      open: rows.filter(item => item.status !== "closed").length, covered: covered.length,
      late: settled.length - onTime, onTime, onTimePercent: settled.length ? Math.round(onTime * 1000 / settled.length) / 10 : null,
      p95Minutes: first.length ? Math.ceil(first[Math.ceil(first.length * 0.95) - 1] / 60000) : null
    };
  });
  const top = failures.slice().sort((a, b) => b.count - a.count || a.area.localeCompare(b.area)).slice(0, 10);
  return { format: "orbit-admin-service-report/1", createdAt: now, groups, top };
}
