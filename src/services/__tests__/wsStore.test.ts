import { describe, expect, it } from "vitest";
import {
  cycleTrafficFromLatest,
  resolveFlatConnectionsTcp,
  resolveTrafficTotal,
  shouldAllowZeroTrafficTotal,
  trafficLedgerFromLatest,
} from "@/services/wsStore";

// 像 resolveTrafficTotals 每个 tick 那样,把一串原始累计读数喂给 resolver:把上一个显示值
//(store 存在 node metrics 上)往后传。
function drive(readings: number[]): number[] {
  let previous = 0;
  return readings.map((raw) => {
    previous = resolveTrafficTotal(previous, raw);
    return previous;
  });
}

describe("resolveTrafficTotal", () => {
  it("passes the backend counter through unchanged while it climbs", () => {
    expect(drive([10, 20, 30])).toEqual([10, 20, 30]);
  });

  it("holds the previous value when a tick reports zero (missing/partial sample)", () => {
    // 读到 0 是 offline/heartbeat 帧或漏了 net_total_up/down 的 payload,不是真实流量。
    // 保持上一个值能避免闪烁到 0,也(这正是我们要防的回归)避免真实读数回来时重复抬高总量:
    // 概览以前每次 offline 抖动都会大致翻倍。
    expect(drive([50, 0, 51])).toEqual([50, 50, 51]);
  });

  it("stays stable across repeated zero readings", () => {
    expect(drive([50, 0, 0, 51, 0, 52])).toEqual([50, 50, 50, 51, 51, 52]);
  });

  it("follows a genuine counter reset down (reboot / billing-cycle rollover)", () => {
    // 后端计数器合理下降;我们如实透传,让概览和流量限额条跟随后端而不是停在虚高值。
    expect(drive([50, 5, 6])).toEqual([50, 5, 6]);
  });

  it("ignores a zero gap but still follows a later real reset", () => {
    // 50 → offline(0,保持)→ 重置后带一个小的真实计数回来。
    expect(drive([50, 0, 2, 3])).toEqual([50, 50, 2, 3]);
  });

  it("does not surface a value until a real reading arrives", () => {
    expect(drive([0, 0, 10])).toEqual([0, 0, 10]);
  });

  it("allows an explicit zero reading when server ledger reset/calibration is active", () => {
    expect(resolveTrafficTotal(50, 0, false)).toBe(50);
    expect(resolveTrafficTotal(50, 0, true)).toBe(0);
    expect(resolveTrafficTotal(50, -1, true)).toBe(50);
  });
});

describe("resolveFlatConnectionsTcp", () => {
  it("derives TCP as connections − udp (latest-status sends TCP+UDP combined)", () => {
    expect(resolveFlatConnectionsTcp({ connections: 12, connections_udp: 5 })).toBe(7);
  });

  it("prefers an explicit connections_tcp when present", () => {
    expect(
      resolveFlatConnectionsTcp({ connections: 12, connections_udp: 5, connections_tcp: 9 }),
    ).toBe(9);
  });

  it("clamps to 0 when udp exceeds the combined count", () => {
    expect(resolveFlatConnectionsTcp({ connections: 3, connections_udp: 5 })).toBe(0);
  });
});

describe("cycleTrafficFromLatest", () => {
  it("extracts cycle traffic when quality.traffic_cycle is ok", () => {
    expect(
      cycleTrafficFromLatest({
        quality: { traffic_cycle: "ok" },
        traffic_up: 1048576,
        traffic_down: 2097152,
      }),
    ).toEqual({ up: 1048576, down: 2097152 });
  });

  it("extracts cycle traffic from traffic_cycle object", () => {
    expect(
      cycleTrafficFromLatest({
        traffic_cycle: { up: 5000, down: 6000 },
      }),
    ).toEqual({ up: 5000, down: 6000 });
  });

  it("returns null when no cycle traffic is reported (standard Komari probe)", () => {
    expect(
      cycleTrafficFromLatest({
        net_total_up: 1048576,
        net_total_down: 2097152,
      }),
    ).toEqual({ up: null, down: null });
  });

  it("returns null when quality.traffic_cycle is not ok", () => {
    expect(
      cycleTrafficFromLatest({
        quality: { traffic_cycle: "unknown" },
        traffic_up: 1048576,
        traffic_down: 2097152,
      }),
    ).toEqual({ up: null, down: null });
  });
});

describe("trafficLedgerFromLatest (Komari 1.7.0)", () => {
  it("parses traffic_cycle_mode, timestamps, and calibration flag", () => {
    const start = "2026-12-01T00:00:00Z";
    const end = "2027-01-01T00:00:00Z";
    expect(
      trafficLedgerFromLatest({
        traffic_cycle_mode: "monthly",
        traffic_cycle_start: start,
        traffic_cycle_end: end,
        traffic_calibrated: true,
      }),
    ).toEqual({
      mode: "monthly",
      cycleStart: Date.parse(start),
      cycleEnd: Date.parse(end),
      calibrated: true,
    });
  });

  it("ignores unknown modes and returns defaults on legacy Komari payloads", () => {
    expect(
      trafficLedgerFromLatest({
        net_total_up: 1000,
        traffic_cycle_mode: "unknown_future_mode",
      }),
    ).toEqual({
      mode: null,
      cycleStart: null,
      cycleEnd: null,
      calibrated: false,
    });
  });

  it("permits zero totals only for online server-managed / calibrated / rolled-over ledgers", () => {
    const monthly = { mode: "monthly" as const, cycleStart: 1000, cycleEnd: 2000, calibrated: false };
    const agent = { mode: "agent" as const, cycleStart: null, cycleEnd: null, calibrated: false };
    const calibratedAgent = { mode: "agent" as const, cycleStart: null, cycleEnd: null, calibrated: true };

    expect(shouldAllowZeroTrafficTotal({ trafficCycleStart: 1000 }, true, monthly)).toBe(true);
    expect(shouldAllowZeroTrafficTotal({ trafficCycleStart: 1000 }, false, monthly)).toBe(false);
    expect(shouldAllowZeroTrafficTotal({ trafficCycleStart: null }, true, agent)).toBe(false);
    expect(shouldAllowZeroTrafficTotal({ trafficCycleStart: null }, true, calibratedAgent)).toBe(true);
  });
});
