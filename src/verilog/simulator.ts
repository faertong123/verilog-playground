import { parseVerilog } from "./parser.ts";
import {
  VerilogError,
  type AssignLhs,
  type Expr,
  type SignalDecl,
  type Stmt,
  type StimulusMap,
  type VerilogModule,
  type WaveformResult,
} from "./types.ts";

const MAX_EVAL_DEPTH = 64;

function maskWidth(value: number, width: number): number {
  const w = Math.min(32, Math.max(1, Number.isFinite(width) ? Math.trunc(width) : 1));
  if (w >= 32) return value >>> 0;
  return (value & ((1 << w) - 1)) >>> 0;
}

interface SimState {
  values: Map<string, number>;
  sigMap: Map<string, SignalDecl>;
  paramMap: Map<string, { value: number; width: number }>;
  widthCache: WeakMap<Expr, number>;
  warnings: string[];
  pendingNonBlocking: Array<{ name: string; value: number; msb?: number; lsb?: number }>;
}

function getBitOffset(sig: SignalDecl, bitIdx: number): number {
  return sig.msb >= sig.lsb ? bitIdx - sig.lsb : sig.lsb - bitIdx;
}

function getSignalWidth(expr: Expr, state: SimState, depth = 0): number {
  if (depth > MAX_EVAL_DEPTH) {
    throw new VerilogError("Expression nesting depth exceeded (64)", expr.line, 1);
  }
  const cached = state.widthCache.get(expr);
  if (cached !== undefined) return cached;

  let w: number;
  switch (expr.type) {
    case "number":
      w = expr.width;
      break;
    case "ident":
      w = state.sigMap.get(expr.name)?.width ?? state.paramMap.get(expr.name)?.width ?? 32;
      break;
    case "index":
      w = 1;
      break;
    case "slice": {
      const m = evalExpr(expr.msb, state, undefined, depth + 1).value;
      const l = evalExpr(expr.lsb, state, undefined, depth + 1).value;
      w = Math.min(32, Math.max(1, Math.abs(m - l) + 1));
      break;
    }
    case "concat":
      w = Math.min(32, Math.max(1, expr.items.reduce((acc, it) => acc + getSignalWidth(it, state, depth + 1), 0)));
      break;
    case "unary":
      w = expr.op === "!" ? 1 : getSignalWidth(expr.operand, state, depth + 1);
      break;
    case "binary":
      if (["==", "!=", "<", "<=", ">", ">=", "&&", "||"].includes(expr.op)) w = 1;
      else w = Math.max(getSignalWidth(expr.left, state, depth + 1), getSignalWidth(expr.right, state, depth + 1));
      break;
    case "ternary":
      w = Math.max(
        getSignalWidth(expr.thenExpr, state, depth + 1),
        getSignalWidth(expr.elseExpr, state, depth + 1)
      );
      break;
  }
  state.widthCache.set(expr, w);
  return w;
}

function evalExpr(
  expr: Expr,
  state: SimState,
  targetWidth?: number,
  depth = 0
): { value: number; width: number } {
  if (depth > MAX_EVAL_DEPTH) {
    throw new VerilogError("Expression recursion depth exceeded (64)", expr.line, 1);
  }
  switch (expr.type) {
    case "number":
      return { value: maskWidth(expr.value, expr.width), width: expr.width };
    case "ident": {
      if (state.sigMap.has(expr.name)) {
        const s = state.sigMap.get(expr.name)!;
        return { value: maskWidth(state.values.get(expr.name) ?? 0, s.width), width: s.width };
      }
      if (state.paramMap.has(expr.name)) {
        const p = state.paramMap.get(expr.name)!;
        return { value: maskWidth(p.value, p.width), width: p.width };
      }
      throw new VerilogError(`Undeclared identifier '${expr.name}'`, expr.line, 1);
    }
    case "index": {
      const s = state.sigMap.get(expr.name);
      if (!s) throw new VerilogError(`Undeclared signal '${expr.name}'`, expr.line, 1);
      const raw = state.values.get(expr.name) ?? 0;
      const idx = evalExpr(expr.index, state, undefined, depth + 1).value;
      const shift = getBitOffset(s, idx);
      if (shift < 0 || shift >= s.width) return { value: 0, width: 1 };
      return { value: (raw >>> shift) & 1, width: 1 };
    }
    case "slice": {
      const s = state.sigMap.get(expr.name);
      if (!s) throw new VerilogError(`Undeclared signal '${expr.name}'`, expr.line, 1);
      const raw = state.values.get(expr.name) ?? 0;
      const msb = evalExpr(expr.msb, state, undefined, depth + 1).value;
      const lsb = evalExpr(expr.lsb, state, undefined, depth + 1).value;
      if (s.msb > s.lsb && msb < lsb) {
        throw new VerilogError(`Reversed bit-slice ${expr.name}[${msb}:${lsb}] for descending range [${s.msb}:${s.lsb}]`, expr.line, 1);
      }
      if (s.msb < s.lsb && msb > lsb) {
        throw new VerilogError(`Reversed bit-slice ${expr.name}[${msb}:${lsb}] for ascending range [${s.msb}:${s.lsb}]`, expr.line, 1);
      }
      const shift = getBitOffset(s, lsb);
      const w = Math.abs(msb - lsb) + 1;
      if (shift < 0 || shift >= 32) return { value: 0, width: w };
      return { value: maskWidth(raw >>> shift, w), width: w };
    }
    case "concat": {
      let acc = 0;
      let totalW = 0;
      for (const item of expr.items) {
        const v = evalExpr(item, state, undefined, depth + 1);
        const w = Math.min(32, Math.max(1, v.width));
        if (w >= 32) {
          acc = maskWidth(v.value, 32);
        } else {
          acc = ((acc << w) | maskWidth(v.value, w)) >>> 0;
        }
        totalW += w;
      }
      if (totalW > 32) {
        state.warnings.push(`Concatenation width (${totalW} bits) exceeds 32-bit simulator limit; MSBs truncated.`);
      }
      return { value: maskWidth(acc, totalW), width: Math.min(32, Math.max(1, totalW)) };
    }
    case "unary": {
      const v = evalExpr(expr.operand, state, targetWidth, depth + 1);
      if (expr.op === "!") return { value: v.value === 0 ? 1 : 0, width: 1 };
      if (expr.op === "~") return { value: maskWidth(~v.value, targetWidth ?? v.width), width: targetWidth ?? v.width };
      if (expr.op === "-") return { value: maskWidth(-v.value, targetWidth ?? v.width), width: targetWidth ?? v.width };
      return v;
    }
    case "binary": {
      const isCmpOrLog = ["==", "!=", "<", "<=", ">", ">=", "&&", "||"].includes(expr.op);
      const isShift = expr.op === "<<" || expr.op === ">>";
      const opTarget = isCmpOrLog ? undefined : targetWidth;
      const l = evalExpr(expr.left, state, isShift ? opTarget : opTarget, depth + 1);
      const r = evalExpr(expr.right, state, isShift ? undefined : opTarget, depth + 1);
      const w = Math.min(32, Math.max(l.width, r.width, opTarget ?? 1));
      switch (expr.op) {
        case "+": return { value: maskWidth(l.value + r.value, w), width: w };
        case "-": return { value: maskWidth(l.value - r.value, w), width: w };
        case "*": return { value: maskWidth(Math.imul(l.value, r.value), w), width: w };
        case "&": return { value: maskWidth(l.value & r.value, w), width: w };
        case "|": return { value: maskWidth(l.value | r.value, w), width: w };
        case "^": return { value: maskWidth(l.value ^ r.value, w), width: w };
        case "<<": return { value: r.value >= 32 ? 0 : maskWidth(l.value << r.value, opTarget ?? l.width), width: opTarget ?? l.width };
        case ">>": return { value: r.value >= 32 ? 0 : maskWidth(l.value >>> r.value, opTarget ?? l.width), width: opTarget ?? l.width };
        case "==": return { value: l.value === r.value ? 1 : 0, width: 1 };
        case "!=": return { value: l.value !== r.value ? 1 : 0, width: 1 };
        case "<": return { value: l.value < r.value ? 1 : 0, width: 1 };
        case "<=": return { value: l.value <= r.value ? 1 : 0, width: 1 };
        case ">": return { value: l.value > r.value ? 1 : 0, width: 1 };
        case ">=": return { value: l.value >= r.value ? 1 : 0, width: 1 };
        case "&&": return { value: l.value !== 0 && r.value !== 0 ? 1 : 0, width: 1 };
        case "||": return { value: l.value !== 0 || r.value !== 0 ? 1 : 0, width: 1 };
      }
    }
    case "ternary": {
      const c = evalExpr(expr.cond, state, undefined, depth + 1).value;
      const chosen =
        c !== 0
          ? evalExpr(expr.thenExpr, state, targetWidth, depth + 1)
          : evalExpr(expr.elseExpr, state, targetWidth, depth + 1);
      const outW =
        targetWidth ??
        Math.max(
          getSignalWidth(expr.thenExpr, state, depth + 1),
          getSignalWidth(expr.elseExpr, state, depth + 1)
        );
      return { value: maskWidth(chosen.value, outW), width: outW };
    }
  }
}

function writeTarget(
  state: SimState,
  name: string,
  val: number,
  msb?: number,
  lsb?: number
): boolean {
  const sig = state.sigMap.get(name);
  if (!sig) throw new VerilogError(`Undeclared assignment target '${name}'`, 1, 1);
  const prev = state.values.get(name) ?? 0;
  let next: number;
  if (msb !== undefined && lsb !== undefined) {
    if (sig.msb > sig.lsb && msb < lsb) {
      throw new VerilogError(`Reversed LHS slice ${name}[${msb}:${lsb}] for [${sig.msb}:${sig.lsb}]`, 1, 1);
    }
    if (sig.msb < sig.lsb && msb > lsb) {
      throw new VerilogError(`Reversed LHS slice ${name}[${msb}:${lsb}] for [${sig.msb}:${sig.lsb}]`, 1, 1);
    }
    const shift = getBitOffset(sig, lsb);
    const sliceW = Math.abs(msb - lsb) + 1;
    if (shift < 0 || shift >= sig.width) return false;
    const fieldMask = (maskWidth(0xffffffff, sliceW) << shift) >>> 0;
    const inserted = (maskWidth(val, sliceW) << shift) >>> 0;
    next = maskWidth((prev & ~fieldMask) | inserted, sig.width);
  } else {
    next = maskWidth(val, sig.width);
  }
  state.values.set(name, next);
  return next !== prev;
}

function evalLhsRange(lhs: AssignLhs, state: SimState): { msb?: number; lsb?: number } {
  if (lhs.msb === undefined || lhs.lsb === undefined) return {};
  return { msb: evalExpr(lhs.msb, state).value, lsb: evalExpr(lhs.lsb, state).value };
}

function execStmt(stmt: Stmt, state: SimState, depth = 0): boolean {
  if (depth > MAX_EVAL_DEPTH) {
    throw new VerilogError("Statement recursion depth exceeded (64)", stmt.line, 1);
  }
  switch (stmt.type) {
    case "block": {
      let changed = false;
      for (const s of stmt.stmts) {
        if (execStmt(s, state, depth + 1)) changed = true;
      }
      return changed;
    }
    case "assign": {
      const targetSig = state.sigMap.get(stmt.lhs.name);
      const range = evalLhsRange(stmt.lhs, state);
      const lhsWidth =
        range.msb !== undefined && range.lsb !== undefined
          ? Math.abs(range.msb - range.lsb) + 1
          : targetSig?.width;
      const rhsVal = evalExpr(stmt.expr, state, lhsWidth, depth + 1).value;
      if (stmt.blocking) {
        return writeTarget(state, stmt.lhs.name, rhsVal, range.msb, range.lsb);
      }
      state.pendingNonBlocking.push({
        name: stmt.lhs.name,
        value: rhsVal,
        msb: range.msb,
        lsb: range.lsb,
      });
      return false;
    }
    case "if": {
      if (evalExpr(stmt.cond, state, undefined, depth + 1).value !== 0) {
        return execStmt(stmt.thenStmt, state, depth + 1);
      }
      if (stmt.elseStmt) return execStmt(stmt.elseStmt, state, depth + 1);
      return false;
    }
    case "case": {
      const sel = evalExpr(stmt.expr, state, undefined, depth + 1).value;
      for (const item of stmt.items) {
        if (item.match.some((m) => evalExpr(m, state, undefined, depth + 1).value === sel)) {
          return execStmt(item.stmt, state, depth + 1);
        }
      }
      if (stmt.defaultStmt) return execStmt(stmt.defaultStmt, state, depth + 1);
      return false;
    }
  }
}

function commitNonBlocking(state: SimState): boolean {
  let changed = false;
  for (const upd of state.pendingNonBlocking) {
    if (writeTarget(state, upd.name, upd.value, upd.msb, upd.lsb)) changed = true;
  }
  state.pendingNonBlocking.length = 0;
  return changed;
}

function settleCombinational(mod: VerilogModule, state: SimState) {
  const MAX_ITER = 24;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    let changed = false;
    for (const a of mod.assigns) {
      const targetSig = state.sigMap.get(a.lhs.name);
      const range = evalLhsRange(a.lhs, state);
      const lhsW =
        range.msb !== undefined && range.lsb !== undefined
          ? Math.abs(range.msb - range.lsb) + 1
          : targetSig?.width;
      const val = evalExpr(a.expr, state, lhsW).value;
      if (writeTarget(state, a.lhs.name, val, range.msb, range.lsb)) changed = true;
    }
    for (const blk of mod.alwaysBlocks) {
      if (blk.sensitivity === "comb") {
        if (execStmt(blk.body, state)) changed = true;
      }
    }
    if (commitNonBlocking(state)) changed = true;
    if (!changed) return;
  }
  state.warnings.push("Combinational loop detected (settled at iteration cap 24).");
}

export function simulateVerilog(
  source: string,
  stimulus: StimulusMap = {},
  requestedCycles = 12
): WaveformResult {
  const mod = parseVerilog(source);
  const safeReq = Number.isFinite(requestedCycles) ? requestedCycles : 12;
  const cycles = Math.min(32, Math.max(1, Math.round(safeReq)));

  const sigMap = new Map<string, SignalDecl>();
  const values = new Map<string, number>();
  for (const s of mod.signals) {
    sigMap.set(s.name, s);
    values.set(s.name, 0);
  }
  const paramMap = new Map<string, { value: number; width: number }>();
  for (const p of mod.parameters) {
    paramMap.set(p.name, { value: p.value, width: p.width });
  }

  const state: SimState = {
    values,
    sigMap,
    paramMap,
    widthCache: new WeakMap(),
    warnings: [],
    pendingNonBlocking: [],
  };
  const samples: Record<string, number[]> = Object.create(null);
  for (const s of mod.signals) samples[s.name] = [];

  const seqBlocks = mod.alwaysBlocks.filter(
    (b) => b.sensitivity === "posedge" || b.sensitivity === "negedge"
  );
  const clockName = seqBlocks[0]?.clockName ?? null;
  if (seqBlocks.some((b) => b.sensitivity === "negedge")) {
    state.warnings.push("Note: negedge always block is sampled on the falling phase of the cycle.");
  }

  const applyInputs = (c: number) => {
    for (const s of mod.signals) {
      if (s.direction !== "input" || s.name === clockName) continue;
      const arr = Object.hasOwn(stimulus, s.name) ? stimulus[s.name] : undefined;
      const v = arr ? (arr[c] ?? arr[arr.length - 1] ?? 0) : 0;
      values.set(s.name, maskWidth(v, s.width));
    }
  };

  for (let c = 0; c < cycles; c++) {
    applyInputs(c);
    settleCombinational(mod, state);

    const posBlocks = seqBlocks.filter((b) => b.sensitivity === "posedge");
    const negBlocks = seqBlocks.filter((b) => b.sensitivity === "negedge");

    if (posBlocks.length > 0) {
      if (clockName) values.set(clockName, 1);
      for (const blk of posBlocks) execStmt(blk.body, state);
      commitNonBlocking(state);
      settleCombinational(mod, state);
    }
    if (negBlocks.length > 0) {
      if (clockName) values.set(clockName, 0);
      for (const blk of negBlocks) execStmt(blk.body, state);
      commitNonBlocking(state);
      settleCombinational(mod, state);
    }

    for (const s of mod.signals) {
      samples[s.name].push(maskWidth(values.get(s.name) ?? 0, s.width));
    }
    if (clockName) values.set(clockName, 0);
  }

  const clkWave: Array<0 | 1> = Array.from({ length: cycles * 2 }, (_, i) => (i % 2 === 0 ? 1 : 0));

  return {
    moduleName: mod.name,
    cycles,
    clockName,
    signals: mod.signals,
    samples,
    clkWave,
    warnings: Array.from(new Set(state.warnings)),
  };
}
