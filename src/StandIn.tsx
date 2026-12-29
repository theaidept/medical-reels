import { AbsoluteFill, random, useCurrentFrame, useVideoConfig } from "remotion";

// Stand-in footage: drifting blood cells, plus a 10-bit frame code used by the parity test.
export const StandIn: React.FC<{ code?: boolean }> = ({ code = true }) => {
  const f = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const cells = Array.from({ length: 26 }, (_, i) => {
    const speed = 3 + random(`s${i}`) * 6;
    const r = 50 + random(`r${i}`) * 90;
    const x = ((random(`x${i}`) * (width + 400) + f * speed) % (width + 400)) - 200;
    const y = random(`y${i}`) * height + Math.sin(f / 22 + i) * 30;
    return { x, y, r, rot: f * (random(`q${i}`) - 0.5) * 2, depth: random(`d${i}`) };
  });
  return (
    <AbsoluteFill style={{ background: "radial-gradient(circle at 50% 40%, #7d1424, #2a0610)" }}>
      <svg width={width} height={height}>
        {cells.map((c, i) => (
          <g key={i} transform={`translate(${c.x} ${c.y}) rotate(${c.rot})`} opacity={0.55 + c.depth * 0.45}>
            <ellipse rx={c.r} ry={c.r * 0.72} fill="#d8384a" />
            <ellipse rx={c.r * 0.5} ry={c.r * 0.32} fill="#a81f34" />
          </g>
        ))}
        {code && Array.from({ length: 10 }, (_, b) => (
          <rect key={b} x={width / 2 - 250 + b * 50} y={height / 2 - 25} width={50} height={50} fill={(f >> (9 - b)) & 1 ? "#fff" : "#000"} />
        ))}
      </svg>
    </AbsoluteFill>
  );
};
