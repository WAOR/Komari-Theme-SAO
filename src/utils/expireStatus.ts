import { getExpireDaysRemaining, LONG_TERM_EXPIRE_DAYS } from "@/utils/format";

export type ExpireSeverity = "unknown" | "normal" | "soon" | "urgent" | "expired";

/** 离散语义分级：>30 天（含长期）为正常中性态，8–30 天轻度提醒，≤7 天或已过期高优预警。 */
export function getExpireSeverity(
  iso: string | null | undefined,
  now = Date.now(),
): ExpireSeverity {
  const daysRemaining = getExpireDaysRemaining(iso, now);
  if (daysRemaining == null) return "unknown";
  if (daysRemaining > LONG_TERM_EXPIRE_DAYS || daysRemaining > 30) return "normal";
  if (daysRemaining > 7) return "soon";
  if (daysRemaining > 0) return "urgent";
  return "expired";
}

/** 映射到由主题 CSS 变量动态派生的语义文本色（零硬编码，亮/暗模式全主题满足 WCAG AA）。 */
export function getExpireTextColor(iso: string | null | undefined, now = Date.now()): string {
  switch (getExpireSeverity(iso, now)) {
    case "unknown":
      return "var(--text-tertiary)";
    case "normal":
      return "var(--text-primary)";
    case "soon":
      return "var(--card-tone-warning)";
    case "urgent":
    case "expired":
      return "var(--card-tone-danger)";
  }
}
