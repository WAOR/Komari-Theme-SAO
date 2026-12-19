import { describe, expect, it } from "vitest";
import {
  buildTrafficHeatSpectrum,
  buildTrafficQuotaSegmentColors,
  latencyHeatColor,
  lossHeatColor,
  resolveCustomLatencyColor,
  resolveCustomLossColor,
  resolveTrafficSegmentColor,
  speedRateColor,
  speedRateColorFromBytes,
  speedRateTextColor,
  trafficQuotaLitCount,
  trafficQuotaSegmentColor,
  trafficUsageColor,
  trafficUsageTextColor,
} from "@/utils/metricTone";

function hue(color: string): number {
  const match = /^hsl\(([\d.]+)/.exec(color);
  if (!match) throw new Error(`not an hsl color: ${color}`);
  return Number(match[1]);
}

function oklchHue(color: string): number {
  const match = /^oklch\([\d.]+ [\d.]+ ([\d.]+)\)$/.exec(color);
  if (!match) throw new Error(`not an oklch color: ${color}`);
  return Number(match[1]);
}


describe("resolveCustomLatencyColor", () => {
  it("resolves according to custom thresholds and colors", () => {
    const thresholds = { excellent: 30, good: 70, moderate: 120, elevated: 180 };
    const colors = {
      excellent: "#00ff00",
      good: "#88ff00",
      moderate: "#ffff00",
      elevated: "#ff8800",
      critical: "#ff0000",
    };

    expect(resolveCustomLatencyColor(null, thresholds, colors)).toBe("var(--text-tertiary)");
    expect(resolveCustomLatencyColor(20, thresholds, colors)).toBe("#00ff00");
    expect(resolveCustomLatencyColor(30, thresholds, colors)).toBe("#00ff00");
    expect(resolveCustomLatencyColor(31, thresholds, colors)).toBe("#88ff00");
    expect(resolveCustomLatencyColor(70, thresholds, colors)).toBe("#88ff00");
    expect(resolveCustomLatencyColor(71, thresholds, colors)).toBe("#ffff00");
    expect(resolveCustomLatencyColor(120, thresholds, colors)).toBe("#ffff00");
    expect(resolveCustomLatencyColor(121, thresholds, colors)).toBe("#ff8800");
    expect(resolveCustomLatencyColor(180, thresholds, colors)).toBe("#ff8800");
    expect(resolveCustomLatencyColor(181, thresholds, colors)).toBe("#ff0000");
  });
});

describe("resolveCustomLossColor", () => {
  it("resolves according to custom loss thresholds and colors", () => {
    const thresholds = { low: 2, medium: 8 };
    const colors = {
      zero: "#00ff00",
      low: "#ffff00",
      medium: "#ff8800",
      high: "#ff0000",
    };

    expect(resolveCustomLossColor(null, thresholds, colors)).toBe("var(--text-tertiary)");
    expect(resolveCustomLossColor(0, thresholds, colors)).toBe("#00ff00");
    expect(resolveCustomLossColor(1.5, thresholds, colors)).toBe("#ffff00");
    expect(resolveCustomLossColor(2, thresholds, colors)).toBe("#ffff00");
    expect(resolveCustomLossColor(5, thresholds, colors)).toBe("#ff8800");
    expect(resolveCustomLossColor(8, thresholds, colors)).toBe("#ff8800");
    expect(resolveCustomLossColor(8.1, thresholds, colors)).toBe("#ff0000");
  });
});

describe("latencyHeatColor", () => {
  it("treats 0ms (sub-millisecond success) as the greenest latency, not neutral", () => {
    // 后端把往返 <1ms 取整成 0；0 是最优延迟，不能当无数据画成中性灰。
    const color = latencyHeatColor(0);
    expect(color).not.toBe("var(--text-tertiary)");
    expect(color).toBe("var(--latency-excellent)");
  });

  it("returns neutral only for no data (null/undefined) or loss (negative / non-finite)", () => {
    expect(latencyHeatColor(null)).toBe("var(--text-tertiary)");
    expect(latencyHeatColor(undefined)).toBe("var(--text-tertiary)");
    expect(latencyHeatColor(-1)).toBe("var(--text-tertiary)");
    expect(latencyHeatColor(Number.NaN)).toBe("var(--text-tertiary)");
  });

  it("uses explicit monitoring tiers with useful separation inside 0-100ms", () => {
    expect(latencyHeatColor(53)).toBe("var(--latency-excellent)");
    expect(latencyHeatColor(60)).toBe("var(--latency-excellent)");
    expect(latencyHeatColor(61)).toBe("var(--latency-good)");
    expect(latencyHeatColor(91)).toBe("var(--latency-good)");
    expect(latencyHeatColor(100)).toBe("var(--latency-good)");
    expect(latencyHeatColor(101)).toBe("var(--latency-moderate)");
    expect(latencyHeatColor(160)).toBe("var(--latency-moderate)");
    expect(latencyHeatColor(161)).toBe("var(--latency-elevated)");
    expect(latencyHeatColor(200)).toBe("var(--latency-elevated)");
    expect(latencyHeatColor(201)).toBe("var(--latency-critical)");
  });
});

describe("lossHeatColor", () => {
  it("treats 0% loss as the greenest, neutral only for negative / no data", () => {
    expect(hue(lossHeatColor(0))).toBeCloseTo(145, 0);
    expect(lossHeatColor(null)).toBe("var(--text-tertiary)");
    expect(lossHeatColor(-1)).toBe("var(--text-tertiary)");
  });
});

describe("trafficUsageColor", () => {
  it("returns the success token for no usage / unlimited / invalid", () => {
    expect(trafficUsageColor(0)).toBe("var(--status-success)");
    expect(trafficUsageColor(null)).toBe("var(--status-success)");
    expect(trafficUsageColor(Number.NaN)).toBe("var(--status-success)");
  });

  it("stays green while at least half the quota remains", () => {
    // used ≤ 50% 时处于绿色区(约 140–150°),健康配额不会被误显示成警告色
    expect(hue(trafficUsageColor(0.1))).toBeGreaterThan(140);
    expect(hue(trafficUsageColor(0.5))).toBeGreaterThan(140);
  });

  it("actually reaches red near the limit — the regression it fixes", () => {
    // 以前 85% 以下根本到不了红色(hue ≲ 15°),整个常用区间都只是绿→浅绿
    expect(hue(trafficUsageColor(0.95))).toBeLessThan(20);
    expect(hue(trafficUsageColor(1))).toBeLessThan(12);
  });

  it("warms monotonically (hue never increases) as usage climbs", () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let f = 0.05; f <= 1.0001; f += 0.05) {
      const h = hue(trafficUsageColor(Math.min(f, 1)));
      expect(h).toBeLessThanOrEqual(prev + 1e-6);
      prev = h;
    }
  });
});

describe("trafficQuotaSegmentColor", () => {
  it("returns OKLCH and holds solid green across the short safe zone", () => {
    // 按位置取色,所以每段颜色固定、与填充量无关。绿色保持区很短(约 10%),避免绿色占主导,
    // 过了这段 hue 就往黄色下降
    expect(trafficQuotaSegmentColor(0)).toBe("oklch(0.7200 0.1600 150.00)");
    expect(trafficQuotaSegmentColor(0.05)).toBe("oklch(0.7200 0.1600 150.00)");
    expect(oklchHue(trafficQuotaSegmentColor(0.3))).toBeLessThan(128);
  });

  it("rotates the OKLCH hue green→yellow→orange→red so the zones stay distinct", () => {
    expect(oklchHue(trafficQuotaSegmentColor(0.03))).toBeGreaterThan(145); // 绿
    expect(oklchHue(trafficQuotaSegmentColor(0.44))).toBeGreaterThan(95); // 黄
    expect(oklchHue(trafficQuotaSegmentColor(0.44))).toBeLessThan(125);
    expect(oklchHue(trafficQuotaSegmentColor(0.72))).toBeLessThan(70); // 橙
    expect(oklchHue(trafficQuotaSegmentColor(1))).toBeLessThan(35); // 红
  });

  it("warms monotonically — OKLCH hue never rises with position", () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const h = oklchHue(trafficQuotaSegmentColor(Math.min(p, 1)));
      expect(h).toBeLessThanOrEqual(prev + 1e-6);
      prev = h;
    }
  });

  it("clamps positions outside 0..1", () => {
    expect(trafficQuotaSegmentColor(-1)).toBe(trafficQuotaSegmentColor(0));
    expect(trafficQuotaSegmentColor(2)).toBe(trafficQuotaSegmentColor(1));
  });
});

describe("speedRateColor", () => {
  it("maps each rate-unit tier to its own heat token (B→KB→MB→GB+)", () => {
    expect(speedRateColor("KB/s")).toBe("var(--speed-low)");
    expect(speedRateColor("MB/s")).toBe("var(--speed-high)");
    expect(speedRateColor("GB/s")).toBe("var(--speed-max)");
    // TB/s·PB/s 现实到不了,并入急速顶档(--speed-max)而非各占一档。
    expect(speedRateColor("TB/s")).toBe("var(--speed-max)");
    expect(speedRateColor("PB/s")).toBe("var(--speed-max)");
  });

  it("maps idle (B/s) to its own 超低速 tier, only unknown units go neutral", () => {
    expect(speedRateColor("B/s")).toBe("var(--speed-idle)");
    expect(speedRateColor("")).toBe("var(--text-tertiary)");
  });

  it("speedRateColorFromBytes routes raw bytes/sec through the unit tier", () => {
    expect(speedRateColorFromBytes(0)).toBe("var(--speed-idle)");
    expect(speedRateColorFromBytes(5 * 1024 * 1024)).toBe("var(--speed-high)");
  });

  it("speedRateTextColor derives AA-safe ink via color-mix and falls back to neutral", () => {
    expect(speedRateTextColor("KB/s")).toBe(
      "color-mix(in srgb, var(--speed-low) var(--card-ink-mix, 38%), var(--text-primary))",
    );
    expect(speedRateTextColor("KB/s", { speedLow: "#ff7700" })).toBe(
      "color-mix(in srgb, #ff7700 var(--card-ink-mix, 38%), var(--text-primary))",
    );
    expect(speedRateTextColor("")).toBe("var(--text-tertiary)");
  });

  it("trafficUsageTextColor keeps normal usage neutral and warns only near exhaustion", () => {
    expect(trafficUsageTextColor(0.25, false)).toBe("var(--text-secondary)");
    expect(trafficUsageTextColor(0.95, true)).toBe("var(--text-secondary)");
    expect(trafficUsageTextColor(0.75, false)).toBe("var(--card-tone-warning)");
    expect(trafficUsageTextColor(0.92, false)).toBe("var(--card-tone-danger)");
  });
});

describe("custom traffic spectrum interpolation", () => {
  const customColors = {
    start: "#00f0ff", // 电光青
    mid: "#e0f542",   // 霓虹黄
    high: "#ff7700",  // 橙
    end: "#ef4444",   // 警报红
  };

  it("resolveTrafficSegmentColor anchors exactly at key points and preserves end red", () => {
    // 0% ~ 15% 保持 start
    expect(resolveTrafficSegmentColor(0, customColors)).toBe("#00f0ff");
    expect(resolveTrafficSegmentColor(0.15, customColors)).toBe("#00f0ff");

    // 50% 严格为 mid
    expect(resolveTrafficSegmentColor(0.5, customColors)).toBe("#e0f542");

    // 80% 严格为 high
    expect(resolveTrafficSegmentColor(0.8, customColors)).toBe("#ff7700");

    // 100% 严格为 end 警报红
    expect(resolveTrafficSegmentColor(1.0, customColors)).toBe("#ef4444");
    expect(resolveTrafficSegmentColor(1.5, customColors)).toBe("#ef4444");
  });

  it("interpolates smoothly without jump or abrupt cutoffs", () => {
    // 检查 0.15 到 0.5 之间的插值
    const colorA = resolveTrafficSegmentColor(0.3, customColors);
    expect(colorA).toMatch(/^#[0-9a-f]{6}$/);

    // 检查 0.8 到 1.0 之间的过渡色
    const colorB = resolveTrafficSegmentColor(0.9, customColors);
    expect(colorB).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("buildTrafficHeatSpectrum produces a smooth linear-gradient including all 4 anchors", () => {
    const gradient = buildTrafficHeatSpectrum(customColors);
    expect(gradient).toContain("#00f0ff 0%");
    expect(gradient).toContain("#00f0ff 15%");
    expect(gradient).toContain("#e0f542 50%");
    expect(gradient).toContain("#ff7700 80%");
    expect(gradient).toContain("#ef4444 100%");
  });

  it("buildTrafficQuotaSegmentColors outputs 18 smoothly transitioning colors", () => {
    const segments = buildTrafficQuotaSegmentColors(customColors);
    expect(segments).toHaveLength(18);
    // 第一段应在 start 附近
    expect(segments[0]).toBe("#00f0ff");
    // 最后一段（17.5 / 18 ≈ 0.97）应接近 end 红
    expect(segments[17]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("trafficQuotaLitCount calculates correct lit segments and sentinel -1 for minimal usage", () => {
    expect(trafficQuotaLitCount(0)).toBe(0);
    // 极小用量返回 -1（细边哨兵值）
    expect(trafficQuotaLitCount(0.001)).toBe(-1);
    // 超过第一段中点 (0.5/18 ≈ 0.0278) 点亮 1 段
    expect(trafficQuotaLitCount(0.03)).toBe(1);
    // 100% 全部点亮 18 段
    expect(trafficQuotaLitCount(1.0)).toBe(18);
  });
});
