/**
 * Core AST, signal, diagnostic, and waveform types for the pure-TS
 * Verilog HDL subset compiler and cycle-accurate simulator.
 */

export class VerilogError extends Error {
  line: number;
  column: number;
  constructor(message: string, line = 1, column = 1) {
    super(`Line ${line}:${column} — ${message}`);
    this.name = "VerilogError";
    this.line = line;
    this.column = column;
  }
}

export type SignalDirection = "input" | "output" | "internal";
export type SignalKind = "wire" | "reg";

export interface SignalDecl {
  name: string;
  direction: SignalDirection;
  kind: SignalKind;
  msb: number;
  lsb: number;
  width: number;
  line: number;
}

export interface RangeSpec {
  msb: number;
  lsb: number;
}

export type Expr =
  | { type: "number"; value: number; width: number; line: number }
  | { type: "ident"; name: string; line: number }
  | { type: "index"; name: string; index: Expr; line: number }
  | { type: "slice"; name: string; msb: Expr; lsb: Expr; line: number }
  | { type: "concat"; items: Expr[]; line: number }
  | { type: "unary"; op: "~" | "!" | "-" | "+"; operand: Expr; line: number }
  | {
      type: "binary";
      op:
        | "+"
        | "-"
        | "*"
        | "&"
        | "|"
        | "^"
        | "<<"
        | ">>"
        | "=="
        | "!="
        | "<"
        | "<="
        | ">"
        | ">="
        | "&&"
        | "||";
      left: Expr;
      right: Expr;
      line: number;
    }
  | { type: "ternary"; cond: Expr; thenExpr: Expr; elseExpr: Expr; line: number };

export interface AssignLhs {
  name: string;
  msb?: Expr;
  lsb?: Expr;
  isIndex?: boolean;
  line: number;
}

export type Stmt =
  | { type: "block"; stmts: Stmt[]; line: number }
  | { type: "assign"; blocking: boolean; lhs: AssignLhs; expr: Expr; line: number }
  | { type: "if"; cond: Expr; thenStmt: Stmt; elseStmt?: Stmt; line: number }
  | {
      type: "case";
      expr: Expr;
      items: Array<{ match: Expr[]; stmt: Stmt }>;
      defaultStmt?: Stmt;
      line: number;
    };

export interface ContinuousAssign {
  lhs: AssignLhs;
  expr: Expr;
  line: number;
}

export interface AlwaysBlock {
  sensitivity: "comb" | "posedge" | "negedge";
  clockName?: string;
  body: Stmt;
  line: number;
}

export interface ParameterDecl {
  name: string;
  value: number;
  width: number;
  line: number;
}

export interface VerilogModule {
  name: string;
  ports: string[];
  signals: SignalDecl[];
  parameters: ParameterDecl[];
  assigns: ContinuousAssign[];
  alwaysBlocks: AlwaysBlock[];
}

export type BusRadix = "HEX" | "DEC" | "BIN";

export interface StimulusMap {
  [signalName: string]: number[];
}

export interface WaveformResult {
  moduleName: string;
  cycles: number;
  clockName: string | null;
  signals: SignalDecl[];
  /** Each signal maps to length === cycles sampled values (unsigned masked). */
  samples: Record<string, number[]>;
  /** For sequential modules with clock, half-cycle clock waveform (length = cycles * 2). */
  clkWave: Array<0 | 1>;
  warnings: string[];
}
