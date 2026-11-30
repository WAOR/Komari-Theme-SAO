import { describe, expect, it } from "vitest";
import {
  resolvePingChartPointValue,
  summarizePingRecords,
} from "@/components/instance/PingChart";
import type { PingRecord } from "@/types/komari";

function record(
  time: string,
  value: number,
  count: number,
  loss: number,
): PingRecord {
  return { task_id: 1, client: "node-a", time, value, count, loss };
}

describe("summarizePingRecords", () => {
  it("weights aggregate latency and loss by the represented sample counts", () => {
    const summary = summarizePingRecords([
      record("2026-01-01T00:00:00Z", 10, 10, 0),
      record("2026-01-01T00:01:00Z", 100, 2, 50),
      record("2026-01-01T00:02:00Z", -1, 5, 100),
    ]);

    expect(summary).toMatchObject({
      latest: 100,
      min: 10,
      max: 100,
      p50: 10,
      total: 17,
      lost: 6,
    });
    expect(summary.avg).toBeCloseTo(200 / 11, 8);
    expect(summary.p99).toBeCloseTo(91, 8);
    expect(summary.loss).toBeCloseTo((6 / 17) * 100, 8);
  });
});

describe("resolvePingChartPointValue", () => {
  it("breaks on timeouts and partial loss when connectNulls is off", () => {
    expect(
      resolvePingChartPointValue(
        { value: -1, loss: 100 },
        { connectNulls: false, breakOnPartialLoss: true },
      ),
    ).toBeNull();
    expect(
      resolvePingChartPointValue(
        { value: 180, loss: 25 },
        { connectNulls: false, breakOnPartialLoss: true },
      ),
    ).toBeNull();
    expect(
      resolvePingChartPointValue(
        { value: 180, loss: 25 },
        { connectNulls: true, breakOnPartialLoss: true },
      ),
    ).toBe(180);
    expect(
      resolvePingChartPointValue(
        { value: 180, loss: 2.1 },
        { connectNulls: false, breakOnPartialLoss: false },
      ),
    ).toBe(180);
  });
});
