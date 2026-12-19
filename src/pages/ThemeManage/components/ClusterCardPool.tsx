import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Globe,
  HelpCircle,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  PackagePlus,
  Palette,
  Plus,
  X,
} from "lucide-react";
import { InstancePanel } from "@/components/instance/InstancePanel";
import {
  CLUSTER_OVERVIEW_MODES,
  normalizeClusterFlipBackMode,
  type ClusterOverviewMode,
  type MatrixColorTheme,
} from "@/utils/themeSettings";
import type { ThemeDraft } from "../types";
import { WorldMapHelpModal } from "./WorldMapHelpModal";

export interface ClusterModeCardMeta {
  id: ClusterOverviewMode;
  label: string;
  shortLabel: string;
  desc: string;
  icon: typeof Layers;
}

export const CLUSTER_MODE_CARD_META: Record<ClusterOverviewMode, ClusterModeCardMeta> = {
  classic: {
    id: "classic",
    label: "SAO 趋势大盘",
    shortLabel: "趋势大盘",
    desc: "用平滑曲线实时展现整体在线率与上下行网络流速。",
    icon: Layers,
  },
  nodes: {
    id: "nodes",
    label: "SAO 方格矩阵",
    shortLabel: "方格矩阵",
    desc: "每台机器显示为一个方块，一眼看清哪台负载高或掉线。",
    icon: LayoutGrid,
  },
  "worldmap-dotted": {
    id: "worldmap-dotted",
    label: "SAO 点状地图",
    shortLabel: "点状地图",
    desc: "以正交圆点世界地图展示全球节点地理分布，悬停预览并支持点击筛选。",
    icon: Globe,
  },
  "worldmap-outline": {
    id: "worldmap-outline",
    label: "SAO 轮廓地图",
    shortLabel: "轮廓地图",
    desc: "以经典大陆海岸线世界地图展示全球节点地理分布，悬停预览并支持点击筛选。",
    icon: MapIcon,
  },
};

type DragPayload = {
  source: "front" | "back" | "pool";
  mode: ClusterOverviewMode;
};

function ClusterGlassCard({
  mode,
  palette,
  roleLabel,
  showRemove,
  onRemove,
  removeTitle,
  isMapTintEnabled,
  onToggleMapTint,
  onOpenMapHelp,
  draggable,
  isDragging,
  onDragStart,
  onDragEnd,
}: {
  mode: ClusterOverviewMode;
  palette: MatrixColorTheme;
  roleLabel?: string;
  showRemove?: boolean;
  onRemove?: () => void;
  removeTitle?: string;
  isMapTintEnabled?: boolean;
  onToggleMapTint?: () => void;
  onOpenMapHelp?: () => void;
  draggable?: boolean;
  isDragging?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
}) {
  const meta = CLUSTER_MODE_CARD_META[mode];
  const Icon = meta.icon;
  const isWorldMapCard = mode === "worldmap-dotted" || mode === "worldmap-outline";

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      data-palette={palette}
      className={`cluster-glass-card${isDragging ? " is-dragging" : ""}`}
    >
      <div className="cluster-glass-card-head">
        <div className="cluster-glass-card-title-wrap">
          <span className="cluster-glass-card-icon" aria-hidden="true">
            <Icon size={14} />
          </span>
          <span className="cluster-glass-card-title">{meta.label}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isWorldMapCard && onToggleMapTint && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMapTint();
              }}
              aria-pressed={Boolean(isMapTintEnabled)}
              className={`inline-flex items-center gap-1 h-5 px-2 rounded-full backdrop-blur-sm border text-[10px] font-semibold leading-none whitespace-nowrap shadow-xs transition-all cursor-pointer ${
                isMapTintEnabled
                  ? "border-(--accent-500)/55 bg-(--accent-500)/15 text-(--accent-500) hover:bg-(--accent-500)/22"
                  : "border-(--hairline) bg-(--bg-card)/80 text-(--text-muted) hover:text-(--accent-500) hover:border-(--accent-500)/50 hover:bg-(--accent-500)/10"
              }`}
              title={
                isMapTintEnabled
                  ? "当前：已开启地图主题染色，点击切回中性灰底图"
                  : "当前：中性灰底图（仅点亮城市随配色），点击开启地图主题染色"
              }
              aria-label={
                isMapTintEnabled ? "关闭地图主题染色" : "开启地图主题染色"
              }
            >
              <Palette size={10.5} />
              <span>{isMapTintEnabled ? "已染色" : "染色"}</span>
            </button>
          )}
          {isWorldMapCard && onOpenMapHelp && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenMapHelp();
              }}
              className="inline-flex items-center justify-center w-5 h-5 rounded-full backdrop-blur-sm border border-(--hairline) bg-(--bg-card)/85 text-(--text-muted) hover:text-(--accent-500) hover:border-(--accent-500)/50 hover:bg-(--accent-500)/10 shadow-xs transition-all cursor-pointer"
              title="查看城市精准定位说明与支持的国家/城市列表"
              aria-label="查看地图城市定位说明"
            >
              <HelpCircle size={11.5} />
            </button>
          )}
          {roleLabel && <span className="cluster-glass-role-tag">{roleLabel}</span>}
          {showRemove && onRemove && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              className="cluster-glass-remove-btn"
              title={removeTitle}
              aria-label={removeTitle}
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      <p className="cluster-glass-card-desc">{meta.desc}</p>
    </div>
  );
}

export function ClusterCardPool({
  draft,
  patch,
}: {
  draft: ThemeDraft;
  patch: <K extends keyof ThemeDraft>(key: K, value: ThemeDraft[K]) => void;
}) {
  const palette: MatrixColorTheme = draft.matrixColorTheme ?? "aurora";
  const frontMode: ClusterOverviewMode = draft.clusterOverviewMode ?? "nodes";
  const isFlipEnabled = draft.enableClusterFlip ?? true;
  const tintedMapModes = useMemo<("dotted" | "outline")[]>(
    () =>
      Array.isArray(draft.worldMapTintedModes)
        ? draft.worldMapTintedModes
        : draft.enableWorldMapTint
          ? ["dotted", "outline"]
          : [],
    [draft.enableWorldMapTint, draft.worldMapTintedModes],
  );
  const isModeTintEnabled = useCallback(
    (mode: ClusterOverviewMode) => {
      if (mode === "worldmap-dotted") return tintedMapModes.includes("dotted");
      if (mode === "worldmap-outline") return tintedMapModes.includes("outline");
      return false;
    },
    [tintedMapModes],
  );
  const toggleModeTint = useCallback(
    (mode: ClusterOverviewMode) => {
      const style: "dotted" | "outline" = mode === "worldmap-outline" ? "outline" : "dotted";
      const next: ("dotted" | "outline")[] = tintedMapModes.includes(style)
        ? tintedMapModes.filter((m) => m !== style)
        : [...tintedMapModes, style];
      patch("worldMapTintedModes", next);
      patch("enableWorldMapTint", next.length > 0);
    },
    [patch, tintedMapModes],
  );
  const backMode: ClusterOverviewMode | null = isFlipEnabled
    ? normalizeClusterFlipBackMode(draft.clusterFlipBackMode, frontMode)
    : null;

  const activeSet = useMemo(() => {
    const set = new Set<ClusterOverviewMode>([frontMode]);
    if (backMode) set.add(backMode);
    return set;
  }, [frontMode, backMode]);

  const [poolOrder, setPoolOrder] = useState<ClusterOverviewMode[]>(() =>
    CLUSTER_OVERVIEW_MODES.filter((id) => !activeSet.has(id)),
  );

  useEffect(() => {
    setPoolOrder((prev) => {
      const kept = prev.filter((id) => !activeSet.has(id));
      const seen = new Set(kept);
      for (const id of CLUSTER_OVERVIEW_MODES) {
        if (!activeSet.has(id) && !seen.has(id)) {
          kept.push(id);
          seen.add(id);
        }
      }
      if (kept.length === prev.length && kept.every((id, i) => id === prev[i])) {
        return prev;
      }
      return kept;
    });
  }, [activeSet]);

  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<"front" | "back" | "pool" | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<"front" | "back" | null>(null);
  const [isMapHelpOpen, setIsMapHelpOpen] = useState(false);

  const syncWorldMapStyle = useCallback(
    (nextFront: ClusterOverviewMode, nextBack: ClusterOverviewMode | null) => {
      const firstMap =
        nextFront === "worldmap-outline" || nextFront === "worldmap-dotted"
          ? nextFront
          : nextBack === "worldmap-outline" || nextBack === "worldmap-dotted"
            ? nextBack
            : null;
      if (firstMap) {
        patch("worldMapStyle", firstMap === "worldmap-outline" ? "outline" : "dotted");
      }
    },
    [patch],
  );

  const assignFront = useCallback(
    (mode: ClusterOverviewMode) => {
      if (mode === frontMode) return;
      if (mode === backMode) {
        patch("clusterOverviewMode", mode);
        patch("clusterFlipBackMode", frontMode);
        syncWorldMapStyle(mode, frontMode);
      } else {
        const oldFront = frontMode;
        patch("clusterOverviewMode", mode);
        syncWorldMapStyle(mode, backMode);
        setPoolOrder((prev) => {
          const next = [...prev];
          const idx = next.indexOf(mode);
          if (idx !== -1) next[idx] = oldFront;
          else next.push(oldFront);
          return next;
        });
      }
      setSelectedSlot(null);
    },
    [backMode, frontMode, patch, syncWorldMapStyle],
  );

  const assignBack = useCallback(
    (mode: ClusterOverviewMode) => {
      if (mode === backMode) return;
      if (mode === frontMode) {
        if (!backMode) return;
        patch("clusterOverviewMode", backMode);
        patch("clusterFlipBackMode", frontMode);
        syncWorldMapStyle(backMode, frontMode);
      } else {
        const oldBack = backMode;
        patch("enableClusterFlip", true);
        patch("clusterFlipBackMode", mode);
        syncWorldMapStyle(frontMode, mode);
        setPoolOrder((prev) => {
          const next = [...prev];
          const idx = next.indexOf(mode);
          if (oldBack) {
            if (idx !== -1) next[idx] = oldBack;
            else next.push(oldBack);
          } else if (idx !== -1) {
            next.splice(idx, 1);
          }
          return next;
        });
      }
      setSelectedSlot(null);
    },
    [backMode, frontMode, patch, syncWorldMapStyle],
  );

  const removeBack = useCallback(() => {
    if (!backMode) return;
    const oldBack = backMode;
    patch("enableClusterFlip", false);
    setPoolOrder((prev) => (prev.includes(oldBack) ? prev : [...prev, oldBack]));
    setSelectedSlot(null);
  }, [backMode, patch]);

  // 防呆补位：移出正面时，背面卡片自动补位为正面并关闭 3D 翻转，杜绝空正面
  const removeFront = useCallback(() => {
    if (!backMode) return;
    const oldFront = frontMode;
    patch("clusterOverviewMode", backMode);
    patch("enableClusterFlip", false);
    syncWorldMapStyle(backMode, null);
    setPoolOrder((prev) => (prev.includes(oldFront) ? prev : [...prev, oldFront]));
    setSelectedSlot(null);
  }, [backMode, frontMode, patch, syncWorldMapStyle]);

  const swapFaces = useCallback(() => {
    if (!backMode) return;
    patch("clusterOverviewMode", backMode);
    patch("clusterFlipBackMode", frontMode);
    syncWorldMapStyle(backMode, frontMode);
  }, [backMode, frontMode, patch, syncWorldMapStyle]);

  // 与上方 OverviewCardPool 一致的点击交互：先点一张选中，再点另一张直接正反面对调！
  const handleSlotClick = (slot: "front" | "back") => {
    if (selectedSlot === null) {
      setSelectedSlot(slot);
      return;
    }
    if (selectedSlot === slot) {
      setSelectedSlot(null);
      return;
    }
    // 选中了另一张展示槽位：如果双面都有卡则直接对调正反面；如果背面为空则切换选中到背面以便点选闲置卡放入
    if (backMode) {
      swapFaces();
      setSelectedSlot(null);
    } else {
      setSelectedSlot(slot);
    }
  };

  const frontMeta = CLUSTER_MODE_CARD_META[frontMode];
  const backMeta = backMode ? CLUSTER_MODE_CARD_META[backMode] : null;
  const selectedSlotLabel =
    selectedSlot === "front"
      ? frontMeta.shortLabel
      : selectedSlot === "back"
        ? backMeta
          ? backMeta.shortLabel
          : "背面"
        : "";

  return (
    <InstancePanel
      id="set-cluster-overview-mode"
      kicker="大盘"
      title="集群状态大盘"
      description="从下方闲置卡池拖动或点选卡片放入展示卡池；背面放入卡片即开启 3D 双面翻转，清空背面则单面展示。"
      aside={<Activity size={16} />}
      titleAction={
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-(--hairline) bg-(--bg-card) text-(--accent-500)">
          {backMeta
            ? `${frontMeta.shortLabel} ⇄ ${backMeta.shortLabel}`
            : `${frontMeta.shortLabel} · 单面`}
        </span>
      }
    >
      <div className="flex flex-col">
        {/* 1. 展示卡池（与上方指标卡池 1:1 视觉与交互一致） */}
        <div className="rounded-xl border border-dashed border-(--hairline) bg-[color-mix(in_srgb,var(--surface-elev)_75%,var(--bg-card))] p-2 sm:p-3.5 mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5">
              <LayoutGrid size={13} className="text-(--text-muted)" />
              <span className="text-[11px] font-semibold text-(--text-secondary)">
                展示卡池
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-(--hairline) bg-(--bg-card) text-(--text-muted)">
                {backMode ? "2 槽 · 3D 翻转" : "1 槽 · 单面展示"}
              </span>
            </div>
            <span className="text-[10px] text-(--text-muted)">
              <span className="theme-manage-guide-mouse">拖拽调序，点击对调或更换</span>
              <span className="theme-manage-guide-touch">点两张卡对调，点闲置卡更换</span>
            </span>
          </div>

          {/* 选中态引导提示横幅（移动端零截断、一眼可读） */}
          {selectedSlot !== null && (
            <div className="mb-2.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-(--accent-500)/10 border border-(--accent-500)/30 flex items-center justify-between gap-2 shadow-xs transition-all animate-fade-in">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-[11px] leading-snug">
                <span className="inline-flex items-center justify-center h-4.5 px-2 text-[11px] font-medium rounded-full bg-(--accent-500) text-white shrink-0">
                  {selectedSlotLabel}
                </span>
                <span className="font-semibold text-(--accent-500) shrink-0">
                  已选中
                </span>
                <span className="text-(--text-secondary)">
                  {backMode
                    ? "点另一张对调，或点下方换入"
                    : selectedSlot === "back"
                      ? "点下方卡片放入背面"
                      : "点下方卡片替换正面"}
                </span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedSlot(null);
                }}
                className="p-1 rounded-md text-(--text-muted) hover:text-(--text-primary) hover:bg-(--accent-500)/20 transition-colors cursor-pointer shrink-0"
                title="取消选择"
                aria-label="取消选择"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-3">
            {/* 正面槽位 */}
            <div
              onDragOver={(e) => {
                if (dragging && dragging.mode !== frontMode) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverTarget !== "front") setDragOverTarget("front");
                }
              }}
              onDragLeave={() => {
                if (dragOverTarget === "front") setDragOverTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTarget(null);
                if (dragging) assignFront(dragging.mode);
                setDragging(null);
              }}
              onClick={() => handleSlotClick("front")}
              className={`group relative rounded-xl sm:rounded-2xl border sm:border-2 border-dashed p-1 sm:p-1.5 transition-all select-none cursor-pointer ${
                dragOverTarget === "front"
                  ? "border-(--accent-500) bg-(--accent-500)/15 scale-[1.01] shadow-lg ring-2 ring-(--accent-500)/40"
                  : selectedSlot === "front"
                    ? "border-(--accent-500) bg-(--accent-500)/10 ring-2 ring-(--accent-500)/50 shadow-md"
                    : "border-(--hairline) bg-(--surface-elev)/50 hover:border-(--accent-500)/45 hover:bg-(--surface-elev)/80"
              }`}
            >
              <ClusterGlassCard
                mode={frontMode}
                palette={palette}
                roleLabel="正面"
                showRemove={Boolean(backMode)}
                onRemove={removeFront}
                removeTitle="移出正面（背面将自动补位为正面并关闭翻转）"
                isMapTintEnabled={isModeTintEnabled(frontMode)}
                onToggleMapTint={() => toggleModeTint(frontMode)}
                onOpenMapHelp={() => setIsMapHelpOpen(true)}
                draggable={true}
                isDragging={dragging?.source === "front"}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", frontMode);
                  e.dataTransfer.effectAllowed = "move";
                  setDragging({ source: "front", mode: frontMode });
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setDragOverTarget(null);
                }}
              />
            </div>

            {/* 背面槽位（放入卡片即开启 3D 翻转，留空即关闭） */}
            <div
              onDragOver={(e) => {
                if (
                  dragging &&
                  dragging.mode !== backMode &&
                  !(dragging.source === "front" && !backMode)
                ) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverTarget !== "back") setDragOverTarget("back");
                }
              }}
              onDragLeave={() => {
                if (dragOverTarget === "back") setDragOverTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTarget(null);
                if (dragging) assignBack(dragging.mode);
                setDragging(null);
              }}
              onClick={() => handleSlotClick("back")}
              className={`group relative rounded-xl sm:rounded-2xl border sm:border-2 border-dashed p-1 sm:p-1.5 transition-all select-none cursor-pointer ${
                dragOverTarget === "back"
                  ? "border-(--accent-500) bg-(--accent-500)/15 scale-[1.01] shadow-lg ring-2 ring-(--accent-500)/40"
                  : selectedSlot === "back"
                    ? "border-(--accent-500) bg-(--accent-500)/10 ring-2 ring-(--accent-500)/50 shadow-md"
                    : "border-(--hairline) bg-(--surface-elev)/50 hover:border-(--accent-500)/45 hover:bg-(--surface-elev)/80"
              }`}
            >
              {backMode ? (
                <ClusterGlassCard
                  mode={backMode}
                  palette={palette}
                  roleLabel="背面"
                  showRemove={true}
                  onRemove={removeBack}
                  removeTitle="移出背面卡片并关闭 3D 双面翻转"
                  isMapTintEnabled={isModeTintEnabled(backMode)}
                  onToggleMapTint={() => toggleModeTint(backMode)}
                  onOpenMapHelp={() => setIsMapHelpOpen(true)}
                  draggable={true}
                  isDragging={dragging?.source === "back"}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", backMode);
                    e.dataTransfer.effectAllowed = "move";
                    setDragging({ source: "back", mode: backMode });
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setDragOverTarget(null);
                  }}
                />
              ) : (
                <div className="cluster-glass-empty">
                  <span className="cluster-glass-empty-icon" aria-hidden="true">
                    <Plus size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-(--text-primary)">
                      {dragOverTarget === "back"
                        ? "松手放入背面，开启 3D 翻转"
                        : "背面空槽 · 拖入开启 3D 翻转"}
                    </div>
                    <div className="text-[11px] text-(--text-muted) mt-0.5">
                      {selectedSlot === "back"
                        ? "直接点击下方备选卡即可放入"
                        : "不放卡片则首页固定单面展示"}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. 闲置卡池（与上方指标卡池闲置区 1:1 统一） */}
        <div
          onDragOver={(e) => {
            if (
              dragging &&
              (dragging.source === "back" || (dragging.source === "front" && backMode !== null))
            ) {
              e.preventDefault();
              if (dragOverTarget !== "pool") setDragOverTarget("pool");
            }
          }}
          onDragLeave={() => {
            if (dragOverTarget === "pool") setDragOverTarget(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragging?.source === "back") removeBack();
            else if (dragging?.source === "front" && backMode) removeFront();
            setDragging(null);
            setDragOverTarget(null);
          }}
          className={`rounded-xl border border-dashed p-2 sm:p-3.5 transition-all ${
            dragOverTarget === "pool"
              ? "border-(--accent-500) bg-(--accent-500)/10 ring-2 ring-(--accent-500)/30"
              : "border-(--hairline) bg-[color-mix(in_srgb,var(--surface-elev)_75%,var(--bg-card))]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5">
              <PackagePlus size={13} className="text-(--text-muted)" />
              <span className="text-[11px] font-semibold text-(--text-secondary)">
                闲置卡池
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-(--hairline) bg-(--bg-card) text-(--text-muted)">
                {poolOrder.length} 张可用
              </span>
            </div>
            <span className="text-[10px] text-(--text-muted)">
              {dragOverTarget === "pool" ? (
                <span className="text-(--accent-500) font-medium">
                  松手移回闲置卡池（关闭 3D 翻转）
                </span>
              ) : selectedSlot !== null ? (
                <span className="text-(--accent-500) font-medium">
                  点卡片换入「{selectedSlotLabel}」
                </span>
              ) : (
                <>
                  <span className="theme-manage-guide-mouse">拖入上方或点击换入</span>
                  <span className="theme-manage-guide-touch">点上方卡片后点此换入</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 sm:gap-2.5">
            {poolOrder.map((mode) => {
              const isBeingDragged = dragging?.source === "pool" && dragging.mode === mode;
              return (
                <div
                  key={mode}
                  onClick={() => {
                    if (selectedSlot === "front") {
                      assignFront(mode);
                    } else if (selectedSlot === "back") {
                      assignBack(mode);
                    } else if (!backMode) {
                      assignBack(mode);
                    }
                  }}
                  className={`rounded-xl transition-all select-none ${
                    selectedSlot !== null
                      ? "ring-2 ring-(--accent-500)/55 shadow-sm cursor-pointer hover:ring-(--accent-500)"
                      : !backMode
                        ? "cursor-pointer opacity-95 hover:opacity-100"
                        : "opacity-92 hover:opacity-100"
                  }`}
                  title={
                    selectedSlot !== null
                      ? `点击换入「${selectedSlotLabel}」`
                      : !backMode
                        ? "拖拽到上方槽位，或点击直接放入背面开启翻转"
                        : "按住拖拽至上方槽位进行替换"
                  }
                >
                  <ClusterGlassCard
                    mode={mode}
                    palette={palette}
                    isMapTintEnabled={isModeTintEnabled(mode)}
                    onToggleMapTint={() => toggleModeTint(mode)}
                    onOpenMapHelp={() => setIsMapHelpOpen(true)}
                    draggable={true}
                    isDragging={isBeingDragged}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", mode);
                      e.dataTransfer.effectAllowed = "move";
                      setDragging({ source: "pool", mode });
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setDragOverTarget(null);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <WorldMapHelpModal
        isOpen={isMapHelpOpen}
        onClose={() => setIsMapHelpOpen(false)}
      />
    </InstancePanel>
  );
}
