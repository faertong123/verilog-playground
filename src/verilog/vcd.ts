import type { WaveformResult } from "./types.ts";

const ID_CHARS = "!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";

function makeVcdId(index: number): string {
  let n = index;
  let id = "";
  do {
    id = ID_CHARS[n % ID_CHARS.length] + id;
    n = Math.floor(n / ID_CHARS.length) - 1;
  } while (n >= 0);
  return id;
}

/**
 * Exports a simulation waveform trace to IEEE-1364 Value Change Dump (.vcd) format,
 * ready to open in GTKWave, Surfer, or WaveDrom.
 */
function safeVcdIdent(name: string, fallback: string): string {
  const cleaned = name.replace(/[\r\n\t\s]+/g, "_");
  if (!cleaned || cleaned === "$end" || cleaned.startsWith("$")) return fallback;
  return cleaned;
}

function clampWidth(width: number): number {
  return Number.isFinite(width) ? Math.min(32, Math.max(1, Math.trunc(width))) : 1;
}

export function exportToVcd(trace: WaveformResult): string {
  const safeCycles = Number.isFinite(trace.cycles) ? Math.min(1024, Math.max(0, Math.trunc(trace.cycles))) : 0;
  const lines: string[] = [
    "$date",
    `  ${new Date().toISOString()}`,
    "$end",
    "$version",
    "  verilog-playground (MITNC-1.0)",
    "$end",
    "$timescale 1ns $end",
    `$scope module ${safeVcdIdent(trace.moduleName, "top")} $end`,
  ];

  const ids = new Map<string, string>();
  trace.signals.forEach((s, idx) => {
    const id = makeVcdId(idx);
    ids.set(s.name, id);
    const kind = s.kind === "reg" ? "reg" : "wire";
    lines.push(`$var ${kind} ${clampWidth(s.width)} ${id} ${safeVcdIdent(s.name, `sig_${idx}`)} $end`);
  });

  lines.push("$upscope $end", "$enddefinitions $end", "$dumpvars");

  const emitVal = (name: string, width: number, val: number) => {
    const id = ids.get(name)!;
    const w = clampWidth(width);
    if (w === 1) {
      lines.push(`${val & 1}${id}`);
    } else {
      lines.push(`b${(val >>> 0).toString(2).padStart(w, "0")} ${id}`);
    }
  };

  for (const s of trace.signals) {
    emitVal(s.name, s.width, trace.samples[s.name]?.[0] ?? 0);
  }
  lines.push("$end");

  const prev = new Map<string, number>();
  for (const s of trace.signals) prev.set(s.name, trace.samples[s.name]?.[0] ?? 0);

  for (let c = 0; c < safeCycles; c++) {
    lines.push(`#${c * 10}`);
    for (const s of trace.signals) {
      const val = s.name === trace.clockName ? 1 : (trace.samples[s.name]?.[c] ?? 0);
      if (val !== prev.get(s.name)) {
        emitVal(s.name, s.width, val);
        prev.set(s.name, val);
      }
    }
    if (trace.clockName) {
      lines.push(`#${c * 10 + 5}`);
      emitVal(trace.clockName, 1, 0);
      prev.set(trace.clockName, 0);
    }
  }

  return lines.join("\n") + "\n";
}
