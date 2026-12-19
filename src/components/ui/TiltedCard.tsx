import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "./TiltedCard.css";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface TiltedCardProps {
  children: ReactNode;
  backContent?: ReactNode;
  className?: string;
  isFlipped?: boolean;
  onFlipChange?: (flipped: boolean) => void;
  /** 视角透视距离（px） */
  perspective?: number;
  /** 忽略翻转的选择器 */
  ignoreFlipSelector?: string;
}

// 阻尼简谐振子弹簧步进算法
function stepSpring(
  current: number,
  velocity: number,
  target: number,
  omega: number,
  zeta: number,
  dt: number,
): [number, number] {
  const force = -omega * omega * (current - target) - 2 * zeta * omega * velocity;
  const nextVelocity = velocity + force * dt;
  const nextPosition = current + nextVelocity * dt;
  return [nextPosition, nextVelocity];
}

const DEFAULT_IGNORE_SELECTORS = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "[role='button']",
  "[data-no-flip]",
  ".mao-progress-section",
  ".mao-cluster-pane",
  ".mao-realtime-chart-card",
  ".mao-heatmap-wrap",
  ".mao-heatmap-cell",
  ".mao-worldmap-stage",
  ".mao-map-beacon",
  ".mao-node-block",
  ".mao-matrix-cell",
  ".mao-tooltip-content",
  ".mao-status-pill",
  ".overview-card-rating",
  "canvas",
  "svg path",
].join(", ");

export const TiltedCard: React.FC<TiltedCardProps> = ({
  children,
  backContent,
  className = "",
  isFlipped: controlledFlipped,
  onFlipChange,
  perspective = 1300,
  ignoreFlipSelector = DEFAULT_IGNORE_SELECTORS,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const [internalFlipped, setInternalFlipped] = useState(false);
  const flipped = controlledFlipped !== undefined ? controlledFlipped : internalFlipped;

  // 正面/背面朝向状态，在 50% 临界点精准切换
  const [faceFacing, setFaceFacing] = useState<"front" | "back">(
    flipped ? "back" : "front"
  );
  const wasBackRef = useRef(flipped);

  // 动时 3D：动画是否进行中（静止时完全卸载 3D 渲染上下文，彻底杜绝字体模糊发虚）
  const [isAnimating, setIsAnimating] = useState(false);

  // 每次翻转始终从 0° 出发（当前可见面永远为 0°，目标面永远为 180°），
  // 彻底消除 Chrome/Blink 从背面回翻时 body 与 back 同帧双 180° 跳变导致的 SVG 光点镜像闪烁。
  const [flipSession, setFlipSession] = useState<{
    outgoing: "front" | "back";
    dir: 1 | -1;
  }>(() => ({
    outgoing: flipped ? "back" : "front",
    dir: 1,
  }));
  const flipSessionRef = useRef(flipSession);

  // 物理状态：单次翻转进度 p 从 0 (outgoing) 到 1 (incoming)
  const stateRef = useRef({
    p: 0,
    v: 0,
    target: 0,
  });

  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);
  const isFirstMountRef = useRef(true);

  const updateTransform = useCallback((p: number, dir: 1 | -1) => {
    const body = bodyRef.current;
    if (!body) return;
    const angleDeg = p * 180 * dir;
    const absAngle = Math.abs(angleDeg);
    body.style.transform = `rotateY(${angleDeg.toFixed(2)}deg)`;

    // 仿折叠屏“漫透融合”曲线：
    // 45° ~ 80° 离场面文字折线图柔和漫出 (1 -> 0)
    // 80° ~ 100° 中线掠射角掠过时，两面高频文字均完全淡隐，唯留纯净科技卡片实体切过视线
    // 100° ~ 135° 入场面从基板中清透浮现 (0 -> 1)
    let outgoingOpacity = 1;
    let incomingOpacity = 1;

    if (absAngle <= 45) {
      outgoingOpacity = 1;
      incomingOpacity = 0;
    } else if (absAngle < 80) {
      const t = (absAngle - 45) / (80 - 45);
      outgoingOpacity = 0.5 + 0.5 * Math.cos(t * Math.PI);
      incomingOpacity = 0;
    } else if (absAngle <= 100) {
      outgoingOpacity = 0;
      incomingOpacity = 0;
    } else if (absAngle < 135) {
      const t = (absAngle - 100) / (135 - 100);
      outgoingOpacity = 0;
      incomingOpacity = 0.5 - 0.5 * Math.cos(t * Math.PI);
    } else {
      outgoingOpacity = 0;
      incomingOpacity = 1;
    }

    body.style.setProperty("--tc-outgoing-opacity", outgoingOpacity.toFixed(3));
    body.style.setProperty("--tc-incoming-opacity", incomingOpacity.toFixed(3));
  }, []);

  const tick = useCallback((time: number) => {
    if (!lastTimeRef.current) lastTimeRef.current = time;
    // 适配 120Hz 高刷屏与动态帧率，最大时间步进保护
    const dt = Math.min((time - lastTimeRef.current) / 1000, 0.033);
    lastTimeRef.current = time;

    const s = stateRef.current;
    const session = flipSessionRef.current;

    // 阻尼弹簧步进：s.p 从 0 (outgoing) 平滑演进至 1 (incoming)
    // 采用高品质阻尼参数 (omega=14, zeta=0.88)，运动轻快灵动且收尾稳健
    [s.p, s.v] = stepSpring(s.p, s.v, s.target, 14, 0.88, dt);

    updateTransform(s.p, session.dir);

    const showingIncoming = s.p > 0.5;
    const currentFace: "front" | "back" = showingIncoming
      ? session.outgoing === "front"
        ? "back"
        : "front"
      : session.outgoing;
    const isBackFacing = currentFace === "back";
    if (isBackFacing !== wasBackRef.current) {
      wasBackRef.current = isBackFacing;
      setFaceFacing(currentFace);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sao:cluster-flip"));
      }
    }

    // 斩断弹簧长尾：当旋转到达 99.8%（残余角度 < 0.25°）且角速度已平稳衰减时，立刻精准落定
    const diff = Math.abs(s.p - s.target);
    const absV = Math.abs(s.v);
    const isSettled =
      (diff < 0.0025 && absV < 0.04) ||
      (diff < 0.006 && absV < 0.02) ||
      diff < 0.0008;

    if (!isSettled) {
      rafIdRef.current = requestAnimationFrame(tick);
    } else {
      s.p = 0;
      s.v = 0;
      s.target = 0;
      rafIdRef.current = null;
      setIsAnimating(false);

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sao:cluster-flip"));
        window.dispatchEvent(new Event("resize"));
      }
    }
  }, [updateTransform]);

  const startAnimation = useCallback(() => {
    setIsAnimating(true);
    if (rafIdRef.current === null) {
      lastTimeRef.current = performance.now();
      rafIdRef.current = requestAnimationFrame(tick);
    }
  }, [tick]);

  // 与 .is-animating 类名同帧同步 3D transform：
  // 动画开始时永远从 0° 起步，落定瞬间原子清除 inline transform 退回纯粹 2D 渲染
  useIsomorphicLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (isAnimating) {
      updateTransform(stateRef.current.p, flipSessionRef.current.dir);
    } else {
      body.style.transform = "";
      body.style.removeProperty("--tc-outgoing-opacity");
      body.style.removeProperty("--tc-incoming-opacity");
    }
  }, [isAnimating, updateTransform]);

  // 同步 targetFlip
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    const targetFace: "front" | "back" = flipped ? "back" : "front";
    if (rafIdRef.current !== null) {
      // 动画中途再次点击：直接在当前会话内反向回弹
      stateRef.current.target = targetFace === flipSessionRef.current.outgoing ? 0 : 1;
    } else {
      // 静止态新发起翻转：以当前可见面作为 0° outgoing 面，目标面作为 180° incoming 面
      const outgoing: "front" | "back" = wasBackRef.current ? "back" : "front";
      if (outgoing === targetFace) return;
      const nextSession = {
        outgoing,
        dir: (targetFace === "back" ? 1 : -1) as 1 | -1,
      };
      flipSessionRef.current = nextSession;
      setFlipSession(nextSession);
      stateRef.current.p = 0;
      stateRef.current.v = 0;
      stateRef.current.target = 1;
    }
    startAnimation();
  }, [flipped, startAnimation]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!backContent) return;

    const target = e.target as HTMLElement | null;

    // 检查是否点击了具体的交互子元素（如服务器方格、节点块、图表、药丸等）
    if (target && ignoreFlipSelector) {
      const interactiveEl = target.closest(ignoreFlipSelector);
      if (interactiveEl && interactiveEl !== containerRef.current) {
        return;
      }
    }

    const nextFlipped = !flipped;
    if (controlledFlipped === undefined) {
      setInternalFlipped(nextFlipped);
    }
    onFlipChange?.(nextFlipped);
  };

  return (
    <div
      ref={containerRef}
      className={`tilted-card mao-cluster-tilted-card ${
        isAnimating ? "is-animating" : ""
      } ${className}`}
      style={isAnimating ? { perspective: `${perspective}px` } : undefined}
      onClick={handleClick}
    >
      <div ref={bodyRef} className="tilted-card__body">
        {/* 正面 */}
        <div
          className={`tilted-card__face tilted-card__front ${
            faceFacing === "front" ? "is-active-face" : "is-hidden-face"
          } ${flipSession.outgoing === "front" ? "is-outgoing-face" : "is-incoming-face"}`}
        >
          {children}
        </div>

        {/* 背面 */}
        {backContent && (
          <div
            className={`tilted-card__face tilted-card__back ${
              faceFacing === "back" ? "is-active-face" : "is-hidden-face"
            } ${flipSession.outgoing === "back" ? "is-outgoing-face" : "is-incoming-face"}`}
          >
            {backContent}
          </div>
        )}
      </div>
    </div>
  );
};

export default TiltedCard;
