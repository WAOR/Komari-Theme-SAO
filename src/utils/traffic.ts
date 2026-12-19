import type { TrafficCycleMode } from "@/types/komari";

export interface TrafficCycleDisplay {
  mode: TrafficCycleMode | null;
  modeLabel: string | null;
  cycleStart: number | null;
  cycleEnd: number | null;
  /** 周期重置倒计时（如 "12天后重置" / "8小时后重置" / "即将重置"），手动模式无结束时间时为 null */
  resetCountdown: string | null;
  /** 卡片行内紧凑提示（仅在存在重置倒计时时展示，如 "12天后重置"），manual / agent 模式为 null */
  compactText: string | null;
  /** 周期区间文本（如 "12/01 – 01/01" 或 "12/05 起累计"） */
  rangeLabel: string | null;
  /** 详情页配额同行右侧极简周期文案，如 "12/01 – 01/01 · 12天后重置" / "12/05 起累计" */
  inlineLabel: string | null;
  /** 完整悬停提示文案，如 "按月统计 · 12/01 – 01/01（12天后重置）" */
  summary: string | null;
}

// 与后端 computeUsedByType 保持一致，空或未知类型按 max 处理。
export interface TrafficDisplay {
  fraction: number;
  color: string;
  remainingLabel: string;
  detail: string;
  typeLabel: string;
  cycle?: TrafficCycleDisplay | null;
}

const CYCLE_DATE_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
});

function formatCycleDate(ts: number): string {
  return CYCLE_DATE_FORMATTER.format(ts);
}

export function trafficCycleModeLabel(
  mode: TrafficCycleMode | null | undefined,
): string | null {
  switch (mode) {
    case "monthly":
      return "按月统计";
    case "fixed_days":
      return "定周期统计";
    case "manual":
      return "手动统计";
    case "agent":
    default:
      return null;
  }
}

export function resolveTrafficCycleDisplay(
  input: {
    mode?: TrafficCycleMode | null;
    cycleStart?: number | null;
    cycleEnd?: number | null;
  },
  nowMs: number = Date.now(),
): TrafficCycleDisplay | null {
  const mode = input.mode ?? null;
  const modeLabel = trafficCycleModeLabel(mode);
  const cycleStart =
    typeof input.cycleStart === "number" && Number.isFinite(input.cycleStart) && input.cycleStart > 0
      ? input.cycleStart
      : null;
  const cycleEnd =
    typeof input.cycleEnd === "number" && Number.isFinite(input.cycleEnd) && input.cycleEnd > 0
      ? input.cycleEnd
      : null;

  if (modeLabel == null && cycleStart == null && cycleEnd == null) {
    return null;
  }

  let resetCountdown: string | null = null;
  if (cycleEnd != null) {
    const remainingMs = cycleEnd - nowMs;
    if (remainingMs <= 0) {
      resetCountdown = "即将重置";
    } else if (remainingMs < 3_600_000) {
      resetCountdown = "1小时内重置";
    } else if (remainingMs < 86_400_000) {
      resetCountdown = `${Math.ceil(remainingMs / 3_600_000)}小时后重置`;
    } else {
      resetCountdown = `${Math.ceil(remainingMs / 86_400_000)}天后重置`;
    }
  }

  const rangeLabel =
    cycleStart != null && cycleEnd != null
      ? `${formatCycleDate(cycleStart)} – ${formatCycleDate(cycleEnd)}`
      : cycleStart != null
        ? `${formatCycleDate(cycleStart)} 起累计`
        : cycleEnd != null
          ? `截止 ${formatCycleDate(cycleEnd)}`
          : null;

  const compactText = resetCountdown;

  const inlineLabel =
    rangeLabel && resetCountdown
      ? `${rangeLabel} · ${resetCountdown}`
      : (rangeLabel ?? resetCountdown);

  const rangeWithCountdown =
    rangeLabel && resetCountdown
      ? `${rangeLabel}（${resetCountdown}）`
      : (rangeLabel ?? resetCountdown);

  const summaryParts = [modeLabel, rangeWithCountdown].filter(
    (part): part is string => Boolean(part),
  );
  const summary = summaryParts.length > 0 ? summaryParts.join(" · ") : null;

  return {
    mode,
    modeLabel,
    cycleStart,
    cycleEnd,
    resetCountdown,
    compactText,
    rangeLabel,
    inlineLabel,
    summary,
  };
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * 按节点的 `traffic_limit_type` 从累计上/下行总量算出已用流量。默认(空/未知)为 "max",与后端一致。
 */
export function computeTrafficUsed(
  type: string | null | undefined,
  up: number,
  down: number,
): number {
  const safeUp = nonNegative(up);
  const safeDown = nonNegative(down);
  switch ((type ?? "").trim().toLowerCase()) {
    case "up":
      return safeUp;
    case "down":
      return safeDown;
    case "sum":
      return safeUp + safeDown;
    case "min":
      return Math.min(safeUp, safeDown);
    case "max":
    default:
      return Math.max(safeUp, safeDown);
  }
}

interface TrafficUsage {
  used: number;
  limit: number;
  unlimited: boolean;
  remaining: number;
  fraction: number;
}

// 首页卡片与实例详情共用同一归约口径。
export function resolveTrafficUsage(
  type: string | null | undefined,
  up: number,
  down: number,
  limit: number,
): TrafficUsage {
  const used = computeTrafficUsed(type, up, down);
  const unlimited = !(limit > 0);
  const remaining = unlimited ? 0 : Math.max(0, limit - used);
  const fraction = unlimited ? 0 : Math.max(0, Math.min(1, used / limit));
  return { used, limit, unlimited, remaining, fraction };
}

export function trafficTypeLabel(type: string | null | undefined): string {
  switch ((type ?? "").trim().toLowerCase()) {
    case "up":
      return "仅上行";
    case "down":
      return "仅下行";
    case "sum":
      return "上行+下行";
    case "min":
      return "上下取小";
    case "max":
    default:
      return "上下取大";
  }
}
