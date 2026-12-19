import { describe, expect, it } from "vitest";
import {
  resolveTouchBucketIndex,
  TOUCH_BUCKET_HOLD_MS,
} from "@/components/node/touchBucketPick";

describe("touchBucketPick", () => {
  it("maps clientX uniformly across the bar strip", () => {
    const rect = { left: 100, width: 180 };
    expect(resolveTouchBucketIndex(100, rect, 30)).toBe(0);
    expect(resolveTouchBucketIndex(100 + 6 * 15 + 3, rect, 30)).toBe(15);
    expect(resolveTouchBucketIndex(100 + 179, rect, 30)).toBe(29);
  });

  it("clamps out-of-bounds clientX to the nearest edge bar", () => {
    const rect = { left: 100, width: 180 };
    expect(resolveTouchBucketIndex(80, rect, 30)).toBe(0);
    expect(resolveTouchBucketIndex(400, rect, 30)).toBe(29);
  });

  it("returns null when strip is empty or zero-width", () => {
    expect(resolveTouchBucketIndex(150, { left: 100, width: 180 }, 0)).toBeNull();
    expect(resolveTouchBucketIndex(150, { left: 0, width: 0 }, 30)).toBeNull();
  });

  it("holds touch tooltip long enough to read", () => {
    expect(TOUCH_BUCKET_HOLD_MS).toBeGreaterThanOrEqual(1_500);
    expect(TOUCH_BUCKET_HOLD_MS).toBeLessThanOrEqual(5_000);
  });
});
