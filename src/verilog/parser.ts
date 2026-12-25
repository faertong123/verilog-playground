import { tokenizeVerilog, type Token } from "./lexer.ts";
import {
  VerilogError,
  type AlwaysBlock,
  type AssignLhs,
  type ContinuousAssign,
  type Expr,
  type ParameterDecl,
  type RangeSpec,
  type SignalDecl,
  type SignalDirection,
  type SignalKind,
  type Stmt,
  type VerilogModule,
} from "./types.ts";

class Parser {
  private tokens: Token[];
  private pos = 0;
  private depth = 0;
  private readonly maxDepth = 64;
  private signals = new Map<string, SignalDecl>();
  private params = new Map<string, ParameterDecl>();
  private portOrder: string[] = [];

  private enterDepth(tok: Token) {
    this.depth += 1;
    if (this.depth > this.maxDepth) {
      throw new VerilogError("Maximum nesting depth exceeded (64)", tok.line, tok.column);
    }
  }

  private leaveDepth() {
    this.depth -= 1;
  }

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.tokens.length - 1, this.pos + offset)];
  }

  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return t;
  }

  private match(type: Token["type"], value?: string): boolean {
    const t = this.peek();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    return true;
  }

  private eat(type: Token["type"], value?: string): Token {
    const t = this.peek();
    if (!this.match(type, value)) {
      const want = value ? `'${value}'` : type;
      throw new VerilogError(`Expected ${want}, got '${t.value || "EOF"}'`, t.line, t.column);
    }
    return this.next();
  }

  private registerSignal(
    name: string,
    direction: SignalDirection,
    kind: SignalKind,
    range: RangeSpec | undefined,
    line: number
  ) {
    const existing = this.signals.get(name);
    const msb = range ? range.msb : (existing?.msb ?? 0);
    const lsb = range ? range.lsb : (existing?.lsb ?? 0);
    if (!Number.isFinite(msb) || !Number.isFinite(lsb)) {
      throw new VerilogError(`Non-finite bus bounds on '${name}'`, line, 1);
    }
    const width = Math.abs(msb - lsb) + 1;
    if (!Number.isFinite(width) || width < 1 || width > 32) {
      throw new VerilogError(`Signal '${name}' width ${width} out of supported range [1..32]`, line, 1);
    }
    if (existing) {
      existing.direction = direction !== "internal" ? direction : existing.direction;
      existing.kind = kind === "reg" ? "reg" : existing.kind;
      if (range) {
        existing.msb = msb;
        existing.lsb = lsb;
        existing.width = width;
      }
      return;
    }
    this.signals.set(name, { name, direction, kind, msb, lsb, width, line });
  }

  private parseRange(): RangeSpec | undefined {
    if (!this.match("punct", "[")) return undefined;
    this.next();
    const msbExpr = this.parseExpr();
    this.eat("op", ":");
    const lsbExpr = this.parseExpr();
    this.eat("punct", "]");
    const msb = this.evalConst(msbExpr);
    const lsb = this.evalConst(lsbExpr);
    return { msb, lsb };
  }

  private evalConst(expr: Expr): number {
    switch (expr.type) {
      case "number":
        return expr.value;
      case "ident": {
        const p = this.params.get(expr.name);
        if (!p) throw new VerilogError(`Unknown constant identifier '${expr.name}'`, expr.line, 1);
        return p.value;
      }
      case "unary": {
        const v = this.evalConst(expr.operand);
        if (expr.op === "-") return -v;
        if (expr.op === "+") return v;
        if (expr.op === "~") return ~v;
        return v ? 0 : 1;
      }
      case "binary": {
        const l = this.evalConst(expr.left);
        const r = this.evalConst(expr.right);
        switch (expr.op) {
          case "+": return l + r;
          case "-": return l - r;
          case "*": return l * r;
          case "<<": return l << r;
          case ">>": return l >>> r;
          default:
            throw new VerilogError(`Unsupported constant operator '${expr.op}'`, expr.line, 1);
        }
      }
      default:
        throw new VerilogError("Expected constant integer expression", expr.line, 1);
    }
  }

  private parsePortHeader() {
    if (!this.match("punct", "(")) return;
    this.next();
    if (this.match("punct", ")")) {
      this.next();
      return;
    }

    let lastDir: SignalDirection = "input";
    let lastKind: SignalKind = "wire";
    let lastRange: RangeSpec | undefined;

    while (!this.match("eof")) {
      const isDir = this.match("keyword", "input") || this.match("keyword", "output");
      if (isDir) {
        const dirKw = this.next().value as "input" | "output";
        lastDir = dirKw;
        lastKind = "wire";
        if (this.match("keyword", "reg") || this.match("keyword", "wire")) {
          lastKind = this.next().value as SignalKind;
        }
        lastRange = this.parseRange();
        const nameTok = this.eat("ident");
        this.portOrder.push(nameTok.value);
        this.registerSignal(nameTok.value, lastDir, lastKind, lastRange, nameTok.line);
      } else {
        const nameTok = this.eat("ident");
        this.portOrder.push(nameTok.value);
        if (this.signals.size > 0) {
          this.registerSignal(nameTok.value, lastDir, lastKind, lastRange, nameTok.line);
        }
      }

      if (this.match("punct", ",")) {
        this.next();
        continue;
      }
      break;
    }
    this.eat("punct", ")");
  }

  private parseParamListHeader() {
    if (!this.match("punct", "#")) return;
    this.next();
    this.eat("punct", "(");
    while (!this.match("eof") && !this.match("punct", ")")) {
      if (this.match("keyword", "parameter")) this.next();
      const nameTok = this.eat("ident");
      this.eat("op", "=");
      const valExpr = this.parseExpr();
      this.params.set(nameTok.value, {
        name: nameTok.value,
        value: this.evalConst(valExpr),
        width: 32,
        line: nameTok.line,
      });
      if (this.match("punct", ",")) this.next();
    }
    this.eat("punct", ")");
  }

  private parseDecl(kindKeyword: "input" | "output" | "wire" | "reg") {
    let dir: SignalDirection =
      kindKeyword === "input" ? "input" : kindKeyword === "output" ? "output" : "internal";
    let kind: SignalKind = kindKeyword === "reg" ? "reg" : "wire";

    if ((kindKeyword === "input" || kindKeyword === "output") && (this.match("keyword", "reg") || this.match("keyword", "wire"))) {
      kind = this.next().value as SignalKind;
    }

    const range = this.parseRange();
    while (!this.match("eof")) {
      const id = this.eat("ident");
      this.registerSignal(id.value, dir, kind, range, id.line);
      if (this.match("punct", ",")) {
        this.next();
        continue;
      }
      break;
    }
    this.eat("punct", ";");
  }

  private parseParamDecl() {
    while (!this.match("eof")) {
      const id = this.eat("ident");
      this.eat("op", "=");
      const valExpr = this.parseExpr();
      const value = this.evalConst(valExpr);
      const width = valExpr.type === "number" ? valExpr.width : 32;
      this.params.set(id.value, { name: id.value, value, width, line: id.line });
      if (this.match("punct", ",")) {
        this.next();
        continue;
      }
      break;
    }
    this.eat("punct", ";");
  }

  private parseLhs(): AssignLhs {
    const id = this.eat("ident");
    if (this.match("punct", "[")) {
      this.next();
      const first = this.parseExpr();
      if (this.match("op", ":")) {
        this.next();
        const second = this.parseExpr();
        this.eat("punct", "]");
        return { name: id.value, msb: first, lsb: second, isIndex: false, line: id.line };
      }
      this.eat("punct", "]");
      return { name: id.value, msb: first, lsb: first, isIndex: true, line: id.line };
    }
    return { name: id.value, line: id.line };
  }

  private parseAlways(): AlwaysBlock {
    const tok = this.peek();
    this.eat("punct", "@");
    let sensitivity: AlwaysBlock["sensitivity"] = "comb";
    let clockName: string | undefined;

    if (this.match("punct", "(")) {
      this.next();
      if (this.match("op", "*")) {
        this.next();
        sensitivity = "comb";
      } else if (this.match("keyword", "posedge") || this.match("keyword", "negedge")) {
        sensitivity = this.next().value as "posedge" | "negedge";
        clockName = this.eat("ident").value;
        // Skip optional async reset sensitivity terms like `or posedge rst`
        while (this.match("ident", "or") || this.match("punct", ",")) {
          this.next();
          if (this.match("keyword", "posedge") || this.match("keyword", "negedge")) this.next();
          if (this.match("ident")) this.next();
        }
      } else {
        // Sensitivity signal list -> treat as combinational
        while (!this.match("punct", ")") && !this.match("eof")) this.next();
        sensitivity = "comb";
      }
      this.eat("punct", ")");
    } else if (this.match("op", "*")) {
      this.next();
      sensitivity = "comb";
    }

    const body = this.parseStmt();
    return { sensitivity, clockName, body, line: tok.line };
  }

  private parseStmt(): Stmt {
    const tok = this.peek();
    this.enterDepth(tok);
    try {
      return this.parseStmtInner(tok);
    } finally {
      this.leaveDepth();
    }
  }

  private parseStmtInner(tok: Token): Stmt {

    if (this.match("keyword", "begin")) {
      this.next();
      const stmts: Stmt[] = [];
      while (!this.match("keyword", "end") && !this.match("eof")) {
        stmts.push(this.parseStmt());
      }
      this.eat("keyword", "end");
      return { type: "block", stmts, line: tok.line };
    }

    if (this.match("keyword", "if")) {
      this.next();
      this.eat("punct", "(");
      const cond = this.parseExpr();
      this.eat("punct", ")");
      const thenStmt = this.parseStmt();
      let elseStmt: Stmt | undefined;
      if (this.match("keyword", "else")) {
        this.next();
        elseStmt = this.parseStmt();
      }
      return { type: "if", cond, thenStmt, elseStmt, line: tok.line };
    }

    if (this.match("keyword", "case")) {
      this.next();
      this.eat("punct", "(");
      const expr = this.parseExpr();
      this.eat("punct", ")");
      const items: Array<{ match: Expr[]; stmt: Stmt }> = [];
      let defaultStmt: Stmt | undefined;
      while (!this.match("keyword", "endcase") && !this.match("eof")) {
        if (this.match("keyword", "default")) {
          this.next();
          this.eat("op", ":");
          defaultStmt = this.parseStmt();
        } else {
          const matches: Expr[] = [this.parseExpr()];
          while (this.match("punct", ",")) {
            this.next();
            matches.push(this.parseExpr());
          }
          this.eat("op", ":");
          const stmt = this.parseStmt();
          items.push({ match: matches, stmt });
        }
      }
      this.eat("keyword", "endcase");
      return { type: "case", expr, items, defaultStmt, line: tok.line };
    }

    // Blocking (=) or non-blocking (<=) assignment
    const lhs = this.parseLhs();
    let blocking = true;
    if (this.match("op", "<=")) {
      blocking = false;
      this.next();
    } else if (this.match("op", "=")) {
      blocking = true;
      this.next();
    } else {
      throw new VerilogError(`Expected '=' or '<=' in assignment`, this.peek().line, this.peek().column);
    }
    const expr = this.parseExpr();
    this.eat("punct", ";");
    return { type: "assign", blocking, lhs, expr, line: tok.line };
  }

  // Precedence-climbing expression parser
  private parseExpr(): Expr {
    const t = this.peek();
    this.enterDepth(t);
    try {
      return this.parseTernary();
    } finally {
      this.leaveDepth();
    }
  }

  private parseTernary(): Expr {
    const cond = this.parseLogicalOr();
    if (this.match("op", "?")) {
      const tok = this.next();
      const thenExpr = this.parseTernary();
      this.eat("op", ":");
      const elseExpr = this.parseTernary();
      return { type: "ternary", cond, thenExpr, elseExpr, line: tok.line };
    }
    return cond;
  }

  private parseBinary(
    nextFn: () => Expr,
    ops: Array<
      "+" | "-" | "*" | "&" | "|" | "^" | "<<" | ">>" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "&&" | "||"
    >
  ): Expr {
    let left = nextFn.call(this);
    while (this.peek().type === "op" && ops.includes(this.peek().value as (typeof ops)[number])) {
      const opTok = this.next();
      const right = nextFn.call(this);
      left = {
        type: "binary",
        op: opTok.value as (typeof ops)[number],
        left,
        right,
        line: opTok.line,
      };
    }
    return left;
  }

  private parseLogicalOr(): Expr { return this.parseBinary(this.parseLogicalAnd, ["||"]); }
  private parseLogicalAnd(): Expr { return this.parseBinary(this.parseBitwiseOr, ["&&"]); }
  private parseBitwiseOr(): Expr { return this.parseBinary(this.parseBitwiseXor, ["|"]); }
  private parseBitwiseXor(): Expr { return this.parseBinary(this.parseBitwiseAnd, ["^"]); }
  private parseBitwiseAnd(): Expr { return this.parseBinary(this.parseEquality, ["&"]); }
  private parseEquality(): Expr { return this.parseBinary(this.parseRelational, ["==", "!="]); }
  private parseRelational(): Expr { return this.parseBinary(this.parseShift, ["<", "<=", ">", ">="]); }
  private parseShift(): Expr { return this.parseBinary(this.parseAddSub, ["<<", ">>"]); }
  private parseAddSub(): Expr { return this.parseBinary(this.parseMul, ["+", "-"]); }
  private parseMul(): Expr { return this.parseBinary(this.parseUnary, ["*"]); }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t.type === "op" && (t.value === "~" || t.value === "!" || t.value === "-" || t.value === "+")) {
      this.next();
      return {
        type: "unary",
        op: t.value as "~" | "!" | "-" | "+",
        operand: this.parseUnary(),
        line: t.line,
      };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const t = this.peek();

    if (t.type === "number") {
      this.next();
      return { type: "number", value: t.numValue ?? 0, width: t.bitWidth ?? 32, line: t.line };
    }

    if (t.type === "punct" && t.value === "(") {
      this.next();
      const inner = this.parseExpr();
      this.eat("punct", ")");
      return inner;
    }

    if (t.type === "punct" && t.value === "{") {
      this.next();
      const items: Expr[] = [];
      if (!this.match("punct", "}")) {
        items.push(this.parseExpr());
        while (this.match("punct", ",")) {
          this.next();
          items.push(this.parseExpr());
        }
      }
      this.eat("punct", "}");
      return { type: "concat", items, line: t.line };
    }

    if (t.type === "ident") {
      this.next();
      if (this.match("punct", "[")) {
        this.next();
        const first = this.parseExpr();
        if (this.match("op", ":")) {
          this.next();
          const second = this.parseExpr();
          this.eat("punct", "]");
          return { type: "slice", name: t.value, msb: first, lsb: second, line: t.line };
        }
        this.eat("punct", "]");
        return { type: "index", name: t.value, index: first, line: t.line };
      }
      return { type: "ident", name: t.value, line: t.line };
    }

    throw new VerilogError(`Unexpected token '${t.value || "EOF"}' in expression`, t.line, t.column);
  }

  parseModule(): VerilogModule {
    this.eat("keyword", "module");
    const nameTok = this.eat("ident");
    this.parseParamListHeader();
    this.parsePortHeader();
    this.eat("punct", ";");

    const assigns: ContinuousAssign[] = [];
    const alwaysBlocks: AlwaysBlock[] = [];

    while (!this.match("keyword", "endmodule") && !this.match("eof")) {
      const t = this.peek();
      if (this.match("keyword", "input") || this.match("keyword", "output") || this.match("keyword", "wire") || this.match("keyword", "reg")) {
        this.parseDecl(this.next().value as "input" | "output" | "wire" | "reg");
      } else if (this.match("keyword", "parameter") || this.match("keyword", "localparam")) {
        this.next();
        this.parseParamDecl();
      } else if (this.match("keyword", "assign")) {
        const assignTok = this.next();
        const lhs = this.parseLhs();
        this.eat("op", "=");
        const expr = this.parseExpr();
        this.eat("punct", ";");
        assigns.push({ lhs, expr, line: assignTok.line });
      } else if (this.match("keyword", "always")) {
        this.next();
        alwaysBlocks.push(this.parseAlways());
      } else {
        throw new VerilogError(`Unexpected statement token '${t.value || "EOF"}'`, t.line, t.column);
      }
    }

    this.eat("keyword", "endmodule");

    // Ensure every declared port appears in signals list
    for (const p of this.portOrder) {
      if (!this.signals.has(p)) {
        this.signals.set(p, { name: p, direction: "internal", kind: "wire", msb: 0, lsb: 0, width: 1, line: nameTok.line });
      }
    }

    return {
      name: nameTok.value,
      ports: this.portOrder,
      signals: Array.from(this.signals.values()),
      parameters: Array.from(this.params.values()),
      assigns,
      alwaysBlocks,
    };
  }
}

export function parseVerilog(source: string): VerilogModule {
  const tokens = tokenizeVerilog(source);
  const parser = new Parser(tokens);
  return parser.parseModule();
}
