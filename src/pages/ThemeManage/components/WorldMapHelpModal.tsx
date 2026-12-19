import { useEffect, useMemo, useState } from "react";
import { Compass, MapPin, Search, Sparkles, X } from "lucide-react";
import { Flag } from "@/components/ui/Flag";
import {
  WORLD_MAP_CITY_GROUPS,
  WORLD_MAP_TOTAL_CITIES,
  WORLD_MAP_TOTAL_COUNTRIES,
} from "@/utils/worldMapData";

export interface WorldMapHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const NAMING_EXAMPLES = [
  { sample: "US-LAX-CN2", result: "洛杉矶" },
  { sample: "纽约 BWG", result: "纽约" },
  { sample: "上海阿里云", result: "上海" },
  { sample: "JP-OSA-01", result: "大阪" },
] as const;

export function WorldMapHelpModal({ isOpen, onClose }: WorldMapHelpModalProps) {
  const [keyword, setKeyword] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setKeyword("");
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const { multiCityGroups, singleCityGroups } = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const filtered = WORLD_MAP_CITY_GROUPS.map((group) => {
      if (!q) return group;
      const countryMatched =
        group.countryName.toLowerCase().includes(q) ||
        group.regionCode.toLowerCase().includes(q);
      if (countryMatched) return group;
      const matchedCities = group.cities.filter(
        (c) => c.city.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q),
      );
      return matchedCities.length > 0 ? { ...group, cities: matchedCities } : null;
    }).filter((g): g is (typeof WORLD_MAP_CITY_GROUPS)[number] => g !== null);

    return {
      multiCityGroups: filtered.filter((g) => g.cities.length > 1),
      singleCityGroups: filtered.filter((g) => g.cities.length === 1),
    };
  }, [keyword]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-xl max-h-[86vh] rounded-2xl border border-(--hairline) bg-(--bg-card) shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="worldmap-help-modal-title"
      >
        {/* 顶部标题栏 */}
        <div className="flex items-center justify-between gap-3 p-3.5 sm:p-4 border-b border-(--hairline) bg-(--surface-elev)/30 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-(--accent-500)/10 border border-(--accent-500)/20 flex items-center justify-center text-(--accent-500) shrink-0">
              <MapPin size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  id="worldmap-help-modal-title"
                  className="text-xs sm:text-sm font-semibold text-(--text-primary)"
                >
                  地图城市精准定位说明
                </h3>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-(--hairline) bg-(--bg-card) text-(--accent-500)">
                  {WORLD_MAP_TOTAL_CITIES} 城 · {WORLD_MAP_TOTAL_COUNTRIES} 国/地区
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-(--text-muted) mt-0.5 leading-snug">
                在节点名称中带上城市名或机场码，即可在同一国家内精准点亮不同城市
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-(--text-muted) hover:text-(--text-primary) hover:bg-(--surface-elev) transition-colors cursor-pointer shrink-0"
            title="关闭"
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        {/* 主体滚动区 */}
        <div className="p-3.5 sm:p-4 space-y-4 overflow-y-auto min-h-0">
          {/* 1. 核心原理：两步一眼看懂 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-(--accent-500)/25 bg-(--accent-500)/6 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-(--text-primary)">
                <Sparkles size={13} className="text-(--accent-500) shrink-0" />
                <span>① 名称含城市词 → 精准亮在城市</span>
              </div>
              <p className="text-[11px] text-(--text-secondary) mt-1 leading-relaxed">
                在服务器名称中写入<strong>中文城市名</strong>、<strong>英文名</strong>或<strong>机场三字码</strong>（不区分大小写），系统自动识别并点亮到具体城市。
              </p>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {NAMING_EXAMPLES.map((item) => (
                  <span
                    key={item.sample}
                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md border border-(--hairline) bg-(--bg-card) text-(--text-secondary)"
                  >
                    <code className="font-mono text-(--text-primary)">{item.sample}</code>
                    <span className="text-(--text-muted)">→</span>
                    <span className="font-semibold text-(--accent-500)">{item.result}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-(--hairline) bg-(--surface-elev)/45 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-(--text-primary)">
                <Compass size={13} className="text-(--text-muted) shrink-0" />
                <span>② 未写城市词 → 按归属地自动兜底</span>
              </div>
              <p className="text-[11px] text-(--text-secondary) mt-1 leading-relaxed">
                若节点名称不含城市（如 <code className="font-mono text-[10px] px-1 py-0.2 rounded bg-(--bg-card) border border-(--hairline)">美国-01</code>），则按归属地国家码亮在该国默认代表点（如 US → 美国中部、CN → 北京）。
              </p>
              <p className="text-[10px] text-(--text-muted) mt-2 leading-relaxed">
                注：会同步校验归属地国家码，避免跨国误匹配。
              </p>
            </div>
          </div>

          {/* 2. 支持的城市目录（带快捷筛选） */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-(--text-primary)">
                支持精准定位的国家与城市
              </div>
              <div className="relative w-full sm:w-52">
                <Search
                  size={12}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-(--text-muted) pointer-events-none"
                />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索国家、城市或机场码..."
                  className="w-full h-7 pl-7 pr-6 rounded-lg border border-(--hairline) bg-(--surface-elev)/50 text-[11px] text-(--text-primary) placeholder:text-(--text-muted) focus:outline-none focus:border-(--accent-500)"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-(--text-muted) hover:text-(--text-primary) cursor-pointer"
                    aria-label="清空搜索"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>

            {multiCityGroups.length === 0 && singleCityGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-(--hairline) py-6 text-center text-xs text-(--text-muted)">
                未匹配到「{keyword}」，但只要属于 56 个常见国家/地区仍会自动按归属地点亮
              </div>
            ) : (
              <>
                {/* 多城市大国优先展示 */}
                {multiCityGroups.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-(--text-muted)">
                      支持同国多城细分（{multiCityGroups.length} 个国家）
                    </div>
                    <div className="space-y-2">
                      {multiCityGroups.map((group) => (
                        <div
                          key={group.regionCode}
                          className="rounded-xl border border-(--hairline) bg-(--surface-elev)/35 p-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-1.5">
                              <Flag region={group.regionCode} size={14} />
                              <span className="text-xs font-semibold text-(--text-primary)">
                                {group.countryName}
                              </span>
                              <span className="text-[10px] font-mono text-(--text-muted)">
                                {group.regionCode}
                              </span>
                            </div>
                            <span className="text-[10px] font-medium px-1.5 py-0.2 rounded-full border border-(--hairline) bg-(--bg-card) text-(--text-muted)">
                              {group.cities.length} 城
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {group.cities.map((c) => (
                              <span
                                key={`${group.regionCode}-${c.city}`}
                                className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md border border-(--hairline) bg-(--bg-card) text-(--text-primary)"
                              >
                                <span>{c.city}</span>
                                <span className="text-[9.5px] font-mono text-(--text-muted)">
                                  {c.hint}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 其他单城/地区枢纽 */}
                {singleCityGroups.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-(--text-muted)">
                      其他热门机房国家/地区（{singleCityGroups.length} 个）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {singleCityGroups.map((group) => {
                        const c = group.cities[0];
                        return (
                          <span
                            key={group.regionCode}
                            className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-lg border border-(--hairline) bg-(--surface-elev)/40 text-(--text-primary)"
                          >
                            <Flag region={group.regionCode} size={12} />
                            <span>{c.city}</span>
                            <span className="text-[9.5px] font-mono text-(--text-muted)">
                              {c.hint}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* 底部栏 */}
        <div className="flex items-center justify-between gap-3 px-3.5 sm:px-4 py-2.5 border-t border-(--hairline) bg-(--surface-elev)/25 shrink-0">
          <span className="text-[10.5px] text-(--text-muted)">
            共内置 {WORLD_MAP_TOTAL_COUNTRIES} 个国家/地区兜底坐标，点状与轮廓地图通用
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-(--accent-500) text-white hover:brightness-108 transition-all cursor-pointer shrink-0"
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
