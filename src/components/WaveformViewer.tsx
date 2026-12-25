import type { BusRadix, WaveformResult } from "../verilog/types.ts";

interface WaveformViewerProps {
  trace: WaveformResult;
  radix: BusRadix;
  zoom: number;
}

function formatBus(val: number, width: number, radix: BusRadix): string {
  const unsigned = val >>> 0;
  if (radix === "DEC") return String(unsigned);
  if (radix === "BIN") return unsigned.toString(2).padStart(width, "0");
  const hexLen = Math.ceil(width / 4);
  return `0x${unsigned.toString(16).toUpperCase().padStart(hexLen, "0")}`;
}

export default function WaveformViewer({ trace, radix, zoom }: WaveformViewerProps) {
  const labelW = 112;
  const cycleW = Math.round(58 * zoom);
  const rowH = 42;

  const rows: Array<{
    name: string;
    width: number;
    color: string;
    isClk?: boolean;
    bits: number[];
    dir: string;
  }> = [];

  if (trace.clockName) {
    rows.push({
      name: trace.clockName,
      width: 1,
      color: "#fbbf24",
      isClk: true,
      bits: trace.clkWave,
      dir: "CLK",
    });
  }

  for (const s of trace.signals) {
    if (s.name === trace.clockName) continue;
    const color =
      s.direction === "input"
        ? "#38bdf8"
        : s.direction === "output"
          ? s.width > 1
            ? "#f97316"
            : "#34d399"
          : "#c084fc";
    rows.push({
      name: s.width > 1 ? `${s.name}[${s.msb}:${s.lsb}]` : s.name,
      width: s.width,
      color,
      bits: trace.samples[s.name] ?? [],
      dir: s.direction === "input" ? "IN" : s.direction === "output" ? "OUT" : "REG",
    });
  }

  const svgW = labelW + trace.cycles * cycleW + 20;
  const svgH = rows.length * rowH + 34;

  return (
    <div className="wave-stage">
      <svg viewBox={`0 0 ${svgW} ${svgH}`} width={svgW} role="img" aria-label="Digital logic waveform viewer">
        {/* Cycle columns */}
        {Array.from({ length: trace.cycles }, (_, c) => {
          const x = labelW + c * cycleW;
          return (
            <g key={c}>
              <line x1={x} y1={8} x2={x} y2={svgH - 22} stroke="var(--grid-line)" strokeDasharray="3 3" />
              <text x={x + cycleW / 2} y={svgH - 6} textAnchor="middle" fill="var(--text-dim)" fontSize="10" fontFamily="Consolas, monospace">
                T{c} ({c * 10}ns)
              </text>
            </g>
          );
        })}

        {rows.map((row, rIdx) => {
          const yTop = 14 + rIdx * rowH;
          const yHigh = yTop + 7;
          const yMid = yTop + 18;
          const yLow = yTop + 29;

          if (row.width === 1) {
            const stepW = row.isClk ? cycleW / 2 : cycleW;
            let d = `M ${labelW} ${row.bits[0] ? yHigh : yLow}`;
            for (let i = 0; i < row.bits.length; i++) {
              const x0 = labelW + i * stepW;
              const x1 = x0 + stepW;
              const y = row.bits[i] ? yHigh : yLow;
              if (i > 0) d += ` L ${x0} ${y}`;
              d += ` L ${x1} ${y}`;
            }
            return (
              <g key={row.name}>
                <text x={10} y={yMid + 4} fill={row.color} fontSize="11.5" fontWeight="700" fontFamily="Consolas, monospace">
                  {row.name}
                </text>
                <line x1={labelW} y1={yLow + 6} x2={svgW - 14} y2={yLow + 6} stroke="var(--grid-line)" />
                <path d={d} fill="none" stroke={row.color} strokeWidth="2.2" />
              </g>
            );
          }

          // Multi-bit diamond bus packet rendering
          return (
            <g key={row.name}>
              <text x={10} y={yMid + 4} fill={row.color} fontSize="11.5" fontWeight="700" fontFamily="Consolas, monospace">
                {row.name}
              </text>
              <line x1={labelW} y1={yLow + 6} x2={svgW - 14} y2={yLow + 6} stroke="var(--grid-line)" />
              {row.bits.map((val, c) => {
                const x0 = labelW + c * cycleW;
                const x1 = x0 + cycleW;
                const slant = Math.min(6, cycleW * 0.14);
                const poly = `${x0},${yMid} ${x0 + slant},${yHigh} ${x1 - slant},${yHigh} ${x1},${yMid} ${x1 - slant},${yLow} ${x0 + slant},${yLow}`;
                return (
                  <g key={c}>
                    <polygon points={poly} fill={row.color} fillOpacity="0.13" stroke={row.color} strokeWidth="1.6" />
                    <text x={(x0 + x1) / 2} y={yMid + 4} textAnchor="middle" fill="var(--text)" fontSize="10.5" fontWeight="600" fontFamily="Consolas, monospace">
                      {formatBus(val, row.width, radix)}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
