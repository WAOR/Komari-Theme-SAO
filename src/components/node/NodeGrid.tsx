import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Server,
  Sparkles,
} from "lucide-react";
import { Flag } from "@/components/ui/Flag";
import { TiltedCard } from "@/components/ui/TiltedCard";
import { OverviewStatCard } from "./OverviewStatCard";
import { FloatingAssetButton } from "@/components/cost/FloatingAssetButton";
import { useAuth } from "@/hooks/useAuth";
import {
  useAllNodeMeta,
  useHomeNodeSummaries,
  useNodeOnlineSummaries,
  useNodeStoreStatus,
} from "@/hooks/useNode";
import { useHomepagePingOverview, useAllPingOverview } from "@/hooks/usePingOverview";
import { calculateCarrierLoss, type CarrierLossSummary } from "@/utils/carrierLoss";
import {
  calculateYesterdayBestLeaderboard,
  getMemoryYesterdayBestNode,
  getMemoryYesterdayLeaderboard,
  calculateYesterdayAverageScore,
  getYesterdayBestDisplayCache,
  setYesterdayBestDisplayCache,
  clearYesterdayBestDisplayCache,
  getYesterdayLeaderboardCache,
  type YesterdayBestNodeResult,
  type YesterdayLeaderboardItem,
} from "@/utils/yesterdayBestNode";
import { sortNodesByWeight } from "@/pages/ThemeManage/components/CarrierLossConfigModal";
import { YesterdayBestLeaderboardModal } from "./YesterdayBestLeaderboardModal";
import { isHomepageMultiPingConfigured } from "@/utils/pingTasks";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { useViewMode } from "@/hooks/useViewMode";
import { usePriceVisibility } from "@/hooks/usePriceVisibility";
import { calculateCostSummary, getExchangeRates, readCachedExchangeRates } from "@/utils/cost";
import { useHiddenNodeUuids } from "@/hooks/useVisibleNodes";
import {
  getHomeGroupLabel,
  getHomeGroupOptions,
  getHomeRegionOptions,
  HOME_ALL_GROUP,
  HOME_ALL_REGION,
  sortHomeGroupOptions,
  type HomeRegionOption,
} from "@/utils/homeNodes";
import { getDisplayRegionCode } from "@/utils/geo";
import { useHomeSort } from "@/hooks/useHomeSort";
import { useHomeNodeOrder } from "@/hooks/useHomeNodeOrder";
import { useHourlyClock, useMinuteClock } from "@/hooks/useClock";
import { preloadAssetsPage } from "@/services/assetsPageLoader";
import {
  preloadTodayTrafficStats,
  TodayTrafficStatsProvider,
  useTodayTrafficStats,
} from "@/hooks/useTodayTrafficStats";
import type { HourlyTrafficBucket } from "@/utils/trafficStats";
import {
  getOverviewRating,
} from "@/utils/overviewRating";
import { CompactNodeCard } from "./CompactNodeCard";
import { MiniNodeCard } from "./MiniNodeCard";
import { NodeCard } from "./NodeCard";
import { OverviewTrafficChart } from "./OverviewTrafficChart";
import { ClusterHeatmap } from "./ClusterHeatmap";
import { ClusterWorldMap } from "./ClusterWorldMap";
import { NodeListView } from "./NodeListView";
import {
  normalizeOverviewCards,
  normalizeClusterFlipBackMode,
  isWorldMapClusterMode,
  type NodeViewMode,
  type ClusterOverviewMode,
  type MatrixColorTheme,
  type MatrixBootEffect,
} from "@/utils/themeSettings";
import type { OverviewCardId, OverviewCardVisualMode, OverviewMicroVisualMode } from "@/types/komari";
import { getNodeMetricsSnapshot, type HomeNodeSummary } from "@/services/wsStore";
import { getRenewalReminders, type RenewalReminderSource } from "@/utils/renewalReminder";
import { DiaTextReveal } from "@/components/ui/DiaTextReveal";

// 卡片视图网格密度；列表档由独立组件布局。
const GRID_LAYOUT: Record<NodeViewMode, { className: string; minColumnWidth: number }> = {
  large: { className: "grid gap-4 xl:gap-5", minColumnWidth: 360 },
  compact: { className: "grid gap-3 xl:gap-4", minColumnWidth: 340 },
  mini: { className: "grid gap-3 xl:gap-3.5", minColumnWidth: 260 },
  // 占位以满足 Record 穷尽。
  list: { className: "", minColumnWidth: 0 },
};

type MiniGridStyle = CSSProperties & { "--mini-card-min-width": string };

// 标准 UUID 不含逗号，可安全拼成稳定签名。
const UUID_KEY_SEPARATOR = ",";

type IdleCapableWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

interface HomeOverview {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  trafficUp: number;
  trafficDown: number;
  netUp: number;
  netDown: number;
  avgCpu: number;
  totalRamUsed: number;
  totalRamTotal: number;
  ramPct: number;
  totalDiskUsed: number;
  totalDiskTotal: number;
  diskPct: number;
  totalTcpConn: number;
  totalUdpConn: number;
  totalSwapUsed: number;
  totalSwapTotal: number;
  swapPct: number;
  avgLoad1: number;
  avgLoad5: number;
  avgLoad15: number;
  totalProcesses: number;
  totalCores: number;
  recentRebootNode: { name: string; seconds: number } | null;
  avgPing: number | null;
  avgLoss: number | null;
  carrierLoss?: CarrierLossSummary | null;
  yesterdayBest?: {
    nodeIndexText: string;
    nodeName: string;
    score: number;
    avgLatency: number;
    avgLoss: number;
  } | null;
}

function HomeBrand({ siteName }: { siteName: string }) {
  return (
    <header className="home-brand sr-only" aria-label="站点名称">
      <h1 className="home-brand-title" title={siteName}>
        {siteName}
      </h1>
    </header>
  );
}

function getTimeGreetingInfo(
  totalNodes: number,
  onlineNodes: number,
  offlineNodes: number,
  renewalCount: number,
): { greeting: string; subtitle: string } {
  const hour = new Date().getHours();
  let greeting = "早上好";
  if (hour >= 0 && hour < 5) greeting = "夜深了";
  else if (hour >= 5 && hour < 11) greeting = "早上好";
  else if (hour >= 11 && hour < 13) greeting = "中午好";
  else if (hour >= 13 && hour < 18) greeting = "下午好";
  else greeting = "晚上好";

  // 1. 存在离线异常时，精准贴合实际情况告警提示
  if (totalNodes > 0 && offlineNodes > 0) {
    if (onlineNodes === 0) {
      return {
        greeting,
        subtitle: "您的服务器已全部离线，请及时排查网络与连接状态。",
      };
    }
    return {
      greeting,
      subtitle: `检测到 ${offlineNodes} 台服务器处于离线状态，请及时排查处理。`,
    };
  }

  // 2. 暂未连接服务器
  if (totalNodes === 0) {
    return {
      greeting,
      subtitle: "暂未检测到在线服务器，等待节点客户端数据上报。",
    };
  }

  // 3. 临期提醒（无离线节点但有临近到期节点）
  if (renewalCount > 0) {
    return {
      greeting,
      subtitle: `当前有 ${renewalCount} 台服务器临近到期，请留意续费维护。`,
    };
  }

  // 4. 全员在线健康：按时段给出贴切且长度均衡的生产/工作问候
  if (hour >= 0 && hour < 5) {
    return {
      greeting,
      subtitle: "夜间全站服务器运行平稳，各项指标持续实时监控中。",
    };
  }
  if (hour >= 5 && hour < 11) {
    return {
      greeting,
      subtitle: "全站服务器运行健康，系统资源与网络指标持续监控中。",
    };
  }
  if (hour >= 11 && hour < 13) {
    return {
      greeting,
      subtitle: "当前所有服务器运行平稳，系统负载与核心指标持续采集中。",
    };
  }
  if (hour >= 13 && hour < 18) {
    return {
      greeting,
      subtitle: "所有服务器运行稳定，系统负载与网络吞吐持续监控中。",
    };
  }
  return {
    greeting,
    subtitle: "全站服务器运行良好，网络状态与系统负载数据持续采集中。",
  };
}

const HomeOverviewCards = memo(function HomeOverviewCards({
  overview,
  costSummary,
  costLoading,
  showOverviewRatings,
  showBandwidthRating,
  bandwidthRatingLabels,
  showTrafficDetailButton = true,
  showDetailButton,
  showAssetCard,
  renewalNodes,
  dense,
  onWarmTraffic,
  username,
  todayTrafficTotal,
  todayTrafficLoading,
  todayTrafficHourly,
  visibleNodes,
  nameByUuid,
  clusterOverviewMode = "nodes",
  enableClusterFlip = true,
  clusterFlipBackMode,
  worldMapTintedModes = [],
  selectedRegion,
  onSelectRegion,
  matrixColorTheme = "default",
  matrixMockFill = true,
  matrixBootAnimation = true,
  matrixBootEffect = "laser-scan",
  matrixCustomPattern = null,
  overviewCards,
  overviewCardOrder,
  overviewCardVisualMode = "visual",
  overviewMicroVisualMode = "dynamic",
  overviewStaticCards = [],
  costCurrency = "CNY",
  exchangeRates,
  onOpenLeaderboard,
}: {
  overview: HomeOverview;
  costSummary: { remainingCny: number; totalOriginalPriceCny?: number } | null;
  costLoading: boolean;
  dense: boolean;
  showOverviewRatings: boolean;
  showBandwidthRating: boolean;
  bandwidthRatingLabels: string;
  showTrafficDetailButton?: boolean;
  showDetailButton: boolean;
  showAssetCard: boolean;
  renewalNodes: RenewalReminderSource[];
  onWarmTraffic: () => void;
  onOpenLeaderboard?: () => void;
  username: string;
  todayTrafficTotal: number | null;
  todayTrafficLoading: boolean;
  todayTrafficHourly?: HourlyTrafficBucket[] | null;
  visibleNodes: HomeNodeSummary[];
  nameByUuid: Map<string, string>;
  clusterOverviewMode?: ClusterOverviewMode;
  enableClusterFlip?: boolean;
  clusterFlipBackMode?: ClusterOverviewMode;
  worldMapTintedModes?: ("dotted" | "outline")[];
  selectedRegion?: string;
  onSelectRegion?: (regionCode: string) => void;
  matrixColorTheme?: MatrixColorTheme;
  matrixMockFill?: boolean;
  matrixBootAnimation?: boolean;
  matrixBootEffect?: MatrixBootEffect;
  matrixCustomPattern?: number[] | null;
  overviewCards?: OverviewCardId[];
  overviewCardOrder?: OverviewCardId[];
  overviewCardVisualMode?: OverviewCardVisualMode;
  overviewMicroVisualMode?: OverviewMicroVisualMode;
  overviewStaticCards?: OverviewCardId[];
  costCurrency?: import("@/utils/cost").CostTargetCurrency;
  exchangeRates?: Record<string, number>;
}) {
  const { isPriceVisible } = usePriceVisibility();
  const onlinePct =
    overview.totalNodes > 0 ? (overview.onlineNodes / overview.totalNodes) * 100 : 0;
  const bandwidthRating =
    showOverviewRatings && showBandwidthRating
      ? getOverviewRating({
        kind: "bandwidth",
        value: overview.netUp + overview.netDown,
        customLabels: bandwidthRatingLabels,
      })
      : null;

  const isAllHealthy = overview.offlineNodes === 0 && overview.totalNodes > 0;

  const renewalReminders = getRenewalReminders(renewalNodes, Date.now(), {
    requireOnlineForExpired: true,
  });
  const renewalCount = renewalReminders.length;
  const greetingInfo = getTimeGreetingInfo(
    overview.totalNodes,
    overview.onlineNodes,
    overview.offlineNodes,
    renewalCount,
  );

  const [touchActiveCardId, setTouchActiveCardId] = useState<OverviewCardId | null>(null);
  const [isClusterFlipped, setIsClusterFlipped] = useState(false);

  const activeCardIds = useMemo(() => {
    return normalizeOverviewCards(overviewCards ?? overviewCardOrder);
  }, [overviewCards, overviewCardOrder]);

  const renderCard = (cardId: OverviewCardId) => {
    return (
      <OverviewStatCard
        key={cardId}
        cardId={cardId}
        overview={overview}
        todayTrafficTotal={todayTrafficTotal}
        todayTrafficLoading={todayTrafficLoading}
        todayTrafficHourly={todayTrafficHourly}
        showAssetCard={showAssetCard}
        isPriceVisible={isPriceVisible}
        costSummary={costSummary}
        costLoading={costLoading}
        costCurrency={costCurrency}
        exchangeRates={exchangeRates}
        showTrafficDetailButton={showTrafficDetailButton}
        showDetailButton={showDetailButton}
        renewalNodes={renewalNodes}
        onWarmTraffic={onWarmTraffic}
        onOpenLeaderboard={onOpenLeaderboard}
        isActive={touchActiveCardId === cardId}
        onClick={() => {
          setTouchActiveCardId(cardId);
        }}
        microVisualMode={
          overviewStaticCards?.includes(cardId)
            ? "static"
            : overviewMicroVisualMode
        }
      />
    );
  };

  const resolvedBackMode = normalizeClusterFlipBackMode(
    clusterFlipBackMode,
    clusterOverviewMode,
  );

  // 趋势大盘面（Classic 模式：在线百分比、节点块/进度条、实时流量趋势图）
  const renderClassicClusterFace = () => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            服务器在线率与实时网络吞吐
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      {/* 进度模块 1：服务器在线状态 */}
      <div className="mao-progress-section">
        <div className="mao-progress-section-header">
          <div className="flex items-baseline gap-1.5">
            <span className="mao-progress-big-num">{onlinePct.toFixed(0)}%</span>
            <span className="mao-progress-unit-label">在线率</span>
          </div>
          <div className="mao-progress-tag-box">
            <span className="mao-progress-tag-label">离线服务器</span>
            <span className="mao-progress-tag-val">{overview.offlineNodes} 台</span>
          </div>
        </div>
        {/* 节点展示：达到 51 台时切换为纯无缝一体化进度条，少于 51 台时呈现经典胶囊块 */}
        {overview.totalNodes >= 51 ? (
          <div
            className="mao-seamless-progress"
            role="progressbar"
            aria-valuenow={Math.round(onlinePct)}
            aria-valuemin={0}
            aria-valuemax={100}
            title={`在线: ${overview.onlineNodes} 台 (${onlinePct.toFixed(1)}%) · 离线: ${overview.offlineNodes} 台`}
          >
            <div
              className="mao-seamless-segment is-online"
              style={{ width: `${onlinePct}%` }}
            />
            {overview.offlineNodes > 0 && (
              <div
                className="mao-seamless-segment is-offline"
                style={{
                  width: `${(overview.offlineNodes / overview.totalNodes) * 100}%`,
                }}
              />
            )}
          </div>
        ) : (
          <div className="mao-node-blocks" role="presentation">
            {overview.totalNodes > 0 ? (
              Array.from({ length: overview.totalNodes }, (_, i) => {
                const isOnline = i < overview.onlineNodes;
                const isOffline = i >= overview.totalNodes - overview.offlineNodes;
                const statusClass = isOnline
                  ? "is-online"
                  : isOffline
                    ? "is-offline"
                    : "is-unknown";
                return (
                  <span
                    key={i}
                    className={`mao-node-block ${statusClass}`}
                    title={`服务器 ${i + 1}: ${isOnline ? "在线" : isOffline ? "离线" : "未知"}`}
                  />
                );
              })
            ) : (
              <span className="mao-node-block is-unknown" />
            )}
          </div>
        )}
        <div className="mao-progress-section-footer">
          <span>在线 {overview.onlineNodes} 台</span>
          <span>总计 {overview.totalNodes} 台</span>
        </div>
      </div>

      {/* 进度模块 2：实时动态网络曲线图 */}
      <OverviewTrafficChart
        netUp={overview.netUp}
        netDown={overview.netDown}
        colorTheme={matrixColorTheme}
      />
    </div>
  );

  // 方格矩阵面（Matrix 模式：全节点机架全景热力方格与动态动效）
  const renderMatrixClusterFace = () => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            全节点实时负载与机架全景
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      {/* 矩阵布局：整屏呈现服务器机架方格热力矩阵 */}
      <div className="mao-cluster-body-wrap">
        <div className="mao-cluster-pane">
          <ClusterHeatmap
            nodes={visibleNodes}
            nameByUuid={nameByUuid}
            onlinePct={onlinePct}
            onlineNodes={overview.onlineNodes}
            offlineNodes={overview.offlineNodes}
            totalNodes={overview.totalNodes}
            colorTheme={matrixColorTheme}
            mockFill={matrixMockFill}
            bootAnimation={matrixBootAnimation}
            bootEffect={matrixBootEffect}
            customPattern={matrixCustomPattern}
          />
        </div>
      </div>
    </div>
  );

  // 全球地图面（点状地图 worldmap-dotted / 轮廓地图 worldmap-outline）
  const renderWorldMapClusterFace = (mapStyle: "dotted" | "outline") => (
    <div
      className={`mao-progress-container${enableClusterFlip ? " is-flippable" : ""}`}
      data-palette={matrixColorTheme || "default"}
    >
      <div className="mao-progress-head">
        <div className="mao-progress-title-wrap">
          <h3 className="mao-progress-title">
            <Activity size={17} className="text-(--text-primary)" />
            <span>集群状态</span>
          </h3>
          <p className="mao-progress-subtitle">
            全球节点地理分布与在线状态
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className={`mao-status-pill ${isAllHealthy ? "is-healthy" : "is-warning"}`}>
            <span className="mao-status-dot" />
            {isAllHealthy ? "状态健康" : overview.totalNodes === 0 ? "未连接" : `存在离线 (${overview.offlineNodes})`}
          </span>
          {bandwidthRating && (
            <span
              className="overview-card-rating is-bandwidth-badge"
              data-rating-level={bandwidthRating.level}
              title={`全站实时带宽评级: ${bandwidthRating.label}`}
            >
              <span className="mao-status-dot" />
              {bandwidthRating.label}
            </span>
          )}
        </div>
      </div>

      <div className="mao-cluster-body-wrap">
        <div className="mao-cluster-pane">
          <ClusterWorldMap
            nodes={visibleNodes}
            nameByUuid={nameByUuid}
            onlinePct={onlinePct}
            onlineNodes={overview.onlineNodes}
            offlineNodes={overview.offlineNodes}
            totalNodes={overview.totalNodes}
            colorTheme={matrixColorTheme}
            mapStyle={mapStyle}
            enableTint={worldMapTintedModes.includes(mapStyle)}
            selectedRegion={selectedRegion}
            onSelectRegion={onSelectRegion}
          />
        </div>
      </div>
    </div>
  );

  const renderClusterFace = (faceMode: ClusterOverviewMode) => {
    if (faceMode === "nodes") return renderMatrixClusterFace();
    if (faceMode === "worldmap-dotted") return renderWorldMapClusterFace("dotted");
    if (faceMode === "worldmap-outline") return renderWorldMapClusterFace("outline");
    return renderClassicClusterFace();
  };

  return (
    <section
      className={`mao-dashboard-hero home-overview${dense ? " is-dense" : ""}`}
      aria-label="首页总览"
      data-palette={matrixColorTheme || "default"}
    >
      {/* 左侧主要区域：问候语 + 指标小卡片 */}
      <div className="mao-hero-main">
        <div className="mao-hero-header">
          <div className="mao-badge">
            <Sparkles size={12} className="text-(--text-primary)" />
            <span>监控总览</span>
          </div>
          <h1 className="mao-hero-greeting flex items-center gap-1.5 flex-wrap">
            <span>{greetingInfo.greeting}，</span>
            <DiaTextReveal text={username || "Guest"} />
          </h1>
          <p className="mao-hero-subtitle">
            {greetingInfo.subtitle}
          </p>
        </div>

        {/* 指标卡片网格（固定 6 槽位 3x2 布局） */}
        <div
          className="mao-stat-grid"
          data-visual-mode={overviewCardVisualMode || "adaptive"}
          data-palette={matrixColorTheme || "default"}
        >
          {activeCardIds.map((cardId) => renderCard(cardId))}
        </div>
      </div>

      {/* 右侧集群状态区域（点击空白处 3D 双面平滑翻转） */}
      <div className="mao-hero-side">
        <TiltedCard
          isFlipped={enableClusterFlip ? isClusterFlipped : false}
          onFlipChange={enableClusterFlip ? setIsClusterFlipped : undefined}
          className="mao-cluster-tilted-card"
          perspective={1300}
          backContent={
            enableClusterFlip ? renderClusterFace(resolvedBackMode) : undefined
          }
        >
          {renderClusterFace(clusterOverviewMode)}
        </TiltedCard>
      </div>
    </section>
  );
});

function GroupTabs({
  groups,
  selectedGroup,
  onSelectGroup,
}: {
  groups: string[];
  selectedGroup: string;
  onSelectGroup: (group: string) => void;
}) {
  return (
    <div className="home-group-tabs" role="group" aria-label="服务器分组">
      <button
        type="button"
        aria-pressed={selectedGroup === HOME_ALL_GROUP}
        data-active={selectedGroup === HOME_ALL_GROUP ? "true" : "false"}
        onClick={() => onSelectGroup(HOME_ALL_GROUP)}
      >
        全部
      </button>
      {groups.map((group) => (
        <button
          key={group}
          type="button"
          aria-pressed={selectedGroup === group}
          data-active={selectedGroup === group ? "true" : "false"}
          onClick={() => onSelectGroup(group)}
          title={group}
        >
          {group}
        </button>
      ))}
    </div>
  );
}

// 地区筛选栏: GPU 合成器硬件加速 (0% 主线程占用/零开屏卡顿) + 极速手势拖拽 + 物理惯性滑行 + 点选定格/再次点击即时恢复
const RegionTabs = memo(function RegionTabs({
  regions,
  selectedRegion,
  onSelectRegion,
}: {
  regions: HomeRegionOption[];
  selectedRegion: string;
  onSelectRegion: (region: string) => void;
}) {
  const barRef = useRef<HTMLElement>(null);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const singleSetRef = useRef<HTMLDivElement>(null);

  const [isOverflowing, setIsOverflowing] = useState(() => {
    if (typeof window !== "undefined") {
      if (window.innerWidth < 640) return regions.length > 4;
      return regions.length >= 6;
    }
    return regions.length >= 6;
  });

  const [isAnimated, setIsAnimated] = useState(true);

  const marqueeDuration = Math.max(16, regions.length * 3.2);

  const isDraggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartTrackXRef = useRef(0);
  const currentTrackXRef = useRef(0);
  const hasMovedRef = useRef(false);
  const pointerHistoryRef = useRef<Array<{ x: number; time: number }>>([]);
  const inertiaRafRef = useRef<number | null>(null);

  const hasSelected = selectedRegion !== HOME_ALL_REGION;

  const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

  // 1. 视口溢出检测
  useIsomorphicLayoutEffect(() => {
    const bar = barRef.current;
    const singleSet = singleSetRef.current;
    if (!bar || !singleSet) return;

    const updateDimensions = () => {
      const availableWidth = Math.min(bar.clientWidth, 540);
      const setWidth = singleSet.offsetWidth;
      const overflow = setWidth > availableWidth + 2;
      setIsOverflowing(overflow);
    };

    updateDimensions();

    const observer = new ResizeObserver(() => {
      updateDimensions();
    });

    observer.observe(bar);
    observer.observe(singleSet);

    return () => {
      observer.disconnect();
    };
  }, [regions]);

  // 清理惯性定时器
  useEffect(() => {
    return () => {
      if (inertiaRafRef.current) cancelAnimationFrame(inertiaRafRef.current);
    };
  }, []);

  // 循环映射算法：将任意正负物理坐标无缝折叠回 [-singleWidth, 0]，杜绝任何拖拽与滑行露白
  const getWrappedX = (rawX: number, singleWidth: number) => {
    if (singleWidth <= 0) return 0;
    let norm = rawX % singleWidth;
    if (norm > 0) norm -= singleWidth;
    return norm; // 恒定位于 [-singleWidth, 0]，正好对应首尾相连的两组连续镜像
  };

  // 恢复 CSS 硬件加速巡航（将当前物理位移精确映射为 animationDelay）
  const resumeMarqueeAtCurrentX = (trackX: number) => {
    const track = trackRef.current;
    const singleSet = singleSetRef.current;
    if (!track || !singleSet) return;

    const singleWidth = singleSet.offsetWidth || track.scrollWidth / 3;
    if (singleWidth <= 0) return;

    const normX = getWrappedX(trackX, singleWidth);
    let progress = (-normX) / singleWidth; // 0 到 1 之间的进度
    if (progress >= 1 || progress <= 0) progress = 0;
    const delay = -(progress * marqueeDuration);

    track.style.animationDelay = `${delay}s`;
    track.classList.add("is-animated");
    // 强制触发重排，让浏览器在当前帧立即解析并装载 CSS 动画
    void track.offsetWidth;
    // 动画已在当前帧就绪接管，此时安全清除 inline transform，杜绝 1 帧归零空白闪烁
    track.style.transform = "";
    setIsAnimated(true);
  };

  // 2. 手势拖拽与鼠标拖拽（绝不使用 setPointerCapture 拦截子元素，保证按钮点击 100% 触发）
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOverflowing) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    // 停止正在进行的惯性滑行
    if (inertiaRafRef.current) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }

    const track = trackRef.current;
    if (!track) return;

    const singleWidth = singleSetRef.current?.offsetWidth || track.scrollWidth / 3;

    // 精准截获当前动画运行到的亚像素物理坐标，并立即折叠至标准无缝区间
    const style = window.getComputedStyle(track);
    const matrix = new DOMMatrix(style.transform);
    const currentX = getWrappedX(matrix.m41, singleWidth);

    track.style.transform = `translate3d(${currentX}px, 0, 0)`;
    track.classList.remove("is-animated");
    void track.offsetWidth;
    setIsAnimated(false);

    isDraggingRef.current = true;
    hasMovedRef.current = false;
    dragStartXRef.current = e.clientX;
    dragStartTrackXRef.current = currentX;
    currentTrackXRef.current = currentX;
    pointerHistoryRef.current = [{ x: e.clientX, time: performance.now() }];

    const onPointerMoveWindow = (moveEvent: PointerEvent) => {
      if (!isDraggingRef.current || !trackRef.current) return;
      const deltaX = moveEvent.clientX - dragStartXRef.current;
      if (Math.abs(deltaX) > 4) {
        hasMovedRef.current = true;
      }

      const now = performance.now();
      const history = pointerHistoryRef.current;
      history.push({ x: moveEvent.clientX, time: now });
      if (history.length > 6) history.shift();

      const singleW = singleSetRef.current?.offsetWidth || trackRef.current.scrollWidth / 3;
      const rawX = dragStartTrackXRef.current + deltaX;
      const nextX = getWrappedX(rawX, singleW);
      currentTrackXRef.current = nextX;
      trackRef.current.style.transform = `translate3d(${nextX}px, 0, 0)`;
    };

    const onPointerUpWindow = () => {
      window.removeEventListener("pointermove", onPointerMoveWindow);
      window.removeEventListener("pointerup", onPointerUpWindow);
      window.removeEventListener("pointercancel", onPointerUpWindow);

      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;

      // 快速滑动惯性计算 (Inertia Fling)
      const now = performance.now();
      const history = pointerHistoryRef.current.filter((p) => now - p.time < 90);
      let velocity = 0;
      if (history.length >= 2) {
        const first = history[0];
        const last = history[history.length - 1];
        const dt = (last.time - first.time) / 1000;
        if (dt > 0.008) {
          velocity = (last.x - first.x) / dt; // px/s
        }
      }

      velocity = Math.max(-2000, Math.min(2000, velocity));

      // 若有明显甩动力度，启动阻尼惯性滑行
      if (Math.abs(velocity) > 80) {
        let currentPos = currentTrackXRef.current;
        let lastFrameTime = performance.now();

        const inertiaStep = (frameNow: number) => {
          const dt = Math.min((frameNow - lastFrameTime) / 1000, 0.033);
          lastFrameTime = frameNow;

          currentPos += velocity * dt;
          const singleW = singleSetRef.current?.offsetWidth || (trackRef.current ? trackRef.current.scrollWidth / 3 : 0);
          const wrappedPos = getWrappedX(currentPos, singleW);
          currentTrackXRef.current = wrappedPos;
          if (trackRef.current) {
            trackRef.current.style.transform = `translate3d(${wrappedPos}px, 0, 0)`;
          }

          velocity *= Math.pow(0.92, dt * 60);

          if (Math.abs(velocity) > 12) {
            inertiaRafRef.current = requestAnimationFrame(inertiaStep);
          } else {
            inertiaRafRef.current = null;
            // 惯性平息后：若未选中则无缝恢复 CSS 合成器巡航，若已选中则停泊在当前位置
            if (!hasSelected) {
              resumeMarqueeAtCurrentX(wrappedPos);
            }
          }
        };

        inertiaRafRef.current = requestAnimationFrame(inertiaStep);
      } else {
        // 未甩动：若未选中则恢复 CSS 巡航
        if (!hasSelected) {
          resumeMarqueeAtCurrentX(currentTrackXRef.current);
        }
      }

      // 50ms 后释放 hasMoved 状态，防止误触刚刚拖拽松手时的点击
      setTimeout(() => {
        hasMovedRef.current = false;
      }, 50);
    };

    window.addEventListener("pointermove", onPointerMoveWindow);
    window.addEventListener("pointerup", onPointerUpWindow);
    window.addEventListener("pointercancel", onPointerUpWindow);
  };

  // 3. 标签点击（防拖拽误触 + 点击选中定格 / 再次点击立即恢复流动）
  const handleChipClick = (code: string) => {
    if (hasMovedRef.current) return;

    const active = selectedRegion === code;
    const nextCode = active ? HOME_ALL_REGION : code;
    onSelectRegion(nextCode);

    // 如果从选中状态切换为取消选中（恢复全部节点），且当前未在动画中，立即恢复 CSS 漫游
    if (active && !isAnimated) {
      resumeMarqueeAtCurrentX(currentTrackXRef.current);
    }
  };

  const renderChip = (code: string, count: number, suffix: string, isClone = false) => {
    const active = selectedRegion === code;
    return (
      <button
        key={`${code}-${suffix}`}
        type="button"
        className="home-region-chip"
        data-active={active ? "true" : "false"}
        aria-pressed={active}
        tabIndex={isClone ? -1 : 0}
        aria-hidden={isClone ? "true" : undefined}
        onClick={() => handleChipClick(code)}
        onDragStart={(e) => e.preventDefault()}
        title={code}
      >
        <Flag region={code} size={14} />
        <span className="home-region-chip-code">{code}</span>
        <span className="home-region-chip-count">{count}</span>
      </button>
    );
  };

  const trackStyle: CSSProperties = {
    ...(isOverflowing ? ({ "--marquee-duration": `${marqueeDuration}s` } as CSSProperties) : {}),
    animationPlayState: hasSelected ? "paused" : "running",
  };

  return (
    <section ref={barRef} className="home-region-bar" aria-label="地区筛选">
      <div
        ref={capsuleRef}
        className="home-region-capsule"
        data-looping={isOverflowing ? "true" : "false"}
        onPointerDown={onPointerDown}
      >
        <div
          ref={trackRef}
          className={`home-region-track ${isOverflowing && isAnimated ? "is-animated" : ""}`}
          style={trackStyle}
          role="group"
        >
          <div className="home-region-set" ref={singleSetRef}>
            {regions.map(({ code, count }) => renderChip(code, count, "a"))}
          </div>
          {isOverflowing && (
            <>
              <div className="home-region-set" aria-hidden="true">
                {regions.map(({ code, count }) => renderChip(code, count, "b", true))}
              </div>
              <div className="home-region-set" aria-hidden="true">
                {regions.map(({ code, count }) => renderChip(code, count, "c", true))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
});

let hasMountedHomeCards = false;

export function NodeGrid() {
  const now = useHourlyClock();
  const queryClient = useQueryClient();
  const nodes = useHomeNodeSummaries();
  const nodeOnlineSummaries = useNodeOnlineSummaries();
  const allMeta = useAllNodeMeta();
  const { hydrated: storeHydrated, nodeInfoError } = useNodeStoreStatus();
  const { data: me } = useAuth();
  const { data: publicConfig } = usePublicConfig();
  const siteName = publicConfig?.sitename?.trim() || "节点概览";
  const themeSettings = useThemeSettings();
  const { mode } = useViewMode();
  const sort = useHomeSort();
  // enableHomeSort 控制访客能否改排序;关闭时无视 session 覆盖、直接用管理员默认序(默认仍是 weight)。
  const sortEnabled = themeSettings.isReady && themeSettings.enableHomeSort;
  const sortField = sortEnabled ? sort.field : themeSettings.homeSortField;
  const sortDirection = sortEnabled ? sort.direction : themeSettings.homeSortDirection;
  const [selectedGroup, setSelectedGroup] = useState(HOME_ALL_GROUP);
  const [selectedRegion, setSelectedRegion] = useState(HOME_ALL_REGION);
  useHomepagePingOverview(mode);

  // 仅首次打开首页时延后一帧挂载卡片。再次进入时，滚动恢复需要完整的页面高度。
  const [cardsReady, setCardsReady] = useState(hasMountedHomeCards);
  useEffect(() => {
    if (cardsReady) return;
    const raf = requestAnimationFrame(() => {
      hasMountedHomeCards = true;
      setCardsReady(true);
    });
    return () => cancelAnimationFrame(raf);
  }, [cardsReady]);

  // 摘要不含名称，先从完整 meta 解析主题隐藏列表，再统一过滤各类数据。
  const hiddenUuids = useHiddenNodeUuids();
  const visibleNodes = useMemo(
    () =>
      nodes.filter(
        (node) => (me?.logged_in === true || !node.hidden) && !hiddenUuids.has(node.uuid),
      ),
    [me?.logged_in, nodes, hiddenUuids],
  );
  // 资产统计与卡片使用同一可见性规则，避免泄露隐藏节点信息。
  const visibleMeta = useMemo(
    () =>
      allMeta.filter(
        (node) => (me?.logged_in === true || !node.hidden) && !hiddenUuids.has(node.uuid),
      ),
    [allMeta, me?.logged_in, hiddenUuids],
  );
  const renewalNodes = useMemo<RenewalReminderSource[]>(() => {
    const onlineByUuid = new Map(
      nodeOnlineSummaries.map((node) => [node.uuid, node.online]),
    );
    return visibleMeta.map((node) => ({
      ...node,
      online: onlineByUuid.get(node.uuid) ?? null,
    }));
  }, [nodeOnlineSummaries, visibleMeta]);
  const trafficUuids = useMemo(
    () => visibleMeta.map((node) => node.uuid),
    [visibleMeta],
  );
  const warmTrafficPage = useCallback(() => {
    void preloadTodayTrafficStats(queryClient, trafficUuids, Date.now());
  }, [queryClient, trafficUuids]);
  const todayTrafficClock = useMinuteClock();
  const todayTrafficQuery = useTodayTrafficStats(trafficUuids, todayTrafficClock, "summary");
  const latestTrafficTotal = useMemo(() => {
    if (!todayTrafficQuery.data) return null;
    return todayTrafficQuery.data.rows.reduce(
      (sum, row) => sum + row.trafficUp + row.trafficDown,
      0,
    );
  }, [todayTrafficQuery.data]);
  // 记忆锁定：一旦获取过有效数据，在用户未手动刷新页面的生命周期内永久记忆数值，
  // 避免切出 APP 重新激活或后台静默刷新时因短暂 pending 退化为朦胧骨架屏
  const lastTrafficTotalRef = useRef<number | null>(null);
  if (latestTrafficTotal !== null) {
    lastTrafficTotalRef.current = latestTrafficTotal;
  }
  const todayTrafficTotal = latestTrafficTotal ?? lastTrafficTotalRef.current;

  const lastHourlyRef = useRef<HourlyTrafficBucket[] | null>(null);
  if (todayTrafficQuery.data?.hourlyBuckets) {
    lastHourlyRef.current = todayTrafficQuery.data.hourlyBuckets;
  }
  const todayTrafficHourly = todayTrafficQuery.data?.hourlyBuckets ?? lastHourlyRef.current;
  const allPing = useAllPingOverview();
  const isMultiPingMode = Boolean(
    themeSettings.enableHomepageMultiPing &&
    isHomepageMultiPingConfigured(themeSettings.homepageMultiPingTaskIds)
  );

  const carrierLoss = useMemo(() => {
    let visibleUuids = visibleMeta.map((m) => m.uuid);
    const included = themeSettings.carrierLossIncludedNodes;
    if (included && included.length > 0) {
      const includedSet = new Set(included);
      visibleUuids = visibleUuids.filter((uuid) => {
        const meta = visibleMeta.find((m) => m.uuid === uuid);
        const name = meta?.name?.trim() || "";
        return includedSet.has(uuid) || (name && includedSet.has(name));
      });
    }
    return calculateCarrierLoss(
      allPing.multiLines,
      allPing.singleItems,
      visibleUuids.length > 0 ? visibleUuids : undefined,
      isMultiPingMode,
    );
  }, [
    allPing.multiLines,
    allPing.singleItems,
    visibleMeta,
    themeSettings.carrierLossIncludedNodes,
    isMultiPingMode,
  ]);

  const lastCarrierLossRef = useRef<CarrierLossSummary | null>(null);
  if (carrierLoss.hasAnyData) {
    lastCarrierLossRef.current = carrierLoss;
  }
  const effectiveCarrierLoss = carrierLoss.hasAnyData
    ? carrierLoss
    : (lastCarrierLossRef.current ?? carrierLoss);
  // 「名称」排序需要展示名(摘要无 name),从 meta 注入。
  const nameByUuid = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of visibleMeta) map.set(node.uuid, node.name?.trim() || node.uuid);
    return map;
  }, [visibleMeta]);

  // 严格按后台 weight 权重升序排列可见节点，确保卡片序号与设置弹窗及天梯榜严格一致
  const sortedVisibleMeta = useMemo(() => sortNodesByWeight(visibleMeta), [visibleMeta]);

  // 计算当前有效候选节点
  const yesterdayCandidateUuids = useMemo(() => {
    let candidateUuids = sortedVisibleMeta.map((m) => m.uuid);
    const included = themeSettings.yesterdayBestIncludedNodes;
    if (included && included.length > 0) {
      const includedSet = new Set(included);
      candidateUuids = candidateUuids.filter((uuid) => {
        const meta = sortedVisibleMeta.find((m) => m.uuid === uuid);
        const name = meta?.name?.trim() || "";
        return includedSet.has(uuid) || (name && includedSet.has(name));
      });
    }
    return candidateUuids;
  }, [sortedVisibleMeta, themeSettings.yesterdayBestIncludedNodes]);

  // 昨日最佳服务器：从后台批量轻量拉取昨天自然日测速数据并计算
  const yesterdayScope = themeSettings.yesterdayBestScope ?? "tri";

  const [yesterdayBestResult, setYesterdayBestResult] = useState<YesterdayBestNodeResult | null>(() => {
    const memory = getMemoryYesterdayBestNode(yesterdayCandidateUuids, yesterdayScope);
    return memory !== undefined ? memory : null;
  });

  const [yesterdayLeaderboard, setYesterdayLeaderboard] = useState<YesterdayLeaderboardItem[]>(() => {
    return getMemoryYesterdayLeaderboard(yesterdayCandidateUuids, yesterdayScope) ?? getYesterdayLeaderboardCache(yesterdayScope) ?? [];
  });
  const [isLeaderboardModalOpen, setIsLeaderboardModalOpen] = useState(false);

  useEffect(() => {
    if (!themeSettings.isReady) return;
    const isYesterdayCardEnabled = (themeSettings.overviewCards ?? []).includes("yesterdayBest");
    if (!isYesterdayCardEnabled) return;

    if (yesterdayCandidateUuids.length === 0) {
      setYesterdayBestResult(null);
      setYesterdayLeaderboard([]);
      clearYesterdayBestDisplayCache(yesterdayScope);
      return;
    }

    // 若内存已有当前候选集结果，直接复用避免闪烁
    const cachedBest = getMemoryYesterdayBestNode(yesterdayCandidateUuids, yesterdayScope);
    const cachedBoard = getMemoryYesterdayLeaderboard(yesterdayCandidateUuids, yesterdayScope);
    if (cachedBest !== undefined && cachedBoard !== undefined) {
      setYesterdayBestResult(cachedBest);
      setYesterdayLeaderboard(cachedBoard);
      return;
    }

    let active = true;
    calculateYesterdayBestLeaderboard(yesterdayCandidateUuids, { scope: yesterdayScope }).then((res) => {
      if (active) {
        setYesterdayBestResult(res.best);
        setYesterdayLeaderboard(res.leaderboard);
      }
    });

    return () => {
      active = false;
    };
  }, [
    themeSettings.isReady,
    themeSettings.overviewCards,
    yesterdayCandidateUuids,
    yesterdayScope,
  ]);

  // 将最佳或平均分映射为卡片展示数据
  const yesterdayDisplayMode = themeSettings.yesterdayBestDisplayMode ?? "best";

  const yesterdayBestDisplay = useMemo(() => {
    // 1. 集群平均分模式：计算所有合格/参评节点的综合平均分数
    if (yesterdayDisplayMode === "average") {
      const avgResult = calculateYesterdayAverageScore(yesterdayLeaderboard);
      if (avgResult) {
        const displayInfo = {
          nodeIndexText: "集群均分",
          nodeName: `${avgResult.nodeCount} 台参评`,
          score: avgResult.score,
          avgLatency: avgResult.avgLatency,
          avgLoss: avgResult.avgLoss,
          scope: yesterdayScope,
          mode: yesterdayDisplayMode,
          sampleCount: avgResult.nodeCount,
        };
        setYesterdayBestDisplayCache(displayInfo, yesterdayCandidateUuids, yesterdayScope);
        return displayInfo;
      }
    }

    // 2. 标杆最佳节点模式（默认）：展示第 1 名冠军机器
    if (!yesterdayBestResult) {
      // 首帧直接读取本地持久化展示缓存，校验候选集一致性，彻底消除开屏 200ms 的空白/占位符闪烁
      const cached = getYesterdayBestDisplayCache(yesterdayCandidateUuids, yesterdayScope);
      if (cached) return cached;
      return null;
    }
    const targetUuid = yesterdayBestResult.uuid;
    const targetIndex = sortedVisibleMeta.findIndex((n) => n.uuid === targetUuid);
    const nodeIndexText = targetIndex >= 0 ? `#${targetIndex + 1}` : "#--";
    const nodeName = nameByUuid.get(targetUuid) || yesterdayBestResult.name || targetUuid;

    const displayInfo = {
      nodeIndexText,
      nodeName,
      score: yesterdayBestResult.score,
      avgLatency: yesterdayBestResult.avgLatency,
      avgLoss: yesterdayBestResult.avgLoss,
      scope: yesterdayScope,
      mode: yesterdayDisplayMode,
    };
    setYesterdayBestDisplayCache(displayInfo, yesterdayCandidateUuids, yesterdayScope);
    return displayInfo;
  }, [
    yesterdayBestResult,
    yesterdayLeaderboard,
    yesterdayDisplayMode,
    sortedVisibleMeta,
    nameByUuid,
    yesterdayCandidateUuids,
    yesterdayScope,
  ]);

  const overview = useMemo<HomeOverview>(() => {
    let onlineNodes = 0;
    let offlineNodes = 0;
    let trafficUp = 0;
    let trafficDown = 0;
    let netUp = 0;
    let netDown = 0;
    let totalCpu = 0;
    let totalRamUsed = 0;
    let totalRamTotal = 0;
    let totalSwapUsed = 0;
    let totalSwapTotal = 0;
    let totalDiskUsed = 0;
    let totalDiskTotal = 0;
    let totalTcpConn = 0;
    let totalUdpConn = 0;
    let totalProcesses = 0;
    let totalLoad1 = 0;
    let totalLoad5 = 0;
    let totalLoad15 = 0;
    let totalCores = 0;

    for (const node of visibleNodes) {
      if (node.online === true) {
        onlineNodes += 1;
        totalCpu += node.cpuPct || 0;
        totalRamUsed += node.ramUsed || 0;
        totalSwapUsed += node.swapUsed || 0;
        totalDiskUsed += node.diskUsed || 0;
        totalTcpConn += node.connectionsTcp || 0;
        totalUdpConn += node.connectionsUdp || 0;
        totalProcesses += node.process || 0;
        totalLoad1 += node.load1 || 0;
        totalLoad5 += node.load5 || 0;
        totalLoad15 += node.load15 || 0;
      } else if (node.online === false) {
        offlineNodes += 1;
      }
      totalRamTotal += node.ramTotal || 0;
      totalSwapTotal += node.swapTotal || 0;
      totalDiskTotal += node.diskTotal || 0;
      trafficUp += node.trafficUp;
      trafficDown += node.trafficDown;
      netUp += node.netUp;
      netDown += node.netDown;
    }

    let minUptimeSeconds = Number.POSITIVE_INFINITY;
    let recentRebootNode: { name: string; seconds: number } | null = null;

    for (const meta of visibleMeta) {
      totalCores += meta.cpu_cores || 0;
      const metrics = getNodeMetricsSnapshot(meta.uuid);
      if (metrics && metrics.online === true && Number.isFinite(metrics.uptime) && metrics.uptime > 0) {
        if (metrics.uptime < minUptimeSeconds) {
          minUptimeSeconds = metrics.uptime;
          recentRebootNode = {
            name: meta.name?.trim() || meta.uuid,
            seconds: metrics.uptime,
          };
        }
      }
    }

    const avgCpu = onlineNodes > 0 ? totalCpu / onlineNodes : 0;
    const avgLoad1 = onlineNodes > 0 ? totalLoad1 / onlineNodes : 0;
    const avgLoad5 = onlineNodes > 0 ? totalLoad5 / onlineNodes : 0;
    const avgLoad15 = onlineNodes > 0 ? totalLoad15 / onlineNodes : 0;
    const ramPct = totalRamTotal > 0 ? (totalRamUsed / totalRamTotal) * 100 : 0;
    const swapPct = totalSwapTotal > 0 ? (totalSwapUsed / totalSwapTotal) * 100 : 0;
    const diskPct = totalDiskTotal > 0 ? (totalDiskUsed / totalDiskTotal) * 100 : 0;

    return {
      totalNodes: visibleNodes.length,
      onlineNodes,
      offlineNodes,
      trafficUp,
      trafficDown,
      netUp,
      netDown,
      avgCpu,
      totalRamUsed,
      totalRamTotal,
      ramPct,
      totalDiskUsed,
      totalDiskTotal,
      diskPct,
      totalTcpConn,
      totalUdpConn,
      totalSwapUsed,
      totalSwapTotal,
      swapPct,
      avgLoad1,
      avgLoad5,
      avgLoad15,
      totalProcesses,
      totalCores,
      recentRebootNode,
      avgPing: null,
      avgLoss: effectiveCarrierLoss.peakLoss,
      carrierLoss: effectiveCarrierLoss,
      yesterdayBestScope: yesterdayScope,
      yesterdayBest: yesterdayBestDisplay,
    };
  }, [visibleNodes, visibleMeta, effectiveCarrierLoss, yesterdayScope, yesterdayBestDisplay]);
  const showHomeOverview = themeSettings.isReady && themeSettings.showHomeOverview;
  const showTrafficPopover = themeSettings.isReady && themeSettings.showTodayTrafficPopover;
  const loggedIn = Boolean(me?.logged_in);
  const canAccessTraffic = loggedIn || themeSettings.showTrafficPageForGuests;
  const showTrafficDetailButton =
    (themeSettings.isReady ? themeSettings.showTrafficPageButton : true) && canAccessTraffic;
  const hasNodes = visibleMeta.length > 0;
  const canAccessAssets = loggedIn || themeSettings.showPriceForGuests;
  // 卡内入口与悬浮入口互斥，避免重复操作入口。
  const showAssetCard = showHomeOverview && hasNodes;
  const showCostDetailButton =
    showAssetCard && themeSettings.isReady && themeSettings.showCostSummary && canAccessAssets;
  const showCostFloatingButton =
    themeSettings.isReady &&
    themeSettings.showCostSummaryFloatingButton &&
    hasNodes &&
    canAccessAssets &&
    !showCostDetailButton;

  useEffect(() => {
    if (!showCostDetailButton && !showCostFloatingButton) return;

    const idleWindow = window as IdleCapableWindow;
    if (idleWindow.requestIdleCallback) {
      const handle = idleWindow.requestIdleCallback(preloadAssetsPage, { timeout: 6_000 });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }

    // Safari 等无 requestIdleCallback 的浏览器，在首页开屏动效完全就绪稳定后再低优先级预取。
    const handle = window.setTimeout(preloadAssetsPage, 6_000);
    return () => window.clearTimeout(handle);
  }, [showCostDetailButton, showCostFloatingButton]);

  // 资产入口存在时预热汇率，供概览、价格排序和资产页复用。
  const costNeeded = showAssetCard || showCostFloatingButton;
  const rateQuery = useQuery({
    queryKey: ["cost-rates", themeSettings.costRateApiUrl],
    queryFn: ({ signal }) => getExchangeRates(themeSettings.costRateApiUrl, { signal }),
    initialData: () => readCachedExchangeRates(themeSettings.costRateApiUrl, true) ?? undefined,
    staleTime: 60 * 60 * 1000,
    // 「价格」排序也要汇率换算月化价,即便没显示资产卡也得拉一次;但空列表无需拉。
    enabled: (costNeeded || sortField === "price") && hasNodes,
    retry: 1,
  });
  const costSummary = useMemo(
    () =>
      rateQuery.data
        ? calculateCostSummary(
          visibleMeta,
          themeSettings.costIgnoredNodes,
          rateQuery.data.rates,
          themeSettings.costPremiums,
          now,
        )
        : null,
    [now, visibleMeta, themeSettings.costIgnoredNodes, themeSettings.costPremiums, rateQuery.data],
  );
  // 「价格」排序键:月化价格(CNY);免费/忽略/汇率缺失的节点 null,排到默认序之后。
  const priceByUuid = useMemo(() => {
    const map = new Map<string, number | null>();
    if (costSummary) {
      for (const detail of costSummary.details) {
        map.set(detail.uuid, detail.counted ? detail.monthlyCny : null);
      }
    }
    return map;
  }, [costSummary]);
  const costLoading = costNeeded && rateQuery.isLoading;
  const groupOptions = useMemo(
    () =>
      sortHomeGroupOptions(
        getHomeGroupOptions(visibleNodes),
        themeSettings.isReady ? themeSettings.homeGroupOrder : [],
      ),
    [visibleNodes, themeSettings.homeGroupOrder, themeSettings.isReady],
  );
  const groupFilteredNodes = useMemo(
    () =>
      selectedGroup === HOME_ALL_GROUP
        ? visibleNodes
        : visibleNodes.filter((node) => getHomeGroupLabel(node.group) === selectedGroup),
    [visibleNodes, selectedGroup],
  );
  // 地区选项在分组筛选之后统计,让国旗计数反映当前分组内的分布。
  const regionOptions = useMemo(
    () => getHomeRegionOptions(groupFilteredNodes),
    [groupFilteredNodes],
  );
  const filteredNodes = useMemo(
    () =>
      selectedRegion === HOME_ALL_REGION
        ? groupFilteredNodes
        : groupFilteredNodes.filter((node) => getDisplayRegionCode(node.region) === selectedRegion),
    [groupFilteredNodes, selectedRegion],
  );
  // 排序在分组筛选之后。离线永远沉底(写死,见 homeSort);实时网速走防抖(键平滑+滞回+5s 重排)。
  const orderedNodes = useHomeNodeOrder({
    nodes: filteredNodes,
    field: sortField,
    direction: sortDirection,
    nameByUuid,
    priceByUuid,
  });

  useEffect(() => {
    if (selectedGroup !== HOME_ALL_GROUP && !groupOptions.includes(selectedGroup)) {
      setSelectedGroup(HOME_ALL_GROUP);
    }
  }, [groupOptions, selectedGroup]);

  // 选中的地区在当前分组里不存在了(切换分组/节点变化)就回到全部。
  useEffect(() => {
    if (
      selectedRegion !== HOME_ALL_REGION &&
      !regionOptions.some((option) => option.code === selectedRegion)
    ) {
      setSelectedRegion(HOME_ALL_REGION);
    }
  }, [regionOptions, selectedRegion]);

  // 地区栏与全球地图均未启用时,清掉可能残留的地区筛选,否则会留下一个不可见的过滤条件。
  const hasWorldMapCluster =
    themeSettings.showHomeOverview &&
    (isWorldMapClusterMode(themeSettings.clusterOverviewMode) ||
      (themeSettings.enableClusterFlip && isWorldMapClusterMode(themeSettings.clusterFlipBackMode)));
  useEffect(() => {
    if (!themeSettings.showRegionBar && !hasWorldMapCluster && selectedRegion !== HOME_ALL_REGION) {
      setSelectedRegion(HOME_ALL_REGION);
    }
  }, [themeSettings.showRegionBar, hasWorldMapCluster, selectedRegion]);

  useEffect(() => {
    if (!themeSettings.showGroupTabs && selectedGroup !== HOME_ALL_GROUP) {
      setSelectedGroup(HOME_ALL_GROUP);
    }
  }, [themeSettings.showGroupTabs, selectedGroup]);

  // 卡片列表只随 UUID 集合/顺序变化；卡片内部各自订阅实时数据。
  const uuidsKey = useMemo(
    () => orderedNodes.map((node) => node.uuid).join(UUID_KEY_SEPARATOR),
    [orderedNodes],
  );
  const orderedUuids = useMemo(
    () => (uuidsKey ? uuidsKey.split(UUID_KEY_SEPARATOR) : []),
    [uuidsKey],
  );
  // 列表档由下方 NodeListView 渲染,这里不必构造卡片元素。
  const cards = useMemo(
    () =>
      mode === "list"
        ? null
        : orderedUuids.map((uuid) => (
          <div key={uuid} className="min-w-0">
            {mode === "mini" ? (
              <MiniNodeCard
                uuid={uuid}
                showTodayTraffic={showTrafficPopover}
              />
            ) : mode === "compact" ? (
              <CompactNodeCard
                uuid={uuid}
                showTodayTraffic={showTrafficPopover}
              />
            ) : (
              <NodeCard
                uuid={uuid}
                showTodayTraffic={showTrafficPopover}
              />
            )}
          </div>
        )),
    [orderedUuids, mode, showTrafficPopover],
  );
  const showGroupTabs =
    themeSettings.isReady && themeSettings.showGroupTabs && groupOptions.length > 0;
  // 地区栏:只有一个地区时筛选无意义,>1 才显示。
  const showRegionBar =
    themeSettings.isReady && themeSettings.showRegionBar && regionOptions.length > 1;
  // 分组标签栏与卡片网格共用列定义，让标签栏左缘对齐首卡。
  const isMini = mode === "mini";
  const isList = mode === "list";
  const { className: gridClassName, minColumnWidth } = GRID_LAYOUT[mode];
  const gridWrapClassName = isMini ? `${gridClassName} node-grid-mini` : gridClassName;
  const gridStyle = isList
    ? undefined
    : isMini
      ? ({ "--mini-card-min-width": `${minColumnWidth}px` } as MiniGridStyle)
      : { gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minColumnWidth}px), 1fr))` };
  const gridElement = (
    <div className={gridWrapClassName} style={gridStyle}>
      {cardsReady ? cards : null}
    </div>
  );
  // 迷你与列表档的控件栏借用小卡列宽，避免跟随密集内容列而被压窄。
  const borrowControlsGrid = isMini || isList;
  const controlsWrapClassName = borrowControlsGrid
    ? "grid gap-3 home-controls-bar mb-4"
    : `${gridWrapClassName} home-controls-bar mb-4`;
  const controlsStyle = borrowControlsGrid
    ? {
      gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${GRID_LAYOUT.compact.minColumnWidth}px), 1fr))`,
    }
    : gridStyle;

  if (!themeSettings.isReady || !storeHydrated) {
    if (!nodeInfoError) return null;
    return (
      <div
        className="flex h-[40vh] flex-col items-center justify-center gap-2 text-(--text-tertiary)"
        aria-live="polite"
      >
        <span className="text-[14px]">节点数据暂时无法加载</span>
        <span className="text-[12px]">正在等待后端自动重试</span>
      </div>
    );
  }

  // 资产页悬浮入口 + 首页概览卡在「空节点」与正常两个分支里完全一致，提取一次复用。
  const homeHeader = (
    <>
      {showCostFloatingButton && <FloatingAssetButton />}
      <HomeBrand siteName={siteName} />
      {showHomeOverview && (
        <HomeOverviewCards
          overview={overview}
          dense={mode === "mini" || mode === "list"}
          showTrafficDetailButton={showTrafficDetailButton}
          showDetailButton={showCostDetailButton}
          showAssetCard={showAssetCard}
          renewalNodes={renewalNodes}
          costSummary={costSummary}
          costLoading={costLoading}
          showOverviewRatings={themeSettings.showOverviewRatings}
          showBandwidthRating={themeSettings.showBandwidthRating}
          bandwidthRatingLabels={themeSettings.bandwidthRatingLabels}
          onWarmTraffic={warmTrafficPage}
          username={me?.username || (me?.logged_in ? "Admin" : "Guest")}
          todayTrafficTotal={todayTrafficTotal}
          todayTrafficLoading={todayTrafficTotal === null && todayTrafficQuery.isPending}
          todayTrafficHourly={todayTrafficHourly}
          visibleNodes={visibleNodes}
          nameByUuid={nameByUuid}
          clusterOverviewMode={themeSettings.clusterOverviewMode}
          enableClusterFlip={themeSettings.enableClusterFlip}
          clusterFlipBackMode={themeSettings.clusterFlipBackMode}
          worldMapTintedModes={themeSettings.worldMapTintedModes}
          selectedRegion={selectedRegion}
          onSelectRegion={setSelectedRegion}
          matrixColorTheme={themeSettings.matrixColorTheme}
          matrixMockFill={themeSettings.matrixMockFill}
          matrixBootAnimation={themeSettings.matrixBootAnimation}
          matrixBootEffect={themeSettings.matrixBootEffect}
          matrixCustomPattern={themeSettings.matrixCustomPattern}
          overviewCards={themeSettings.overviewCards}
          overviewCardVisualMode={themeSettings.overviewCardVisualMode}
          overviewMicroVisualMode={themeSettings.overviewMicroVisualMode}
          overviewStaticCards={themeSettings.overviewStaticCards}
          costCurrency={themeSettings.costCurrency}
          exchangeRates={rateQuery.data?.rates}
          onOpenLeaderboard={() => setIsLeaderboardModalOpen(true)}
        />
      )}
    </>
  );

  if (visibleNodes.length === 0) {
    return (
      <>
        {homeHeader}
        <YesterdayBestLeaderboardModal
          isOpen={isLeaderboardModalOpen}
          onClose={() => setIsLeaderboardModalOpen(false)}
          leaderboard={yesterdayLeaderboard}
          allNodes={visibleMeta}
          candidateUuids={yesterdayCandidateUuids}
          scope={yesterdayScope}
          isMultiPingMode={isMultiPingMode}
          palette={themeSettings.matrixColorTheme || "default"}
        />
        <div className="flex h-[40vh] flex-col items-center justify-center gap-2 text-(--text-tertiary)">
          <span className="text-[15px]">尚未连接到任何节点</span>
          <span className="text-[12px]">等待后端推送或前往管理后台添加</span>
        </div>
      </>
    );
  }

  return (
    <>
      {homeHeader}
      <YesterdayBestLeaderboardModal
        isOpen={isLeaderboardModalOpen}
        onClose={() => setIsLeaderboardModalOpen(false)}
        leaderboard={yesterdayLeaderboard}
        allNodes={visibleMeta}
        candidateUuids={yesterdayCandidateUuids}
        scope={yesterdayScope}
        isMultiPingMode={isMultiPingMode}
        palette={themeSettings.matrixColorTheme || "default"}
      />
      <section
        className="mao-cluster-card"
        aria-label="服务器集群与监控列表"
        data-palette={themeSettings.matrixColorTheme || "default"}
      >
        {showHomeOverview && (
          <div className="mao-section-header">
            <div className="mao-section-top-row">
              <div className="mao-badge">
                <Server size={12} className="text-(--text-primary)" />
                <span>服务器集群</span>
              </div>
            </div>
            <div className="mao-section-title-wrap">
              <h2 className="mao-section-title">服务器矩阵与实时监控</h2>
              <p className="mao-section-sub">
                实时监控服务器负载、资源占用、网络吞吐与在线状态。
              </p>
            </div>
          </div>
        )}
        {showGroupTabs && (
          <div className={controlsWrapClassName} style={controlsStyle}>
            <GroupTabs
              groups={groupOptions}
              selectedGroup={selectedGroup}
              onSelectGroup={setSelectedGroup}
            />
          </div>
        )}
        {showRegionBar && (
          <RegionTabs
            regions={regionOptions}
            selectedRegion={selectedRegion}
            onSelectRegion={setSelectedRegion}
          />
        )}
        {isList ? (
          cardsReady ? <NodeListView uuids={orderedUuids} /> : null
        ) : showTrafficPopover ? (
          <TodayTrafficStatsProvider uuids={trafficUuids}>
            {gridElement}
          </TodayTrafficStatsProvider>
        ) : (
          gridElement
        )}
      </section>
    </>
  );
}
