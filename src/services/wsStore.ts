import type {
  NodeInfo,
  NodeMetrics,
  NodeRealtime,
  TrafficCycleMode,
  TrafficTrendSample,
} from "@/types/komari";
import { getNodes, getNodesLatestStatus } from "@/services/api";
import { getRpc2Client } from "@/services/rpc2Client";

type Listener = () => void;
type RealtimePayload = Record<string, unknown>;

interface State {
  metaByUuid: Record<string, NodeInfo>;
  metricsByUuid: Record<string, NodeMetrics>;
  trafficTrends: Record<string, NodeTrafficTrend>;
  order: string[];
  failureStreak: number;
}

export interface StoreStatusSnapshot {
  failureStreak: number;
  hydrated: boolean;
  nodeInfoError: boolean;
}

export interface HomeNodeSummary {
  uuid: string;
  group: string;
  region: string;
  hidden: boolean;
  weight: number;
  online: boolean | null;
  trafficUp: number;
  trafficDown: number;
  netUp: number;
  netDown: number;
  cpuPct: number;
  ramUsed: number;
  ramTotal: number;
  swapUsed: number;
  swapTotal: number;
  diskUsed: number;
  diskTotal: number;
  connectionsTcp: number;
  connectionsUdp: number;
  process: number;
  load1: number;
  load5: number;
  load15: number;
  uptime: number;
}

export interface NodeOnlineSummary {
  uuid: string;
  online: boolean | null;
}

interface TrafficTrendSeries {
  buffer: TrafficTrendSample[];
  start: number;
  size: number;
  signature: string;
  snapshot: TrafficTrendSample[];
}

interface NodeTrafficTrend {
  up: TrafficTrendSeries;
  down: TrafficTrendSeries;
  snapshot: {
    up: TrafficTrendSample[];
    down: TrafficTrendSample[];
  };
}

const LIVE_STATUS_REFRESH_INTERVAL_MS = 2_000;
const NODE_INFO_REFRESH_INTERVAL_MS = 30_000;
// 较短超时可让 half-open 连接尽快重试。
const LIVE_STATUS_REQUEST_TIMEOUT_MS = 8_000;
const SCROLL_IDLE_DELAY_MS = 160;
const TRAFFIC_TREND_SAMPLE_COUNT = 18;
const EMPTY_TRAFFIC_TREND_SAMPLE: TrafficTrendSample = {
  value: 0,
  level: 0.25,
  opacity: 0.52,
};
const EMPTY_TRAFFIC_TREND_SNAPSHOT = Array.from(
  { length: TRAFFIC_TREND_SAMPLE_COUNT },
  () => EMPTY_TRAFFIC_TREND_SAMPLE,
);
const EMPTY_TRAFFIC_TREND_SERIES: TrafficTrendSeries = {
  buffer: [],
  start: 0,
  size: 0,
  signature: "",
  snapshot: EMPTY_TRAFFIC_TREND_SNAPSHOT,
};
const EMPTY_NODE_TRAFFIC_TREND_SNAPSHOT = {
  up: EMPTY_TRAFFIC_TREND_SNAPSHOT,
  down: EMPTY_TRAFFIC_TREND_SNAPSHOT,
};
const EMPTY_TRAFFIC_TREND: NodeTrafficTrend = {
  up: EMPTY_TRAFFIC_TREND_SERIES,
  down: EMPTY_TRAFFIC_TREND_SERIES,
  snapshot: EMPTY_NODE_TRAFFIC_TREND_SNAPSHOT,
};

function emptyState(): State {
  return {
    metaByUuid: {},
    metricsByUuid: {},
    trafficTrends: {},
    order: [],
    failureStreak: 0,
  };
}

function emptyMetrics(info: NodeInfo, online: boolean | null): NodeMetrics {
  return {
    online,
    cpuPct: 0,
    ramUsed: 0,
    ramTotal: info.mem_total,
    ramPct: 0,
    swapUsed: 0,
    swapTotal: info.swap_total,
    diskUsed: 0,
    diskTotal: info.disk_total,
    diskPct: 0,
    netUp: 0,
    netDown: 0,
    trafficUp: 0,
    trafficDown: 0,
    cycleUp: null,
    cycleDown: null,
    trafficCycleMode: null,
    trafficCycleStart: null,
    trafficCycleEnd: null,
    trafficCalibrated: false,
    uptime: 0,
    load1: 0,
    load5: 0,
    load15: 0,
    process: 0,
    connectionsTcp: 0,
    connectionsUdp: 0,
    updatedAt: 0,
  };
}

function alignEmptyMetricsTotals(metrics: NodeMetrics, info: NodeInfo): NodeMetrics {
  if (metrics.updatedAt > 0) return metrics;
  if (
    metrics.ramTotal === info.mem_total &&
    metrics.swapTotal === info.swap_total &&
    metrics.diskTotal === info.disk_total
  ) {
    return metrics;
  }

  return {
    ...metrics,
    ramTotal: info.mem_total,
    swapTotal: info.swap_total,
    diskTotal: info.disk_total,
  };
}

export interface TrafficLedgerMeta {
  mode: TrafficCycleMode | null;
  cycleStart: number | null;
  cycleEnd: number | null;
  calibrated: boolean;
}

// 累计流量直接跟随后端计数器下降；默认把 0 视为离线/缺样帧以防闪零，
// 当 Komari 1.7.0 服务端账本在线下发周期重置或校准归零时（allowZero = true）立即放行 0。
export function resolveTrafficTotal(
  previous: number,
  raw: number,
  allowZero = false,
): number {
  if (!Number.isFinite(raw) || raw < 0) return previous;
  if (raw === 0) return allowZero ? 0 : previous;
  return raw;
}

export function shouldAllowZeroTrafficTotal(
  previous: Pick<NodeMetrics, "trafficCycleStart">,
  online: boolean,
  ledger?: TrafficLedgerMeta,
): boolean {
  if (!online || !ledger) return false;
  if (ledger.mode != null && ledger.mode !== "agent") return true;
  if (ledger.calibrated) return true;
  if (
    ledger.cycleStart != null &&
    previous.trafficCycleStart != null &&
    ledger.cycleStart !== previous.trafficCycleStart
  ) {
    return true;
  }
  return false;
}

function resolveTrafficTotals(
  previous: NodeMetrics,
  nextUp: number,
  nextDown: number,
  allowZero = false,
) {
  return {
    up: resolveTrafficTotal(previous.trafficUp, nextUp, allowZero),
    down: resolveTrafficTotal(previous.trafficDown, nextDown, allowZero),
  };
}

function mergeRealtime(
  metrics: NodeMetrics,
  rt: NodeRealtime,
  online: boolean,
  ledger?: TrafficLedgerMeta,
): NodeMetrics {
  const ramUsed = rt.ram.used;
  const ramTotal = rt.ram.total;
  const swapUsed = rt.swap.used;
  const swapTotal = rt.swap.total;
  const diskUsed = rt.disk.used;
  const diskTotal = rt.disk.total;
  const updatedAt = toTimestamp(rt.updated_at);
  const allowZero = shouldAllowZeroTrafficTotal(metrics, online, ledger);
  const trafficTotals = resolveTrafficTotals(
    metrics,
    rt.network?.totalUp ?? 0,
    rt.network?.totalDown ?? 0,
    allowZero,
  );
  const hasLedgerPayload =
    ledger != null &&
    (ledger.mode != null ||
      ledger.cycleStart != null ||
      ledger.cycleEnd != null ||
      ledger.calibrated);

  return {
    online,
    cpuPct: rt.cpu?.usage ?? 0,
    ramUsed,
    ramTotal,
    ramPct: ramTotal > 0 ? (ramUsed / ramTotal) * 100 : 0,
    swapUsed,
    swapTotal,
    diskUsed,
    diskTotal,
    diskPct: diskTotal > 0 ? (diskUsed / diskTotal) * 100 : 0,
    netUp: rt.network?.up ?? 0,
    netDown: rt.network?.down ?? 0,
    trafficUp: trafficTotals.up,
    trafficDown: trafficTotals.down,
    trafficCycleMode: hasLedgerPayload ? ledger.mode : (metrics.trafficCycleMode ?? null),
    trafficCycleStart: hasLedgerPayload ? ledger.cycleStart : (metrics.trafficCycleStart ?? null),
    trafficCycleEnd: hasLedgerPayload ? ledger.cycleEnd : (metrics.trafficCycleEnd ?? null),
    trafficCalibrated: hasLedgerPayload ? ledger.calibrated : (metrics.trafficCalibrated ?? false),
    uptime: rt.uptime ?? 0,
    load1: rt.load?.load1 ?? 0,
    load5: rt.load?.load5 ?? 0,
    load15: rt.load?.load15 ?? 0,
    process: rt.process ?? 0,
    connectionsTcp: rt.connections?.tcp ?? 0,
    connectionsUdp: rt.connections?.udp ?? 0,
    updatedAt: updatedAt > 0 ? updatedAt : metrics.updatedAt,
  };
}

function shallowEqualMetrics(a: NodeMetrics, b: NodeMetrics) {
  return (
    a.online === b.online &&
    a.cpuPct === b.cpuPct &&
    a.ramUsed === b.ramUsed &&
    a.ramTotal === b.ramTotal &&
    a.ramPct === b.ramPct &&
    a.swapUsed === b.swapUsed &&
    a.swapTotal === b.swapTotal &&
    a.diskUsed === b.diskUsed &&
    a.diskTotal === b.diskTotal &&
    a.diskPct === b.diskPct &&
    a.netUp === b.netUp &&
    a.netDown === b.netDown &&
    a.trafficUp === b.trafficUp &&
    a.trafficDown === b.trafficDown &&
    a.cycleUp === b.cycleUp &&
    a.cycleDown === b.cycleDown &&
    a.trafficCycleMode === b.trafficCycleMode &&
    a.trafficCycleStart === b.trafficCycleStart &&
    a.trafficCycleEnd === b.trafficCycleEnd &&
    a.trafficCalibrated === b.trafficCalibrated &&
    a.uptime === b.uptime &&
    a.load1 === b.load1 &&
    a.load5 === b.load5 &&
    a.load15 === b.load15 &&
    a.process === b.process &&
    a.connectionsTcp === b.connectionsTcp &&
    a.connectionsUdp === b.connectionsUdp &&
    a.updatedAt === b.updatedAt
  );
}

function shallowEqualNodeInfo(a: NodeInfo, b: NodeInfo) {
  return (
    a.uuid === b.uuid &&
    a.name === b.name &&
    a.group === b.group &&
    a.region === b.region &&
    a.hidden === b.hidden &&
    a.ipv4 === b.ipv4 &&
    a.ipv6 === b.ipv6 &&
    a.cpu_name === b.cpu_name &&
    a.cpu_cores === b.cpu_cores &&
    a.arch === b.arch &&
    a.virtualization === b.virtualization &&
    a.os === b.os &&
    a.kernel_version === b.kernel_version &&
    a.gpu_name === b.gpu_name &&
    a.mem_total === b.mem_total &&
    a.swap_total === b.swap_total &&
    a.disk_total === b.disk_total &&
    a.weight === b.weight &&
    a.price === b.price &&
    a.billing_cycle === b.billing_cycle &&
    a.auto_renewal === b.auto_renewal &&
    a.currency === b.currency &&
    a.expired_at === b.expired_at &&
    a.tags === b.tags &&
    a.public_remark === b.public_remark &&
    a.traffic_limit === b.traffic_limit &&
    a.traffic_limit_type === b.traffic_limit_type &&
    a.created_at === b.created_at
    // updated_at 是未展示的心跳字段，不应触发整个节点列表重渲染。
  );
}

function materializeTrafficTrendSnapshot(
  buffer: TrafficTrendSample[],
  start: number,
  size: number,
) {
  if (size <= 0) return EMPTY_TRAFFIC_TREND_SNAPSHOT;

  const snapshot = new Array<TrafficTrendSample>(TRAFFIC_TREND_SAMPLE_COUNT);
  const padding = TRAFFIC_TREND_SAMPLE_COUNT - size;

  for (let i = 0; i < padding; i++) {
    snapshot[i] = EMPTY_TRAFFIC_TREND_SAMPLE;
  }

  for (let i = 0; i < size; i++) {
    snapshot[padding + i] = buffer[(start + i) % TRAFFIC_TREND_SAMPLE_COUNT]!;
  }

  return snapshot;
}

function updateTrafficTrendSeries(
  prevSeries: TrafficTrendSeries,
  value: number,
  updatedAt: number,
  online: boolean | null,
) {
  if (online === false) {
    if (!prevSeries.signature && prevSeries.size === 0) {
      return { series: prevSeries, changed: false };
    }
    return { series: EMPTY_TRAFFIC_TREND_SERIES, changed: true };
  }

  const safeValue = Number.isFinite(value) && value > 0 ? value : 0;
  const signature = `${updatedAt || 0}:${safeValue}`;
  if (signature === prevSeries.signature) {
    return { series: prevSeries, changed: false };
  }

  let visibleMax = safeValue > 0 ? safeValue : 1;
  for (let i = 0; i < prevSeries.size; i++) {
    const sample = prevSeries.buffer[(prevSeries.start + i) % TRAFFIC_TREND_SAMPLE_COUNT];
    if (sample && sample.value > visibleMax) {
      visibleMax = sample.value;
    }
  }

  const level = safeValue > 0 ? Math.max(0.2, Math.min(1, safeValue / visibleMax)) : 0.25;
  const nextSample: TrafficTrendSample = {
    value: safeValue,
    level,
    opacity: safeValue > 0 ? 0.4 + level * 0.48 : 0.52,
  };

  const buffer = new Array<TrafficTrendSample>(TRAFFIC_TREND_SAMPLE_COUNT);
  const nextSize =
    prevSeries.size < TRAFFIC_TREND_SAMPLE_COUNT
      ? prevSeries.size + 1
      : TRAFFIC_TREND_SAMPLE_COUNT;
  const nextStart =
    prevSeries.size < TRAFFIC_TREND_SAMPLE_COUNT
      ? prevSeries.start
      : (prevSeries.start + 1) % TRAFFIC_TREND_SAMPLE_COUNT;
  const insertIndex =
    prevSeries.size < TRAFFIC_TREND_SAMPLE_COUNT
      ? (prevSeries.start + prevSeries.size) % TRAFFIC_TREND_SAMPLE_COUNT
      : prevSeries.start;

  if (prevSeries.size > 0) {
    for (let i = 0; i < prevSeries.size; i++) {
      buffer[(prevSeries.start + i) % TRAFFIC_TREND_SAMPLE_COUNT] =
        prevSeries.buffer[(prevSeries.start + i) % TRAFFIC_TREND_SAMPLE_COUNT]!;
    }
  }
  buffer[insertIndex] = nextSample;

  return {
    series: {
      buffer,
      start: nextStart,
      size: nextSize,
      signature,
      snapshot: materializeTrafficTrendSnapshot(buffer, nextStart, nextSize),
    },
    changed: true,
  };
}

let state: State = emptyState();
const visibleNodeListeners = new Set<Listener>();
const allNodesListeners = new Set<Listener>();
const homeNodeSummaryListeners = new Set<Listener>();
const nodeOnlineSummaryListeners = new Set<Listener>();
const storeStatusListeners = new Set<Listener>();
const nodeMetaListeners = new Map<string, Set<Listener>>();
const nodeMetricsListeners = new Map<string, Set<Listener>>();
const trafficTrendListeners = new Map<string, Set<Listener>>();
let storeVersion = 0;
let visibleNodeUuidsSnapshot: string[] = [];
let visibleNodeUuidsSnapshotVersion = -1;
let visibleNodeUuidsWithHiddenSnapshot: string[] = [];
let visibleNodeUuidsWithHiddenSnapshotVersion = -1;
let allNodeMetaSnapshot: NodeInfo[] = [];
let allNodeMetaSnapshotVersion = -1;
let homeNodeSummariesSnapshot: HomeNodeSummary[] = [];
let homeNodeSummariesSnapshotVersion = -1;
let nodeOnlineSummariesSnapshot: NodeOnlineSummary[] = [];
let nodeOnlineSummariesSnapshotVersion = -1;
let nodeOnlineSummariesVersion = 0;
let storeStatusSnapshot: StoreStatusSnapshot = {
  failureStreak: 0,
  hydrated: false,
  nodeInfoError: false,
};
let scrollIdleTimer: number | null = null;
let scrollTrackingStarted = false;
let scrollActive = false;
let refreshDeferredWhileScrolling = false;

interface CommitTouches {
  meta?: Iterable<string>;
  metrics?: Iterable<string>;
  trafficTrends?: Iterable<string>;
  nodeList?: boolean;
  allNodes?: boolean;
  storeStatus?: boolean;
}

function emitListeners(listeners: Iterable<Listener>) {
  for (const listener of listeners) listener();
}

function emitMappedListeners(
  listenersByKey: Map<string, Set<Listener>>,
  keys: Iterable<string>,
) {
  for (const key of keys) {
    const listeners = listenersByKey.get(key);
    if (listeners) emitListeners(listeners);
  }
}

function hasAny(items: Iterable<string> | undefined): boolean {
  if (!items) return false;
  return !items[Symbol.iterator]().next().done;
}

function commit(next: State, touches: CommitTouches = {}) {
  const previous = state;
  const onlineTouched =
    Boolean(touches.nodeList) ||
    (touches.metrics
      ? Array.from(touches.metrics).some(
          (uuid) =>
            (previous.metricsByUuid[uuid]?.online ?? null) !==
            (next.metricsByUuid[uuid]?.online ?? null),
        )
      : false);
  state = next;
  // 派生快照以 storeVersion 作缓存键。
  storeVersion += 1;
  // 空集合也是 truthy，需检查内容才能避免误广播。
  const homeTouched =
    Boolean(touches.nodeList || touches.allNodes) ||
    hasAny(touches.meta) ||
    hasAny(touches.metrics);

  if (touches.nodeList) emitListeners(visibleNodeListeners);
  if (touches.allNodes) emitListeners(allNodesListeners);
  if (homeTouched) emitListeners(homeNodeSummaryListeners);
  if (onlineTouched) {
    nodeOnlineSummariesVersion += 1;
    emitListeners(nodeOnlineSummaryListeners);
  }
  if (touches.storeStatus) emitListeners(storeStatusListeners);
  if (touches.meta) {
    emitMappedListeners(nodeMetaListeners, touches.meta);
  }
  if (touches.metrics) {
    emitMappedListeners(nodeMetricsListeners, touches.metrics);
  }
  if (touches.trafficTrends) emitMappedListeners(trafficTrendListeners, touches.trafficTrends);
}

function markScrollActivity() {
  scrollActive = true;
  if (scrollIdleTimer != null) {
    window.clearTimeout(scrollIdleTimer);
  }
  scrollIdleTimer = window.setTimeout(() => {
    scrollIdleTimer = null;
    scrollActive = false;
    if (refreshDeferredWhileScrolling) {
      refreshDeferredWhileScrolling = false;
      void refreshLatestStatus();
    }
  }, SCROLL_IDLE_DELAY_MS);
}

function ensureScrollTrackingStarted() {
  if (scrollTrackingStarted) return;
  scrollTrackingStarted = true;
  window.addEventListener("scroll", markScrollActivity, { passive: true });
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asRecord(value: unknown): RealtimePayload {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as RealtimePayload)
    : {};
}

export function cycleTrafficFromLatest(raw: unknown): { up: number | null; down: number | null } {
  const payload = asRecord(raw);
  const quality = asRecord(payload.quality);
  const value = (input: unknown) =>
    typeof input === "number" && Number.isSafeInteger(input) && input >= 0 ? input : null;

  if (quality.traffic_cycle === "ok") {
    return { up: value(payload.traffic_up), down: value(payload.traffic_down) };
  }
  if (payload.traffic_cycle != null && typeof payload.traffic_cycle === "object") {
    const cycleRecord = asRecord(payload.traffic_cycle);
    return {
      up: value(cycleRecord.up ?? cycleRecord.traffic_up),
      down: value(cycleRecord.down ?? cycleRecord.traffic_down),
    };
  }
  if (payload.cycle_up != null || payload.cycle_down != null) {
    return { up: value(payload.cycle_up), down: value(payload.cycle_down) };
  }
  return { up: null, down: null };
}

const VALID_TRAFFIC_CYCLE_MODES = new Set<TrafficCycleMode>([
  "agent",
  "monthly",
  "fixed_days",
  "manual",
]);

/** 解析 Komari 1.7.0 `common:getNodesLatestStatus` 新增的服务端流量账本与校准字段。 */
export function trafficLedgerFromLatest(raw: unknown): TrafficLedgerMeta {
  const payload = asRecord(raw);
  const rawMode =
    typeof payload.traffic_cycle_mode === "string"
      ? payload.traffic_cycle_mode.trim().toLowerCase()
      : "";
  const mode = VALID_TRAFFIC_CYCLE_MODES.has(rawMode as TrafficCycleMode)
    ? (rawMode as TrafficCycleMode)
    : null;
  const startTs = toTimestamp(payload.traffic_cycle_start as string | number | undefined);
  const endTs = toTimestamp(payload.traffic_cycle_end as string | number | undefined);
  const calibrated = asBoolean(payload.traffic_calibrated, false);
  return {
    mode,
    cycleStart: startTs > 0 ? startTs : null,
    cycleEnd: endTs > 0 ? endTs : null,
    calibrated,
  };
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "" || normalized === "0" || normalized === "false") return false;
    if (normalized === "1" || normalized === "true") return true;
  }
  return fallback;
}

function resolveOnline(rawRecord: unknown): boolean {
  if (rawRecord == null) return false;
  if (typeof rawRecord === "boolean") return rawRecord;
  const record = asRecord(rawRecord);
  return asBoolean(record.online, Object.keys(record).length > 0);
}

function toTimestamp(value: string | number | undefined): number {
  if (typeof value === "number") {
    return value > 1_000_000_000_000 ? value : value * 1000;
  }
  if (!value) return 0;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// 旧扁平协议的 connections 是 TCP+UDP 合计。
export function resolveFlatConnectionsTcp(payload: RealtimePayload): number {
  if (payload.connections_tcp != null) return asNumber(payload.connections_tcp);
  return Math.max(0, asNumber(payload.connections) - asNumber(payload.connections_udp));
}

function normalizeRealtime(
  raw: unknown,
  meta: NodeInfo,
  metrics: NodeMetrics,
): NodeRealtime | null {
  const payload = asRecord(raw);
  if (Object.keys(payload).length === 0) return null;

  const cpu = asRecord(payload.cpu);
  const ram = asRecord(payload.ram);
  const swap = asRecord(payload.swap);
  const load = asRecord(payload.load);
  const disk = asRecord(payload.disk);
  const network = asRecord(payload.network);
  const connections = asRecord(payload.connections);
  const hasNestedShape =
    Object.keys(cpu).length > 0 ||
    Object.keys(ram).length > 0 ||
    Object.keys(network).length > 0;

  if (hasNestedShape) {
    return {
      cpu: { usage: asNumber(cpu.usage) },
      ram: {
        total: asNumber(ram.total, metrics.ramTotal || meta.mem_total),
        used: asNumber(ram.used),
      },
      swap: {
        total: asNumber(swap.total, metrics.swapTotal || meta.swap_total),
        used: asNumber(swap.used),
      },
      load: {
        load1: asNumber(load.load1),
        load5: asNumber(load.load5),
        load15: asNumber(load.load15),
      },
      disk: {
        total: asNumber(disk.total, metrics.diskTotal || meta.disk_total),
        used: asNumber(disk.used),
      },
      network: {
        up: asNumber(network.up),
        down: asNumber(network.down),
        totalUp: asNumber(network.totalUp),
        totalDown: asNumber(network.totalDown),
      },
      connections: {
        tcp: asNumber(connections.tcp),
        udp: asNumber(connections.udp),
      },
      uptime: asNumber(payload.uptime),
      process: asNumber(payload.process),
      updated_at: (payload.updated_at ?? payload.time) as string | number | undefined,
    };
  }

  return {
    cpu: { usage: asNumber(payload.cpu) },
    ram: {
      total: asNumber(payload.ram_total, metrics.ramTotal || meta.mem_total),
      used: asNumber(payload.ram),
    },
    swap: {
      total: asNumber(payload.swap_total, metrics.swapTotal || meta.swap_total),
      used: asNumber(payload.swap),
    },
    load: {
      load1: asNumber(payload.load),
      load5: asNumber(payload.load5),
      load15: asNumber(payload.load15),
    },
    disk: {
      total: asNumber(payload.disk_total, metrics.diskTotal || meta.disk_total),
      used: asNumber(payload.disk),
    },
    network: {
      up: asNumber(payload.net_out),
      down: asNumber(payload.net_in),
      totalUp: asNumber(payload.net_total_up),
      totalDown: asNumber(payload.net_total_down),
    },
    connections: {
      tcp: resolveFlatConnectionsTcp(payload),
      udp: asNumber(payload.connections_udp),
    },
    uptime: asNumber(payload.uptime),
    process: asNumber(payload.process),
    updated_at: (payload.updated_at ?? payload.time) as string | number | undefined,
  };
}

function applyLatestStatus(records: Record<string, unknown>) {
  const touchedMetrics = new Set<string>();
  const touchedTrafficTrends = new Set<string>();
  // 安静 tick 不克隆整个索引。
  let nextMetricsByUuid = state.metricsByUuid;
  let nextTrafficTrends = state.trafficTrends;

  for (const uuid of state.order) {
    const meta = state.metaByUuid[uuid];
    const prev = state.metricsByUuid[uuid];
    if (!meta || !prev) continue;
    const rawRecord = records[uuid];
    const online = resolveOnline(rawRecord);
    const ledger = trafficLedgerFromLatest(rawRecord);
    const realtime = normalizeRealtime(rawRecord, meta, prev);
    const merged = realtime
      ? mergeRealtime(prev, realtime, online, ledger)
      : { ...prev, online };
    const cycle = cycleTrafficFromLatest(rawRecord);
    merged.cycleUp = cycle.up;
    merged.cycleDown = cycle.down;

    if (!shallowEqualMetrics(prev, merged)) {
      if (nextMetricsByUuid === state.metricsByUuid) {
        nextMetricsByUuid = { ...state.metricsByUuid };
      }
      nextMetricsByUuid[uuid] = merged;
      touchedMetrics.add(uuid);
    }

    const prevTrend = state.trafficTrends[uuid] ?? EMPTY_TRAFFIC_TREND;
    const nextUp = updateTrafficTrendSeries(
      prevTrend.up,
      merged.netUp,
      merged.updatedAt,
      merged.online,
    );
    const nextDown = updateTrafficTrendSeries(
      prevTrend.down,
      merged.netDown,
      merged.updatedAt,
      merged.online,
    );

    if (nextUp.changed || nextDown.changed) {
      if (nextTrafficTrends === state.trafficTrends) {
        nextTrafficTrends = { ...state.trafficTrends };
      }
      nextTrafficTrends[uuid] = {
        up: nextUp.series,
        down: nextDown.series,
        snapshot: {
          up: nextUp.series.snapshot,
          down: nextDown.series.snapshot,
        },
      };
      touchedTrafficTrends.add(uuid);
    }
  }

  return {
    nextMetricsByUuid,
    nextTrafficTrends,
    touchedMetrics: [...touchedMetrics],
    touchedTrafficTrends: [...touchedTrafficTrends],
  };
}

let hydrated = false;
let nodeInfoError = false;
let refreshInFlight = false;
let nodeInfoPromise: Promise<void> | null = null;
let liveStatusController: AbortController | null = null;
let nodeInfoController: AbortController | null = null;

function sortNodes(nodes: NodeInfo[]) {
  return [...nodes].sort((left, right) => left.weight - right.weight);
}

function syncNodeInfo() {
  nodeInfoPromise ??= performNodeInfoSync().finally(() => {
    nodeInfoPromise = null;
  });
  return nodeInfoPromise;
}

function applyNodeSync(
  nodes: NodeInfo[],
  initialStatusRecords?: Record<string, unknown> | null,
) {
  const order = nodes.map((node) => node.uuid);
  const touchedMeta = new Set<string>();
  const touchedMetrics = new Set<string>();
  const previousUuids = new Set(state.order);
  const nextUuids = new Set(order);
  const orderChanged =
    order.length !== state.order.length ||
    order.some((uuid, index) => uuid !== state.order[index]);
  const metaByUuid: Record<string, NodeInfo> = {};
  const metricsByUuid: Record<string, NodeMetrics> = {};

  for (const info of nodes) {
    const prev = state.metaByUuid[info.uuid];
    const isUnchanged = prev != null && shallowEqualNodeInfo(prev, info);
    const merged = isUnchanged ? prev : { ...info };
    metaByUuid[info.uuid] = merged;
    const previousMetrics = state.metricsByUuid[info.uuid];
    let nextMetrics: NodeMetrics;
    if (previousMetrics) {
      nextMetrics = alignEmptyMetricsTotals(previousMetrics, info);
    } else {
      const base = emptyMetrics(info, null);
      const rawRecord = initialStatusRecords?.[info.uuid];
      if (rawRecord != null) {
        const online = resolveOnline(rawRecord);
        const ledger = trafficLedgerFromLatest(rawRecord);
        const realtime = normalizeRealtime(rawRecord, info, base);
        nextMetrics = realtime
          ? mergeRealtime(base, realtime, online, ledger)
          : { ...base, online };
        const cycle = cycleTrafficFromLatest(rawRecord);
        nextMetrics.cycleUp = cycle.up;
        nextMetrics.cycleDown = cycle.down;
      } else {
        nextMetrics = base;
      }
    }
    metricsByUuid[info.uuid] = nextMetrics;
    if (!isUnchanged) {
      touchedMeta.add(info.uuid);
    }
    if (!previousMetrics || previousMetrics !== nextMetrics) {
      touchedMetrics.add(info.uuid);
    }
  }

  for (const uuid of previousUuids) {
    if (!nextUuids.has(uuid)) {
      touchedMeta.add(uuid);
      touchedMetrics.add(uuid);
    }
  }

  const trafficTrends = Object.fromEntries(
    order.map((uuid) => {
      const prevTrend = state.trafficTrends[uuid] ?? EMPTY_TRAFFIC_TREND;
      const metrics = metricsByUuid[uuid];
      if (initialStatusRecords && metrics && metrics.online != null) {
        const nextUp = updateTrafficTrendSeries(
          prevTrend.up,
          metrics.netUp,
          metrics.updatedAt,
          metrics.online,
        );
        const nextDown = updateTrafficTrendSeries(
          prevTrend.down,
          metrics.netDown,
          metrics.updatedAt,
          metrics.online,
        );
        return [
          uuid,
          {
            up: nextUp.series,
            down: nextDown.series,
            snapshot: {
              up: nextUp.series.snapshot,
              down: nextDown.series.snapshot,
            },
          },
        ];
      }
      return [uuid, prevTrend];
    }),
  );

  const nodeListChanged =
    orderChanged ||
    [...touchedMeta].some((uuid) => {
      const prev = state.metaByUuid[uuid];
      const next = metaByUuid[uuid];
      return Boolean(prev?.hidden) !== Boolean(next?.hidden);
    });

  const storeStatusChanged = !hydrated || nodeInfoError;
  hydrated = true;
  nodeInfoError = false;
  if (orderChanged || touchedMeta.size > 0 || touchedMetrics.size > 0 || storeStatusChanged) {
    commit(
      {
        ...state,
        order,
        metaByUuid,
        metricsByUuid,
        trafficTrends,
      },
      {
        meta: touchedMeta,
        metrics: touchedMetrics,
        // traffic trend 只由 refreshLatestStatus 改动;syncNodeInfo 原样带过来,这里无需通知。
        nodeList: nodeListChanged,
        allNodes: orderChanged || touchedMeta.size > 0,
        storeStatus: storeStatusChanged,
      },
    );
  }
}

async function performNodeInfoSync() {
  const controller = new AbortController();
  nodeInfoController = controller;
  try {
    const nodes = sortNodes(await getNodes({ signal: controller.signal }));
    if (controller.signal.aborted) return;
    applyNodeSync(nodes, null);
  } catch (err) {
    if (!controller.signal.aborted && !nodeInfoError) {
      nodeInfoError = true;
      commit(state, { storeStatus: true });
    }
    throw err;
  } finally {
    if (nodeInfoController === controller) nodeInfoController = null;
  }
}

async function refreshLatestStatus() {
  if (refreshInFlight || state.order.length === 0) return;
  if (scrollActive) {
    refreshDeferredWhileScrolling = true;
    return;
  }

  refreshInFlight = true;
  const controller = new AbortController();
  liveStatusController = controller;
  try {
    const records = await getNodesLatestStatus([...state.order], {
      timeout: LIVE_STATUS_REQUEST_TIMEOUT_MS,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const applied = applyLatestStatus(records);
    const metricsChanged = applied.touchedMetrics.length > 0;
    const trafficTrendsChanged = applied.touchedTrafficTrends.length > 0;
    const storeStatusChanged = state.failureStreak > 0;

    if (metricsChanged || trafficTrendsChanged || storeStatusChanged) {
      commit(
        {
          ...state,
          metricsByUuid: metricsChanged ? applied.nextMetricsByUuid : state.metricsByUuid,
          trafficTrends:
            trafficTrendsChanged ? applied.nextTrafficTrends : state.trafficTrends,
          failureStreak: 0,
        },
        {
          metrics: applied.touchedMetrics,
          trafficTrends: applied.touchedTrafficTrends,
          storeStatus: storeStatusChanged,
        },
      );
    }
  } catch {
    if (controller.signal.aborted) return;
    commit(
      {
        ...state,
        failureStreak: state.failureStreak + 1,
      },
      { storeStatus: true },
    );
  } finally {
    if (liveStatusController === controller) liveStatusController = null;
    refreshInFlight = false;
  }
}

// 连续失败时按 tick 数指数退避(2s→4s→…→30s),避免后端不可用期间每 2 秒打注定失败的请求。
const BOOTSTRAP_MAX_BACKOFF_TICKS = 15;
let bootstrapBackoffTicks = 0;
let bootstrapSkipTicks = 0;

async function bootstrap() {
  const controller = new AbortController();
  nodeInfoController = controller;
  liveStatusController = controller;
  refreshInFlight = true;

  try {
    // 1. 获取节点元数据列表（利用 index.html 超前预取的 rpc_nodes 瞬间返回）
    const nodes = sortNodes(await getNodes({ signal: controller.signal }));
    if (controller.signal.aborted) return;

    const uuids = nodes.map((n) => n.uuid);

    // 2. 携带获取到的节点 uuids 立即请求全量真实运行状态
    let statusRecords: Record<string, unknown> | null = null;
    if (uuids.length > 0) {
      statusRecords = await getNodesLatestStatus(uuids, {
        timeout: LIVE_STATUS_REQUEST_TIMEOUT_MS,
        signal: controller.signal,
      }).catch(() => null);
    }

    if (controller.signal.aborted) return;

    // 3. 元数据与真实状态一次性合并完成，此后才置 hydrated = true，彻底告别 0% 骨架闪烁
    applyNodeSync(nodes, statusRecords);
    bootstrapBackoffTicks = 0;
    bootstrapSkipTicks = 0;
  } catch {
    if (!controller.signal.aborted && !nodeInfoError) {
      nodeInfoError = true;
      commit(state, { storeStatus: true });
    }
    bootstrapBackoffTicks = Math.min(
      bootstrapBackoffTicks > 0 ? bootstrapBackoffTicks * 2 : 1,
      BOOTSTRAP_MAX_BACKOFF_TICKS,
    );
    bootstrapSkipTicks = bootstrapBackoffTicks;
  } finally {
    if (nodeInfoController === controller) nodeInfoController = null;
    if (liveStatusController === controller) liveStatusController = null;
    refreshInFlight = false;
  }
}

let started = false;
let retainCount = 0;
let stopTimer: number | null = null;
let liveStatusTimer: number | null = null;
let nodeInfoTimer: number | null = null;
let visibilityTrackingStarted = false;

function handleVisibilityChange() {
  if (typeof document === "undefined") return;
  if (!document.hidden && started && retainCount > 0) {
    // 移动端（如 iOS Safari）切回前台：立即自愈检查 WebSocket 连接并重新拉取最新状态
    try {
      getRpc2Client().checkAndReconnectOnWake();
    } catch {}
    if (!hydrated) {
      bootstrapBackoffTicks = 0;
      bootstrapSkipTicks = 0;
      void bootstrap();
    } else {
      void refreshLatestStatus();
      void syncNodeInfo().catch(() => {});
    }
  }
}

function ensureStarted() {
  if (started) return;
  started = true;

  ensureScrollTrackingStarted();
  if (!visibilityTrackingStarted && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handleVisibilityChange);
    visibilityTrackingStarted = true;
  }
  void bootstrap();
  // 实时指标与节点信息使用独立轮询节奏。
  liveStatusTimer = window.setInterval(() => {
    if (!hydrated) {
      if (bootstrapSkipTicks > 0) {
        bootstrapSkipTicks -= 1;
        return;
      }
      void bootstrap();
      return;
    }
    void refreshLatestStatus();
  }, LIVE_STATUS_REFRESH_INTERVAL_MS);
  nodeInfoTimer = window.setInterval(() => {
    void syncNodeInfo().catch(() => {});
  }, NODE_INFO_REFRESH_INTERVAL_MS);
}

export function retainStore() {
  if (stopTimer != null) {
    window.clearTimeout(stopTimer);
    stopTimer = null;
  }
  retainCount += 1;
  ensureStarted();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    retainCount = Math.max(0, retainCount - 1);
    if (retainCount === 0 && stopTimer == null) {
      stopTimer = window.setTimeout(() => {
        stopTimer = null;
        if (retainCount === 0) stopStore();
      }, 0);
    }
  };
}

function stopStore() {
  if (stopTimer != null) {
    window.clearTimeout(stopTimer);
    stopTimer = null;
  }
  liveStatusController?.abort();
  liveStatusController = null;
  nodeInfoController?.abort();
  nodeInfoController = null;
  if (liveStatusTimer != null) {
    window.clearInterval(liveStatusTimer);
    liveStatusTimer = null;
  }
  if (nodeInfoTimer != null) {
    window.clearInterval(nodeInfoTimer);
    nodeInfoTimer = null;
  }
  if (scrollIdleTimer != null) {
    window.clearTimeout(scrollIdleTimer);
    scrollIdleTimer = null;
  }
  if (scrollTrackingStarted) {
    window.removeEventListener("scroll", markScrollActivity);
    scrollTrackingStarted = false;
  }
  if (visibilityTrackingStarted && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("pageshow", handleVisibilityChange);
    visibilityTrackingStarted = false;
  }
  scrollActive = false;
  refreshDeferredWhileScrolling = false;
  hydrated = false;
  nodeInfoError = false;
  started = false;
  bootstrapBackoffTicks = 0;
  bootstrapSkipTicks = 0;
}

function subscribeSet(listeners: Set<Listener>, listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeVisibleNodeUuids(listener: Listener): () => void {
  return subscribeSet(visibleNodeListeners, listener);
}

export function subscribeAllNodes(listener: Listener): () => void {
  return subscribeSet(allNodesListeners, listener);
}

export function subscribeHomeNodeSummaries(listener: Listener): () => void {
  return subscribeSet(homeNodeSummaryListeners, listener);
}

export function subscribeNodeOnlineSummaries(listener: Listener): () => void {
  return subscribeSet(nodeOnlineSummaryListeners, listener);
}

export function subscribeStoreStatus(listener: Listener): () => void {
  return subscribeSet(storeStatusListeners, listener);
}

export function subscribeToNodeMeta(uuid: string, listener: Listener): () => void {
  return subscribeByKey(nodeMetaListeners, uuid, listener);
}

export function subscribeToNodeMetrics(uuid: string, listener: Listener): () => void {
  return subscribeByKey(nodeMetricsListeners, uuid, listener);
}

export function subscribeToNodeTrafficTrend(uuid: string, listener: Listener): () => void {
  return subscribeByKey(trafficTrendListeners, uuid, listener);
}

function subscribeByKey(
  listenersByKey: Map<string, Set<Listener>>,
  key: string,
  listener: Listener,
): () => void {
  let listeners = listenersByKey.get(key);
  if (!listeners) {
    listeners = new Set();
    listenersByKey.set(key, listeners);
  }
  listeners.add(listener);

  return () => {
    listeners?.delete(listener);
    if (listeners && listeners.size === 0) {
      listenersByKey.delete(key);
    }
  };
}

export function getStoreStatusSnapshot(): StoreStatusSnapshot {
  if (
    storeStatusSnapshot.failureStreak === state.failureStreak &&
    storeStatusSnapshot.hydrated === hydrated &&
    storeStatusSnapshot.nodeInfoError === nodeInfoError
  ) {
    return storeStatusSnapshot;
  }
  storeStatusSnapshot = {
    failureStreak: state.failureStreak,
    hydrated,
    nodeInfoError,
  };
  return storeStatusSnapshot;
}

export function getNodeMetaSnapshot(uuid: string): NodeInfo | undefined {
  return state.metaByUuid[uuid];
}

export function getNodeMetricsSnapshot(uuid: string): NodeMetrics | undefined {
  return state.metricsByUuid[uuid];
}

export function getNodeTrafficTrendSnapshot(uuid: string): {
  up: TrafficTrendSample[];
  down: TrafficTrendSample[];
} {
  const trend = state.trafficTrends[uuid] ?? EMPTY_TRAFFIC_TREND;
  return trend.snapshot;
}

export function getVisibleNodeUuidsSnapshot(includeHidden = false): string[] {
  if (includeHidden) {
    if (visibleNodeUuidsWithHiddenSnapshotVersion === storeVersion) {
      return visibleNodeUuidsWithHiddenSnapshot;
    }
  } else if (visibleNodeUuidsSnapshotVersion === storeVersion) {
    return visibleNodeUuidsSnapshot;
  }

  const next = state.order.filter((uuid) => {
    const node = state.metaByUuid[uuid];
    return Boolean(node) && (includeHidden || !node.hidden);
  });

  const previous = includeHidden
    ? visibleNodeUuidsWithHiddenSnapshot
    : visibleNodeUuidsSnapshot;
  const value =
    next.length === previous.length && next.every((uuid, index) => uuid === previous[index])
      ? previous
      : next;

  if (includeHidden) {
    visibleNodeUuidsWithHiddenSnapshot = value;
    visibleNodeUuidsWithHiddenSnapshotVersion = storeVersion;
  } else {
    visibleNodeUuidsSnapshot = value;
    visibleNodeUuidsSnapshotVersion = storeVersion;
  }
  return value;
}

export function getAllNodeMetaSnapshot(): NodeInfo[] {
  if (allNodeMetaSnapshotVersion === storeVersion) return allNodeMetaSnapshot;

  const next = state.order
    .map((uuid) => state.metaByUuid[uuid])
    .filter((node): node is NodeInfo => Boolean(node));

  if (
    !(
      next.length === allNodeMetaSnapshot.length &&
      next.every((node, index) => node === allNodeMetaSnapshot[index])
    )
  ) {
    allNodeMetaSnapshot = next;
  }
  allNodeMetaSnapshotVersion = storeVersion;
  return allNodeMetaSnapshot;
}

export function getHomeNodeSummariesSnapshot(): HomeNodeSummary[] {
  if (homeNodeSummariesSnapshotVersion === storeVersion) return homeNodeSummariesSnapshot;

  const next = state.order
    .map((uuid) => {
      const meta = state.metaByUuid[uuid];
      if (!meta) return null;
      const metrics = state.metricsByUuid[uuid];
      return {
        uuid,
        group: String(meta.group || "").trim(),
        region: String(meta.region || "").trim(),
        hidden: meta.hidden,
        weight: meta.weight,
        online: metrics?.online ?? null,
        trafficUp: metrics?.trafficUp ?? 0,
        trafficDown: metrics?.trafficDown ?? 0,
        netUp: metrics?.netUp ?? 0,
        netDown: metrics?.netDown ?? 0,
        cpuPct: metrics?.online === false ? 0 : metrics?.cpuPct ?? 0,
        ramUsed: metrics?.online === false ? 0 : metrics?.ramUsed ?? 0,
        ramTotal: metrics?.ramTotal || meta.mem_total || 0,
        swapUsed: metrics?.online === false ? 0 : metrics?.swapUsed ?? 0,
        swapTotal: metrics?.swapTotal || meta.swap_total || 0,
        diskUsed: metrics?.online === false ? 0 : metrics?.diskUsed ?? 0,
        diskTotal: metrics?.diskTotal || meta.disk_total || 0,
        connectionsTcp: metrics?.online === false ? 0 : metrics?.connectionsTcp ?? 0,
        connectionsUdp: metrics?.online === false ? 0 : metrics?.connectionsUdp ?? 0,
        process: metrics?.online === false ? 0 : metrics?.process ?? 0,
        load1: metrics?.online === false ? 0 : metrics?.load1 ?? 0,
        load5: metrics?.online === false ? 0 : metrics?.load5 ?? 0,
        load15: metrics?.online === false ? 0 : metrics?.load15 ?? 0,
        uptime: metrics?.online === false ? 0 : metrics?.uptime ?? 0,
      };
    })
    .filter((item): item is HomeNodeSummary => Boolean(item));

  if (
    next.length === homeNodeSummariesSnapshot.length &&
    next.every((item, index) => {
      const prev = homeNodeSummariesSnapshot[index];
      return (
        prev &&
        prev.uuid === item.uuid &&
        prev.group === item.group &&
        prev.region === item.region &&
        prev.hidden === item.hidden &&
        prev.weight === item.weight &&
        prev.online === item.online &&
        prev.trafficUp === item.trafficUp &&
        prev.trafficDown === item.trafficDown &&
        prev.netUp === item.netUp &&
        prev.netDown === item.netDown &&
        prev.cpuPct === item.cpuPct &&
        prev.ramUsed === item.ramUsed &&
        prev.ramTotal === item.ramTotal &&
        prev.swapUsed === item.swapUsed &&
        prev.swapTotal === item.swapTotal &&
        prev.diskUsed === item.diskUsed &&
        prev.diskTotal === item.diskTotal &&
        prev.connectionsTcp === item.connectionsTcp &&
        prev.connectionsUdp === item.connectionsUdp &&
        prev.process === item.process &&
        prev.load1 === item.load1 &&
        prev.load5 === item.load5 &&
        prev.load15 === item.load15 &&
        prev.uptime === item.uptime
      );
    })
  ) {
    homeNodeSummariesSnapshotVersion = storeVersion;
    return homeNodeSummariesSnapshot;
  }

  homeNodeSummariesSnapshot = next;
  homeNodeSummariesSnapshotVersion = storeVersion;
  return homeNodeSummariesSnapshot;
}

export function getNodeOnlineSummariesSnapshot(): NodeOnlineSummary[] {
  if (nodeOnlineSummariesSnapshotVersion === nodeOnlineSummariesVersion) {
    return nodeOnlineSummariesSnapshot;
  }

  const next = state.order
    .filter((uuid) => Boolean(state.metaByUuid[uuid]))
    .map((uuid) => ({
      uuid,
      online: state.metricsByUuid[uuid]?.online ?? null,
    }));

  if (
    !(
      next.length === nodeOnlineSummariesSnapshot.length &&
      next.every((item, index) => {
        const previous = nodeOnlineSummariesSnapshot[index];
        return (
          previous?.uuid === item.uuid &&
          previous.online === item.online
        );
      })
    )
  ) {
    nodeOnlineSummariesSnapshot = next;
  }
  nodeOnlineSummariesSnapshotVersion = nodeOnlineSummariesVersion;
  return nodeOnlineSummariesSnapshot;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopStore();
  });
}
