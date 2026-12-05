import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";

interface SnowOverlayProps {
  enabled: boolean;
  /** "header" renders a 56px feathered top-bar band; "full" covers the entire widget card */
  variant: "header" | "full";
  /** Adjusts particle count */
  density?: "compact" | "wide";
}

interface RoofSnowBankProps {
  enabled: boolean;
  wide?: boolean;
}

interface SnowflakeSpec {
  id: number;
  leftPct: number;
  sizePx: number;
  opacity: number;
  blurPx: number;
  durationSec: number;
  delaySec: number;
  swayMidPx: number;
  swayEndPx: number;
  isNear: boolean;
}

/** Deterministic pseudo-random helper in [0, 1) so flakes & drifts never jump on re-render. */
function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generates an organic, fine-grained snowdrift SVG path piled UPWARD on top of
 * the window's rounded roof (flat base hugging the top edge, bumpy natural ridge on top,
 * smoothly tapering down into the 12px rounded corners).
 */
function buildRoofSnowPaths(width: number, height: number): {
  fillPath: string;
  ridgePath: string;
} {
  const baseY = height;
  const cornerStart = 9;
  const cornerEnd = width - 9;
  const taperLen = 18;
  const steps = Math.max(48, Math.round(width / 8));

  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = cornerStart + t * (cornerEnd - cornerStart);

    // Smooth ease-in/out corner taper so the snow hugs the 12px rounded window corners
    const distL = Math.max(0, x - cornerStart);
    const distR = Math.max(0, cornerEnd - x);
    const edgeFactor = Math.min(1, Math.min(distL, distR) / taperLen);
    const smoothTaper = edgeFactor * edgeFactor * (3 - 2 * edgeFactor);

    // Multi-frequency organic snow-pile harmonics (fine natural bumps, never uniform sine)
    const n1 = Math.sin(x * 0.043 + 0.7) * 0.34;
    const n2 = Math.sin(x * 0.118 + 2.1) * 0.28;
    const n3 = Math.sin(x * 0.235 + 4.3) * 0.22;
    const n4 = Math.sin(x * 0.385 + 1.4) * 0.16;
    const combined = (n1 + n2 + n3 + n4 + 1) * 0.5; // roughly [0, 1]

    // Slim, delicate organic snowbank sitting ~1.2px to ~4.6px above the roof
    const rawH = 1.2 + Math.max(0, Math.min(1, combined)) * 3.4;
    const h = rawH * smoothTaper;
    const y = Math.round((baseY - h) * 100) / 100;
    pts.push({ x: Math.round(x * 100) / 100, y });
  }

  // Build smooth quadratic Bezier ridge curve through midpoints
  let ridge = `M ${pts[0].x} ${baseY} L ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = Math.round(((pts[i].x + pts[i + 1].x) / 2) * 100) / 100;
    const midY = Math.round(((pts[i].y + pts[i + 1].y) / 2) * 100) / 100;
    ridge += ` Q ${pts[i].x} ${pts[i].y} ${midX} ${midY}`;
  }
  const last = pts[pts.length - 1];
  ridge += ` L ${last.x} ${last.y} L ${last.x} ${baseY}`;

  // Ridge stroke omits the vertical endpoints to keep corners feather-soft
  let strokeOnly = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = Math.round(((pts[i].x + pts[i + 1].x) / 2) * 100) / 100;
    const midY = Math.round(((pts[i].y + pts[i + 1].y) / 2) * 100) / 100;
    strokeOnly += ` Q ${pts[i].x} ${pts[i].y} ${midX} ${midY}`;
  }
  strokeOnly += ` L ${last.x} ${last.y}`;

  return {
    fillPath: `${ridge} Z`,
    ridgePath: strokeOnly,
  };
}

function buildFlakes(count: number, variant: "header" | "full"): SnowflakeSpec[] {
  const flakes: SnowflakeSpec[] = [];
  const isFull = variant === "full";

  for (let i = 0; i < count; i++) {
    const slot = (i + 0.15 + seededUnit(i + 11) * 0.7) / count;
    const leftPct = Math.round((2 + slot * 96) * 10) / 10;

    const tierRoll = seededUnit(i * 3 + 5);
    const tier = tierRoll < 0.34 ? 0 : tierRoll < 0.74 ? 1 : 2;

    let sizePx: number;
    let opacity: number;
    let blurPx: number;
    let durationSec: number;

    if (tier === 0) {
      sizePx = 2.8 + seededUnit(i * 7 + 1) * 1.3;
      opacity = 0.22 + seededUnit(i * 7 + 2) * 0.16;
      blurPx = 1.05;
      durationSec = (isFull ? 11.5 : 9.2) + seededUnit(i * 7 + 3) * 4.2;
    } else if (tier === 1) {
      sizePx = 2.0 + seededUnit(i * 7 + 1) * 0.9;
      opacity = 0.44 + seededUnit(i * 7 + 2) * 0.2;
      blurPx = 0.35;
      durationSec = (isFull ? 8.2 : 6.6) + seededUnit(i * 7 + 3) * 3.0;
    } else {
      sizePx = 1.5 + seededUnit(i * 7 + 1) * 0.8;
      opacity = 0.66 + seededUnit(i * 7 + 2) * 0.22;
      blurPx = 0;
      durationSec = (isFull ? 6.2 : 5.0) + seededUnit(i * 7 + 3) * 2.2;
    }

    const driftSign = seededUnit(i * 5 + 19) > 0.32 ? 1 : -1;
    const swayAmp = (5 + seededUnit(i * 5 + 23) * (isFull ? 14 : 9)) * driftSign;
    const swayMidPx = Math.round(swayAmp * 0.55);
    const swayEndPx = Math.round(swayAmp);
    const delaySec = -(seededUnit(i * 13 + 31) * durationSec);

    flakes.push({
      id: i,
      leftPct,
      sizePx: Math.round(sizePx * 10) / 10,
      opacity: Math.round(opacity * 100) / 100,
      blurPx,
      durationSec: Math.round(durationSec * 100) / 100,
      delaySec: Math.round(delaySec * 100) / 100,
      swayMidPx,
      swayEndPx,
      isNear: tier === 2,
    });
  }

  return flakes;
}

/**
 * Upward snowbank resting directly ON TOP of the window's rounded outer roof
 * inside the transparent 12px sky strip (matching the Antigravity snow-roof style).
 */
export function RoofSnowBank({ enabled, wide = false }: RoofSnowBankProps) {
  const uid = useId().replace(/:/g, "");
  const fillGradId = `roofSnowFill-${uid}`;
  const ridgeGradId = `roofSnowRidge-${uid}`;

  const svgWidth = wide ? 840 : 340;
  const svgHeight = 8;

  const { fillPath, ridgePath } = useMemo(
    () => buildRoofSnowPaths(svgWidth, svgHeight),
    [svgWidth, svgHeight]
  );

  // Subtle falling sky specks drifting down right onto the snow roof
  const skySpecks = useMemo(() => {
    const cnt = wide ? 10 : 5;
    return Array.from({ length: cnt }, (_, i) => {
      const slot = (i + 0.2 + seededUnit(i + 41) * 0.6) / cnt;
      const leftPct = Math.round((5 + slot * 90) * 10) / 10;
      const sizePx = Math.round((1.3 + seededUnit(i + 53) * 1.0) * 10) / 10;
      const durationSec = Math.round((3.4 + seededUnit(i + 67) * 2.4) * 10) / 10;
      const delaySec = -Math.round(seededUnit(i + 79) * durationSec * 10) / 10;
      return { id: i, leftPct, sizePx, durationSec, delaySec };
    });
  }, [wide]);

  if (!enabled) return null;

  return (
    <div className="snow-roof-band" aria-hidden="true">
      {skySpecks.map((s) => (
        <span
          key={s.id}
          className="snow-sky-speck"
          style={{
            left: `${s.leftPct}%`,
            width: `${s.sizePx}px`,
            height: `${s.sizePx}px`,
            animationDuration: `${s.durationSec}s`,
            animationDelay: `${s.delaySec}s`,
          }}
        />
      ))}
      <svg
        className="snow-roof-svg"
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <linearGradient id={fillGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#eff6ff" stopOpacity="0.92" />
            <stop offset="55%" stopColor="#dbeafe" stopOpacity="0.78" />
            <stop offset="100%" stopColor="#bfdbfe" stopOpacity="0.62" />
          </linearGradient>
          <linearGradient id={ridgeGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.55" />
            <stop offset="50%" stopColor="#bfdbfe" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.55" />
          </linearGradient>
        </defs>

        <path d={fillPath} fill={`url(#${fillGradId})`} />
        <path
          d={ridgePath}
          fill="none"
          stroke={`url(#${ridgeGradId})`}
          strokeWidth="1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function SnowOverlay({
  enabled,
  variant,
  density = "compact",
}: SnowOverlayProps) {
  const [pageHidden, setPageHidden] = useState(
    () => typeof document !== "undefined" && document.visibilityState === "hidden"
  );

  useEffect(() => {
    if (!enabled) return;
    const onVisibilityChange = () => {
      setPageHidden(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [enabled]);

  const count = variant === "full" ? 18 : density === "wide" ? 24 : 13;
  const flakes = useMemo(() => buildFlakes(count, variant), [count, variant]);

  if (!enabled) return null;

  return (
    <div
      className={`snow-overlay ${variant === "full" ? "is-full" : "is-header"} ${
        pageHidden ? "is-paused" : ""
      }`}
      aria-hidden="true"
    >
      {flakes.map((flake) => (
        <span
          key={flake.id}
          className={`snow-flake ${flake.isNear ? "is-near" : ""}`}
          style={
            {
              left: `${flake.leftPct}%`,
              width: `${flake.sizePx}px`,
              height: `${flake.sizePx}px`,
              opacity: flake.opacity,
              filter: flake.blurPx > 0 ? `blur(${flake.blurPx}px)` : undefined,
              animationDuration: `${flake.durationSec}s`,
              animationDelay: `${flake.delaySec}s`,
              "--sx-mid": `${flake.swayMidPx}px`,
              "--sx-end": `${flake.swayEndPx}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
