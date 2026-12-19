import { memo, useId, useMemo, useRef, useState } from "react";
import { Flag } from "@/components/ui/Flag";
import { getDisplayRegionCode } from "@/utils/geo";
import { formatByteRateLabel } from "@/utils/format";
import {
  MAP_LAT_LINES,
  MAP_LON_LINES,
  WORLD_DOTS_PATH,
  WORLD_LAND_PATH,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_PAD_BOT,
  WORLD_MAP_PAD_TOP,
  WORLD_MAP_WIDTH,
  projectLonLat,
  resolveNodeMapCoord,
} from "@/utils/worldMapData";
import {
  type MatrixColorTheme,
  type WorldMapStyle,
} from "@/utils/themeSettings";
import type { HomeNodeSummary } from "@/services/wsStore";

export interface ClusterWorldMapProps {
  nodes: HomeNodeSummary[];
  nameByUuid?: Map<string, string>;
  onlinePct: number;
  onlineNodes: number;
  offlineNodes: number;
  totalNodes: number;
  colorTheme?: MatrixColorTheme;
  mapStyle?: WorldMapStyle;
  enableTint?: boolean;
  selectedRegion?: string;
  onSelectRegion?: (regionCode: string) => void;
}

export interface WorldMapClusterMarker {
  key: string;
  city: string;
  regionCode: string;
  x: number;
  y: number;
  nodes: HomeNodeSummary[];
  onlineCount: number;
  offlineCount: number;
  status: "online" | "partial" | "offline";
}

interface TooltipState {
  marker: WorldMapClusterMarker;
  leftPct: number;
  topPct: number;
  alignX: "left" | "center" | "right";
  placeY: "top" | "bottom";
}

export function buildWorldMapMarkers(
  nodes: HomeNodeSummary[],
  nameByUuid?: Map<string, string>,
): { markers: WorldMapClusterMarker[]; regionCount: number } {
  const buckets = new Map<
    string,
    {
      key: string;
      city: string;
      regionCode: string;
      lon: number;
      lat: number;
      nodes: HomeNodeSummary[];
      onlineCount: number;
      offlineCount: number;
    }
  >();
  const uniqueRegions = new Set<string>();

  for (const node of nodes) {
    const regionCode = getDisplayRegionCode(node.region);
    if (regionCode !== "UN") {
      uniqueRegions.add(regionCode);
    }
    const nodeName = nameByUuid?.get(node.uuid) || node.uuid;
    const coord = resolveNodeMapCoord(regionCode, nodeName);
    if (!coord) continue;

    let bucket = buckets.get(coord.key);
    if (!bucket) {
      bucket = {
        key: coord.key,
        city: coord.city,
        regionCode,
        lon: coord.lon,
        lat: coord.lat,
        nodes: [],
        onlineCount: 0,
        offlineCount: 0,
      };
      buckets.set(coord.key, bucket);
    }
    bucket.nodes.push(node);
    if (node.online === false) {
      bucket.offlineCount += 1;
    } else if (node.online === true) {
      bucket.onlineCount += 1;
    }
  }

  const markers: WorldMapClusterMarker[] = Array.from(buckets.values()).map((bucket) => {
    const { x, y } = projectLonLat(bucket.lon, bucket.lat);
    let status: "online" | "partial" | "offline" = "online";
    if (bucket.offlineCount > 0 && bucket.onlineCount === 0) {
      status = "offline";
    } else if (bucket.offlineCount > 0) {
      status = "partial";
    }
    return {
      key: bucket.key,
      city: bucket.city,
      regionCode: bucket.regionCode,
      x,
      y,
      nodes: bucket.nodes,
      onlineCount: bucket.onlineCount,
      offlineCount: bucket.offlineCount,
      status,
    };
  });

  // 异常/离线亮点渲染在上层，避免被健康节点遮挡
  markers.sort((a, b) => {
    const rank = (s: WorldMapClusterMarker["status"]) =>
      s === "online" ? 0 : s === "partial" ? 1 : 2;
    return rank(a.status) - rank(b.status) || a.nodes.length - b.nodes.length;
  });

  return { markers, regionCount: uniqueRegions.size };
}

export const ClusterWorldMap = memo(function ClusterWorldMap({
  nodes,
  nameByUuid,
  onlinePct,
  onlineNodes,
  offlineNodes,
  totalNodes,
  colorTheme = "default",
  mapStyle = "dotted",
  enableTint = false,
  selectedRegion,
  onSelectRegion,
}: ClusterWorldMapProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const gradientPrefix = useId().replace(/:/g, "");
  const gradOnlineId = `${gradientPrefix}-online`;
  const gradPartialId = `${gradientPrefix}-partial`;
  const gradOfflineId = `${gradientPrefix}-offline`;
  const clipLandId = `${gradientPrefix}-land-clip`;

  const { markers, regionCount } = useMemo(
    () => buildWorldMapMarkers(nodes, nameByUuid),
    [nodes, nameByUuid],
  );

  const lonGrid = useMemo(
    () =>
      MAP_LON_LINES.map((line) => ({
        ...line,
        x: projectLonLat(line.lon, 0).x,
      })),
    [],
  );

  const latGrid = useMemo(
    () =>
      MAP_LAT_LINES.map((line) => ({
        ...line,
        y: projectLonLat(0, line.lat).y,
      })),
    [],
  );

  const openTooltip = (marker: WorldMapClusterMarker) => {
    const leftPct = (marker.x / WORLD_MAP_WIDTH) * 100;
    const topPct = (marker.y / WORLD_MAP_HEIGHT) * 100;
    const alignX: TooltipState["alignX"] =
      leftPct < 24 ? "left" : leftPct > 76 ? "right" : "center";
    const placeY: TooltipState["placeY"] = topPct < 36 ? "bottom" : "top";
    setTooltip({ marker, leftPct, topPct, alignX, placeY });
  };

  const handleMarkerClick = (marker: WorldMapClusterMarker) => {
    if (!onSelectRegion || marker.regionCode === "UN") return;
    onSelectRegion(selectedRegion === marker.regionCode ? "__all__" : marker.regionCode);
  };

  const isRegionFiltered = Boolean(selectedRegion && selectedRegion !== "__all__");

  return (
    <div
      className="mao-progress-section mao-worldmap-section"
      data-palette={colorTheme || "default"}
      data-map-style={mapStyle}
      data-map-tint={enableTint ? "true" : "false"}
    >
      {/* 顶部摘要行：与方格矩阵保持一致的视觉节律 */}
      <div className="mao-progress-section-header">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="mao-progress-big-num">{onlinePct.toFixed(0)}%</span>
          <span className="mao-progress-unit-label">在线率</span>
        </div>
        <div className="flex items-center gap-2.5">
          {isRegionFiltered && onSelectRegion && (
            <button
              type="button"
              className="mao-worldmap-filter-chip"
              onClick={() => onSelectRegion("__all__")}
              title="点击清除地区筛选"
            >
              <Flag region={selectedRegion!} size={12} />
              <span>{selectedRegion}</span>
              <span aria-hidden="true">×</span>
            </button>
          )}
          <div className="mao-progress-tag-box text-right">
            <span className="mao-progress-tag-label">覆盖地区</span>
            <span className="mao-progress-tag-val">{regionCount} 个</span>
          </div>
          <div className="mao-progress-tag-box text-right">
            <span className="mao-progress-tag-label">离线服务器</span>
            <span className="mao-progress-tag-val">{offlineNodes} 台</span>
          </div>
        </div>
      </div>

      {/* 全球节点地理分布地图画布 */}
      <div
        ref={stageRef}
        className="mao-worldmap-stage"
        onMouseLeave={() => setTooltip(null)}
      >
        <svg
          className="mao-worldmap-svg"
          viewBox={`0 0 ${WORLD_MAP_WIDTH} ${WORLD_MAP_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={`全球节点地理分布与在线状态：接入 ${totalNodes} 台，在线 ${onlineNodes} 台，覆盖 ${regionCount} 个地区`}
        >
          {/* 羽化径向渐变定义：消除浅色无底罩下的硬边圆饼感 */}
          <defs>
            <radialGradient id={gradOnlineId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--map-dot-online)" stopOpacity="0.46" />
              <stop offset="48%" stopColor="var(--map-dot-online)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--map-dot-online)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={gradPartialId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--map-dot-partial)" stopOpacity="0.46" />
              <stop offset="48%" stopColor="var(--map-dot-partial)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--map-dot-partial)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={gradOfflineId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--map-dot-offline)" stopOpacity="0.46" />
              <stop offset="48%" stopColor="var(--map-dot-offline)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--map-dot-offline)" stopOpacity="0" />
            </radialGradient>
            <clipPath id={clipLandId}>
              <rect
                x={0}
                y={WORLD_MAP_PAD_TOP}
                width={WORLD_MAP_WIDTH}
                height={WORLD_MAP_HEIGHT - WORLD_MAP_PAD_TOP - WORLD_MAP_PAD_BOT}
              />
            </clipPath>
          </defs>
          {/* 经纬网格线（全部位于同一 SVG 坐标系，顶部经度与左侧纬度字号严格一致） */}
          <g className="mao-worldmap-graticule" aria-hidden="true">
            {lonGrid.map((line) => (
              <g key={line.label}>
                <line
                  x1={line.x}
                  y1={0}
                  x2={line.x}
                  y2={WORLD_MAP_HEIGHT}
                  className={line.lon === 0 ? "is-axis" : undefined}
                />
                <text x={line.x} y={12} textAnchor="middle">
                  {line.label}
                </text>
              </g>
            ))}
            {latGrid.map((line) => (
              <g key={line.label}>
                <line
                  x1={0}
                  y1={line.y}
                  x2={WORLD_MAP_WIDTH}
                  y2={line.y}
                  className={line.lat === 0 ? "is-axis" : undefined}
                />
                <text x={6} y={line.y - 4} textAnchor="start">
                  {line.label}
                </text>
              </g>
            ))}
          </g>

          {/* 底图：正交点阵矩阵（默认）或经典大陆轮廓 */}
          {mapStyle === "dotted" ? (
            <path
              className="mao-worldmap-dots"
              d={WORLD_DOTS_PATH}
              fill="none"
              strokeLinecap="round"
            />
          ) : (
            <path
              className="mao-worldmap-land"
              d={WORLD_LAND_PATH}
              clipPath={`url(#${clipLandId})`}
              vectorEffect="non-scaling-stroke"
            />
          )}

          {/* 点亮城市/节点光标 */}
          <g className="mao-worldmap-beacons">
            {markers.map((marker) => {
              const isSelected = isRegionFiltered && selectedRegion === marker.regionCode;
              const isHovered = tooltip?.marker?.key === marker.key;
              const isDimmed = isRegionFiltered && !isSelected;
              const statusClass =
                marker.status === "offline"
                  ? "is-offline"
                  : marker.status === "partial"
                    ? "is-partial"
                    : "is-online";

              return (
                <g
                  key={marker.key}
                  className={`mao-map-beacon ${statusClass}${isSelected ? " is-selected" : ""}${isHovered ? " is-hovered" : ""}${isDimmed ? " is-dimmed" : ""}`}
                  transform={`translate(${marker.x}, ${marker.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${marker.city}：${marker.onlineCount}/${marker.nodes.length} 台在线`}
                  onMouseEnter={() => openTooltip(marker)}
                  onFocus={() => openTooltip(marker)}
                  onBlur={() => setTooltip(null)}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleMarkerClick(marker);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      handleMarkerClick(marker);
                    }
                  }}
                >
                  {/* 扩大点击/悬停命中热区 */}
                  <circle className="mao-map-beacon-hit" r={19} />
                  {/* 雷达脉冲外圈 */}
                  <circle className="mao-map-beacon-pulse" r={15} />
                  {/* 深色模式：径向渐变羽化霓虹光晕（浅色模式隐藏，避免白底晕染脏感） */}
                  <circle
                    className="mao-map-beacon-halo"
                    r={16.5}
                    fill={`url(#${
                      marker.status === "offline"
                        ? gradOfflineId
                        : marker.status === "partial"
                          ? gradPartialId
                          : gradOnlineId
                    })`}
                  />
                  {/* 浅色模式：极简利落同心细环（深色模式隐藏） */}
                  <circle className="mao-map-beacon-ring" r={9.4} />
                  {/* 选中态定位瞄准环 */}
                  {isSelected && <circle className="mao-map-beacon-reticle" r={16} />}
                  {/* 核心实心圆点 */}
                  <circle className="mao-map-beacon-core" r={5.2} />
                </g>
              );
            })}
          </g>
        </svg>

        {/* 悬停城市节点详情浮层 */}
        {tooltip && (
          <div
            className={`mao-worldmap-tooltip align-${tooltip.alignX} place-${tooltip.placeY}`}
            style={{
              left: `${tooltip.leftPct}%`,
              top: `${tooltip.topPct}%`,
            }}
            role="tooltip"
          >
            <div className="mao-worldmap-tooltip-head">
              <div className="mao-worldmap-tooltip-title">
                <Flag region={tooltip.marker.regionCode} size={13} />
                <span>{tooltip.marker.city}</span>
                <span className="mao-worldmap-tooltip-code">{tooltip.marker.regionCode}</span>
              </div>
              <span
                className={`mao-worldmap-tooltip-stat is-${tooltip.marker.status}`}
              >
                {tooltip.marker.onlineCount}/{tooltip.marker.nodes.length} 在线
              </span>
            </div>
            <div className="mao-worldmap-tooltip-list">
              {tooltip.marker.nodes.slice(0, 4).map((node) => {
                const nodeName = nameByUuid?.get(node.uuid) || node.uuid;
                const isOnline = node.online !== false;
                const speed = Math.max(node.netUp ?? 0, node.netDown ?? 0);
                return (
                  <div key={node.uuid} className="mao-worldmap-tooltip-row">
                    <span
                      className={`mao-worldmap-tooltip-dot ${isOnline ? "is-online" : "is-offline"}`}
                    />
                    <span className="mao-worldmap-tooltip-name">{nodeName}</span>
                    <span className="mao-worldmap-tooltip-metric">
                      {isOnline ? formatByteRateLabel(speed) : "离线"}
                    </span>
                  </div>
                );
              })}
              {tooltip.marker.nodes.length > 4 && (
                <div className="mao-worldmap-tooltip-more">
                  +{tooltip.marker.nodes.length - 4} 台节点
                </div>
              )}
            </div>
            {onSelectRegion && tooltip.marker.regionCode !== "UN" && (
              <div className="mao-worldmap-tooltip-hint">
                {selectedRegion === tooltip.marker.regionCode
                  ? "点击取消地区筛选"
                  : "点击筛选该地区节点"}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 底部图例与操作提示 */}
      <div className="mao-progress-section-footer mao-worldmap-footer">
        <span className="mao-worldmap-hint-text">
          悬停亮点查看节点 · 点击亮点筛选地区
        </span>
        <span className="mao-worldmap-legend">
          <span className="mao-worldmap-legend-item">
            <i className="mao-worldmap-legend-dot is-online" />
            在线
          </span>
          <span className="mao-worldmap-legend-item">
            <i className="mao-worldmap-legend-dot is-partial" />
            告警
          </span>
          <span className="mao-worldmap-legend-item">
            <i className="mao-worldmap-legend-dot is-offline" />
            离线
          </span>
        </span>
      </div>
    </div>
  );
});

export default ClusterWorldMap;
