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

function maskWidth(value: number, width: number): number {
  const w = Math.min(32, Math.max(1, width));
  if (w >= 32) return value >>> 0;
  return (value & ((1 << w) - 1)) >>> 0;
}

interface SimState {
  values: Map<string, number>;
  sigMap: Map<string, SignalDecl>;
  paramMap: Map<string, { value: number; width: number }>;
  pendingNonBlocking: Array<{ name: string; value: number; msb?: number; lsb?: number }>;
}

function getSignalWidth(expr: Expr, state: SimState): number {
  switch (expr.type) {
    case "number":
      return expr.width;
    case "ident":
      return state.sigMap.get(expr.name)?.width ?? state.paramMap.get(expr.name)?.width ?? 32;
    case "index":
      return 1;
    case "slice": {
      const m = evalExpr(expr.msb, state).value;
      const l = evalExpr(expr.lsb, state).value;
      return Math.abs(m - l) + 1;
    }
    case "concat":
      return expr.items.reduce((acc, it) => acc + getSignalWidth(it, state), 0);
    case "unary":
      return expr.op === "!" ? 1 : getSignalWidth(expr.operand, state);
    case "binary":
      if (["==", "!=", "<", "<=", ">", ">=", "&&", "||"].includes(expr.op)) return 1;
      return Math.max(getSignalWidth(expr.left, state), getSignalWidth(expr.right, state));
    case "ternary":
      return Math.max(getSignalWidth(expr.thenExpr, state), getSignalWidth(expr.elseExpr, state));
  }
}

function evalExpr(expr: Expr, state: SimState): { value: number; width: number } {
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
      const idx = evalExpr(expr.index, state).value;
      const shift = idx - s.lsb;
      if (shift < 0 || shift >= 32) return { value: 0, width: 1 };
      return { value: (raw >>> shift) & 1, width: 1 };
    }
    case "slice": {
      const s = state.sigMap.get(expr.name);
      if (!s) throw new VerilogError(`Undeclared signal '${expr.name}'`, expr.line, 1);
      const raw = state.values.get(expr.name) ?? 0;
      const msb = evalExpr(expr.msb, state).value;
      const lsb = evalExpr(expr.lsb, state).value;
      const hi = Math.max(msb, lsb);
      const lo = Math.min(msb, lsb);
      const w = hi - lo + 1;
      return { value: maskWidth(raw >>> (lo - s.lsb), w), width: w };
    }
    case "concat": {
      let acc = 0;
      let totalW = 0;
      for (const item of expr.items) {
        const v = evalExpr(item, state);
        const w = Math.min(32, Math.max(1, v.width));
        acc = ((acc << w) | maskWidth(v.value, w)) >>> 0;
        totalW += w;
      }
      return { value: maskWidth(acc, totalW), width: Math.min(32, Math.max(1, totalW)) };
    }
    case "unary": {
      const v = evalExpr(expr.operand, state);
      if (expr.op === "!") return { value: v.value === 0 ? 1 : 0, width: 1 };
      if (expr.op === "~") return { value: maskWidth(~v.value, v.width), width: v.width };
      if (expr.op === "-") return { value: maskWidth(-v.value, v.width), width: v.width };
      return v;
    }
    case "binary": {
      const l = evalExpr(expr.left, state);
      const r = evalExpr(expr.right, state);
      const w = Math.max(l.width, r.width);
      switch (expr.op) {
        case "+": return { value: maskWidth(l.value + r.value, w), width: w };
        case "-": return { value: maskWidth(l.value - r.value, w), width: w };
        case "*": return { value: maskWidth(Math.imul(l.value, r.value), w), width: w };
        case "&": return { value: maskWidth(l.value & r.value, w), width: w };
        case "|": return { value: maskWidth(l.value | r.value, w), width: w };
        case "^": return { value: maskWidth(l.value ^ r.value, w), width: w };
        case "<<": return { value: maskWidth(l.value << r.value, l.width), width: l.width };
        case ">>": return { value: maskWidth(l.value >>> r.value, l.width), width: l.width };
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
      const c = evalExpr(expr.cond, state).value;
      const chosen = c !== 0 ? evalExpr(expr.thenExpr, state) : evalExpr(expr.elseExpr, state);
      return { value: chosen.value, width: Math.max(getSignalWidth(expr.thenExpr, state), getSignalWidth(expr.elseExpr, state)) };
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
    const hi = Math.max(msb, lsb);
    const lo = Math.min(msb, lsb);
    const sliceW = hi - lo + 1;
    const shift = lo - sig.lsb;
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

function execStmt(stmt: Stmt, state: SimState): boolean {
  switch (stmt.type) {
    case "block": {
      let changed = false;
      for (const s of stmt.stmts) {
        if (execStmt(s, state)) changed = true;
      }
      return changed;
    }
    case "assign": {
      const rhsVal = evalExpr(stmt.expr, state).value;
      const range = evalLhsRange(stmt.lhs, state);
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
      if (evalExpr(stmt.cond, state).value !== 0) {
        return execStmt(stmt.thenStmt, state);
      }
      if (stmt.elseStmt) return execStmt(stmt.elseStmt, state);
      return false;
    }
    case "case": {
      const sel = evalExpr(stmt.expr, state).value;
      for (const item of stmt.items) {
        if (item.match.some((m) => evalExpr(m, state).value === sel)) {
          return execStmt(item.stmt, state);
        }
      }
      if (stmt.defaultStmt) return execStmt(stmt.defaultStmt, state);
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

function settleCombinational(mod: VerilogModule, state: SimState, warnings: string[]) {
  const MAX_ITER = 24;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    let changed = false;
    for (const a of mod.assigns) {
      const val = evalExpr(a.expr, state).value;
      const range = evalLhsRange(a.lhs, state);
      if (writeTarget(state, a.lhs.name, val, range.msb, range.lsb)) changed = true;
    }
    for (const blk of mod.alwaysBlocks) {
      if (blk.sensitivity === "comb") {
        if (execStmt(blk.body, state)) changed = true;
        if (commitNonBlocking(state)) changed = true;
      }
    }
    if (!changed) return;
  }
  warnings.push("Combinational loop detected (settled at iteration cap 24).");
}

export function simulateVerilog(
  source: string,
  stimulus: StimulusMap = {},
  requestedCycles = 12
): WaveformResult {
  const mod = parseVerilog(source);
  const cycles = Math.min(32, Math.max(1, Math.round(requestedCycles)));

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

  const state: SimState = { values, sigMap, paramMap, pendingNonBlocking: [] };
  const samples: Record<string, number[]> = {};
  for (const s of mod.signals) samples[s.name] = [];

  const clockBlock = mod.alwaysBlocks.find((b) => b.sensitivity === "posedge" || b.sensitivity === "negedge");
  const clockName = clockBlock?.clockName ?? null;
  const warnings: string[] = [];

  const applyInputs = (c: number) => {
    for (const s of mod.signals) {
      if (s.direction !== "input" || s.name === clockName) continue;
      const arr = stimulus[s.name];
      const v = arr ? (arr[c] ?? arr[arr.length - 1] ?? 0) : 0;
      values.set(s.name, maskWidth(v, s.width));
    }
  };

  for (let c = 0; c < cycles; c++) {
    applyInputs(c);
    settleCombinational(mod, state, warnings);

    if (clockBlock) {
      if (clockName) values.set(clockName, 1);
      execStmt(clockBlock.body, state);
      commitNonBlocking(state);
      settleCombinational(mod, state, warnings);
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
    warnings: Array.from(new Set(warnings)),
  };
}
