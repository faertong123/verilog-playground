import { VerilogError } from "./types.ts";

export type TokenType =
  | "keyword"
  | "ident"
  | "number"
  | "op"
  | "punct"
  | "eof";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  column: number;
  numValue?: number;
  bitWidth?: number;
}

const KEYWORDS = new Set([
  "module",
  "endmodule",
  "input",
  "output",
  "wire",
  "reg",
  "parameter",
  "localparam",
  "assign",
  "always",
  "posedge",
  "negedge",
  "begin",
  "end",
  "if",
  "else",
  "case",
  "endcase",
  "default",
]);

const TWO_CHAR_OPS = new Set(["<=", ">=", "==", "!=", "&&", "||", "<<", ">>"]);
const ONE_CHAR_OPS = new Set(["=", "+", "-", "*", "&", "|", "^", "~", "!", "<", ">", "?", ":"]);
const PUNCTS = new Set(["(", ")", "[", "]", "{", "}", ",", ";", "@", "#"]);

function parseSizedLiteral(raw: string, line: number, column: number): { numValue: number; bitWidth: number } {
  const m = raw.match(/^(\d*)'([sS]?)([bBoOdDhH])([0-9a-fA-F_]+)$/);
  if (!m) {
    throw new VerilogError(`Invalid numeric literal '${raw}'`, line, column);
  }
  const widthStr = m[1];
  const baseCh = m[3].toLowerCase();
  const digits = m[4].replace(/_/g, "");
  const radix = baseCh === "b" ? 2 : baseCh === "o" ? 8 : baseCh === "d" ? 10 : 16;
  const digitRe =
    baseCh === "b"
      ? /^[01]+$/
      : baseCh === "o"
        ? /^[0-7]+$/
        : baseCh === "d"
          ? /^[0-9]+$/
          : /^[0-9a-fA-F]+$/;
  if (!digitRe.test(digits)) {
    throw new VerilogError(`Invalid base-${radix} digits in '${raw}'`, line, column);
  }
  const parsed = parseInt(digits, radix);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    throw new VerilogError(`Cannot parse digits in '${raw}'`, line, column);
  }
  const bitWidth = widthStr ? Math.min(32, Math.max(1, parseInt(widthStr, 10))) : 32;
  const mask = bitWidth >= 32 ? 0xffffffff : ((1 << bitWidth) - 1) >>> 0;
  return { numValue: (parsed & mask) >>> 0, bitWidth };
}

export function tokenizeVerilog(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const len = source.length;

  const advance = (count = 1) => {
    for (let k = 0; k < count; k++) {
      if (source[i] === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance();
      continue;
    }

    // Line comment
    if (ch === "/" && source[i + 1] === "/") {
      while (i < len && source[i] !== "\n") advance();
      continue;
    }

    // Block comment
    if (ch === "/" && source[i + 1] === "*") {
      const startLine = line;
      const startCol = col;
      advance(2);
      let closed = false;
      while (i < len) {
        if (source[i] === "*" && source[i + 1] === "/") {
          advance(2);
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        throw new VerilogError("Unterminated block comment /* ... */", startLine, startCol);
      }
      continue;
    }

    // Identifiers & keywords
    if (/[A-Za-z_]/.test(ch)) {
      const startLine = line;
      const startCol = col;
      let word = "";
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) {
        word += source[i];
        advance();
      }
      tokens.push({
        type: KEYWORDS.has(word) ? "keyword" : "ident",
        value: word,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Numeric literals (decimal or sized like 4'b1010, 8'hFF, '0, '1)
    if (/[0-9]/.test(ch) || (ch === "'" && i + 1 < len && /[bBoOdDhH01]/.test(source[i + 1]))) {
      const startLine = line;
      const startCol = col;
      let raw = "";
      if (ch === "'") {
        const next = source[i + 1];
        if (next === "0" || next === "1") {
          advance(2);
          tokens.push({
            type: "number",
            value: `'${next}`,
            line: startLine,
            column: startCol,
            numValue: next === "1" ? 1 : 0,
            bitWidth: 1,
          });
          continue;
        }
        raw += "'";
        advance();
        while (i < len && /[0-9a-fA-FsSoObBdDhH_]/.test(source[i])) {
          raw += source[i];
          advance();
        }
        const { numValue, bitWidth } = parseSizedLiteral(raw, startLine, startCol);
        tokens.push({ type: "number", value: raw, line: startLine, column: startCol, numValue, bitWidth });
        continue;
      }

      while (i < len && /[0-9_]/.test(source[i])) {
        raw += source[i];
        advance();
      }
      if (i < len && source[i] === "'") {
        raw += "'";
        advance();
        while (i < len && /[0-9a-fA-FsSoObBdDhH_]/.test(source[i])) {
          raw += source[i];
          advance();
        }
        const { numValue, bitWidth } = parseSizedLiteral(raw, startLine, startCol);
        tokens.push({ type: "number", value: raw, line: startLine, column: startCol, numValue, bitWidth });
      } else {
        const val = parseInt(raw.replace(/_/g, ""), 10);
        tokens.push({ type: "number", value: raw, line: startLine, column: startCol, numValue: val >>> 0, bitWidth: 32 });
      }
      continue;
    }

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: "op", value: two, line, column: col });
      advance(2);
      continue;
    }

    // One-character operators
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: "op", value: ch, line, column: col });
      advance();
      continue;
    }

    // Punctuation
    if (PUNCTS.has(ch)) {
      tokens.push({ type: "punct", value: ch, line, column: col });
      advance();
      continue;
    }

    throw new VerilogError(`Unexpected character '${ch}'`, line, col);
  }

  tokens.push({ type: "eof", value: "", line, column: col });
  return tokens;
}
