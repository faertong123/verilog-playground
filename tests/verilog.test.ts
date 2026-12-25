import test from "node:test";
import assert from "node:assert/strict";
import { tokenizeVerilog } from "../src/verilog/lexer.ts";
import { parseVerilog } from "../src/verilog/parser.ts";
import { simulateVerilog } from "../src/verilog/simulator.ts";
import { exportToVcd } from "../src/verilog/vcd.ts";
import { VERILOG_PRESETS } from "../src/verilog/presets.ts";
import { VerilogError } from "../src/verilog/types.ts";

test("lexer: parses sized literals (bin, hex, dec, oct, single-bit)", () => {
  const toks = tokenizeVerilog("4'b1010 8'hFF 3'd5 6'o17 '0 '1");
  assert.equal(toks[0].numValue, 0b1010);
  assert.equal(toks[0].bitWidth, 4);
  assert.equal(toks[1].numValue, 0xff);
  assert.equal(toks[1].bitWidth, 8);
  assert.equal(toks[2].numValue, 5);
  assert.equal(toks[3].numValue, 15);
  assert.equal(toks[4].numValue, 0);
  assert.equal(toks[5].numValue, 1);
});

test("lexer: strips // and /* */ comments while tracking line numbers", () => {
  const src = `// comment line 1\nmodule /* inline */ foo;\nendmodule`;
  const toks = tokenizeVerilog(src);
  assert.equal(toks[0].value, "module");
  assert.equal(toks[0].line, 2);
  assert.equal(toks[1].value, "foo");
  assert.equal(toks[3].value, "endmodule");
  assert.equal(toks[3].line, 3);
});

test("lexer: rejects unterminated block comment with line info", () => {
  assert.throws(() => tokenizeVerilog("module a;\n/* oops"), (err: unknown) => {
    assert.ok(err instanceof VerilogError);
    assert.equal(err.line, 2);
    return true;
  });
});

test("lexer: rejects illegal character", () => {
  assert.throws(() => tokenizeVerilog("module \\; endmodule"), VerilogError);
});

test("parser: supports ANSI and non-ANSI port styles", () => {
  const ansi = parseVerilog("module m(input [3:0] a, output reg [3:0] y); endmodule");
  assert.equal(ansi.name, "m");
  assert.equal(ansi.signals.find((s) => s.name === "a")?.width, 4);
  assert.equal(ansi.signals.find((s) => s.name === "y")?.kind, "reg");

  const nonAnsi = parseVerilog("module n(a, y); input a; output y; assign y = ~a; endmodule");
  assert.equal(nonAnsi.name, "n");
  assert.equal(nonAnsi.signals.length, 2);
  assert.equal(nonAnsi.assigns.length, 1);
});

test("parser: throws structured VerilogError on missing semicolon", () => {
  assert.throws(
    () => parseVerilog("module bad(input a, output b);\nassign b = a\nendmodule"),
    (err: unknown) => err instanceof VerilogError && err.line >= 2
  );
});

test("parser: handles parameterized bus widths", () => {
  const m = parseVerilog(`module p #(parameter W = 8)(input [W-1:0] d, output [W-1:0] q); assign q = d; endmodule`);
  assert.equal(m.signals.find((s) => s.name === "d")?.width, 8);
  assert.equal(m.signals.find((s) => s.name === "q")?.width, 8);
});

test("simulator: operator precedence (* binds tighter than +, & tighter than |)", () => {
  const src = `module prec(input [7:0] a, input [7:0] b, output [7:0] y, output [7:0] z);
    assign y = a + b * 2;
    assign z = a | b & 0;
  endmodule`;
  const trace = simulateVerilog(src, { a: [5], b: [3] }, 1);
  assert.equal(trace.samples.y[0], 11);
  assert.equal(trace.samples.z[0], 5);
});

test("simulator: bit-slice extraction and concatenation", () => {
  const src = `module slice_cat(input [7:0] x, output [3:0] hi, output [3:0] lo, output [7:0] swap);
    assign hi = x[7:4];
    assign lo = x[3:0];
    assign swap = {lo, hi};
  endmodule`;
  const trace = simulateVerilog(src, { x: [0xab] }, 1);
  assert.equal(trace.samples.hi[0], 0x0a);
  assert.equal(trace.samples.lo[0], 0x0b);
  assert.equal(trace.samples.swap[0], 0xba);
});

test("simulator: partial bit-slice assignment on LHS", () => {
  const src = `module lhs_slice(input [3:0] in4, output reg [7:0] out8);
    always @(*) begin
      out8 = 8'hF0;
      out8[3:0] = in4;
    end
  endmodule`;
  const trace = simulateVerilog(src, { in4: [0x0c] }, 1);
  assert.equal(trace.samples.out8[0], 0xfc);
});

test("simulator: non-blocking (<=) performs true parallel swap", () => {
  const src = `module swap_nb(input clk, input rst, output reg [3:0] a, output reg [3:0] b);
    always @(posedge clk) begin
      if (rst) begin a <= 4'd3; b <= 4'd9; end
      else begin a <= b; b <= a; end
    end
  endmodule`;
  const trace = simulateVerilog(src, { rst: [1, 0, 0, 0] }, 4);
  assert.deepEqual(trace.samples.a, [3, 9, 3, 9]);
  assert.deepEqual(trace.samples.b, [9, 3, 9, 3]);
});

test("simulator: blocking (=) updates sequentially in same edge", () => {
  const src = `module swap_b(input clk, input rst, output reg [3:0] a, output reg [3:0] b);
    always @(posedge clk) begin
      if (rst) begin a = 4'd3; b = 4'd9; end
      else begin a = b; b = a; end
    end
  endmodule`;
  const trace = simulateVerilog(src, { rst: [1, 0, 0] }, 3);
  assert.deepEqual(trace.samples.a, [3, 9, 9]);
  assert.deepEqual(trace.samples.b, [9, 9, 9]);
});

test("simulator: ternary, logical, unary bitwise operators", () => {
  const src = `module ops(input [3:0] a, input [3:0] b, output [3:0] inv_a, output eq, output [3:0] mx);
    assign inv_a = ~a;
    assign eq = (a == b) && !(a == 0);
    assign mx = (a > b) ? a : b;
  endmodule`;
  const trace = simulateVerilog(src, { a: [5, 0, 3], b: [5, 0, 9] }, 3);
  assert.deepEqual(trace.samples.inv_a, [0b1010, 0b1111, 0b1100]);
  assert.deepEqual(trace.samples.eq, [1, 0, 0]);
  assert.deepEqual(trace.samples.mx, [5, 0, 9]);
});

test("simulator: combinational loop settles gracefully with warning", () => {
  const src = `module loop(output wire a); assign a = ~a; endmodule`;
  const trace = simulateVerilog(src, {}, 2);
  assert.ok(trace.warnings.length > 0);
});

test("preset 1: 4-Bit ALU computes all operations and zero flag", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "alu4")!;
  const tr = simulateVerilog(p.code, p.stimulus, p.cycles);
  assert.deepEqual(tr.samples.y, [8, 0, 4, 7, 12, 6, 8, 0]);
  assert.deepEqual(tr.samples.zero, [0, 1, 0, 0, 0, 0, 0, 1]);
});

test("preset 2: Traffic Light FSM transitions GREEN -> YELLOW -> RED -> GREEN", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "traffic_fsm")!;
  const tr = simulateVerilog(p.code, p.stimulus, p.cycles);
  assert.deepEqual(tr.samples.state.slice(0, 6), [0, 0, 1, 2, 0, 0]);
  assert.equal(tr.samples.green[0], 1);
  assert.equal(tr.samples.yellow[2], 1);
  assert.equal(tr.samples.red[3], 1);
});

test("preset 3: UART TX serializes 0xA5 frame with start bit 0 and stop bit 1", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "uart_tx")!;
  const tr = simulateVerilog(p.code, p.stimulus, p.cycles);
  // Cycle 0 reset (tx=1), cycle 1 start (tx=0), cycles 2..11 shift out LSB-first {1, 0xA5, 0}
  assert.equal(tr.samples.tx[0], 1);
  assert.equal(tr.samples.busy[1], 1);
  assert.equal(tr.samples.tx[1], 0);
  assert.equal(tr.samples.busy[12], 0);
  assert.equal(tr.samples.tx[13], 1);
});

test("preset 4: PWM Generator toggles output at duty threshold", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "pwm")!;
  const tr = simulateVerilog(p.code, p.stimulus, p.cycles);
  assert.deepEqual(tr.samples.cnt.slice(0, 9), [0, 1, 2, 3, 4, 5, 6, 7, 0]);
  assert.deepEqual(tr.samples.pwm_out.slice(0, 5), [1, 1, 1, 0, 0]);
  assert.equal(tr.samples.pwm_out[12], 1);
  assert.equal(tr.samples.pwm_out[13], 0);
});

test("preset 5: 4-Bit LFSR visits all 15 nonzero states without stalling", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "lfsr4")!;
  const tr = simulateVerilog(p.code, p.stimulus, 16);
  const uniq = new Set(tr.samples.q.slice(0, 15));
  assert.equal(uniq.size, 15, "Maximal-length 4-bit LFSR must visit 15 distinct states");
  assert.ok(!uniq.has(0));
  assert.equal(tr.samples.q[15], tr.samples.q[0], "Must wrap cleanly back to seed 1");
});

test("preset 6: Fibonacci datapath produces exact Fibonacci sequence", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "fib")!;
  const tr = simulateVerilog(p.code, p.stimulus, 10);
  assert.deepEqual(tr.samples.a, [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]);
  assert.deepEqual(tr.samples.b, [1, 1, 2, 3, 5, 8, 13, 21, 34, 55]);
});

test("VCD exporter emits valid IEEE-1364 header and value dumps", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "fib")!;
  const tr = simulateVerilog(p.code, p.stimulus, 6);
  const vcd = exportToVcd(tr);
  assert.ok(vcd.includes("$scope module fibonacci_seq $end"));
  assert.ok(vcd.includes("$var reg 8"));
  assert.ok(vcd.includes("$dumpvars"));
  assert.ok(vcd.includes("#0"));
  assert.ok(vcd.includes("#5"));
});

test("all 6 built-in presets compile and simulate without errors or warnings", () => {
  assert.equal(VERILOG_PRESETS.length, 6);
  for (const p of VERILOG_PRESETS) {
    const tr = simulateVerilog(p.code, p.stimulus, p.cycles);
    assert.equal(tr.cycles, p.cycles);
    assert.equal(tr.warnings.length, 0, `${p.id} unexpected warnings: ${tr.warnings}`);
  }
});


test("audit regression: uart_tx emits exact 10-bit 8N1 frame (no double start bit)", () => {
  const p = VERILOG_PRESETS.find((x) => x.id === "uart_tx")!;
  const tr = simulateVerilog(p.code, p.stimulus, 14);
  // Cycle 0 reset (1), Cycle 1 start (0), Cycles 2..9 data 0xA5 LSB-first (1,0,1,0,0,1,0,1), Cycle 10 stop (1)
  assert.deepEqual(tr.samples.tx.slice(0, 12), [1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1]);
  assert.equal(tr.samples.busy[10], 0);
});

test("audit regression: strict radix validation, concat 32-bit safety, multi-always & context width", () => {
  assert.throws(() => tokenizeVerilog("wire [3:0] x = 4'b109;"), VerilogError);

  const concat32 = simulateVerilog(
    `module c32(output [31:0] y); assign y = {4'hF, 32'h12345678}; endmodule`,
    {},
    1
  );
  assert.equal(concat32.samples.y[0], 0x12345678);
  assert.ok(concat32.warnings.some((w) => w.includes("exceeds 32-bit")));

  const multiBlk = simulateVerilog(
    `module mb(input clk, output reg [3:0] a, output reg [3:0] b);
      always @(posedge clk) a <= 4'd3;
      always @(posedge clk) b <= 4'd9;
    endmodule`,
    {},
    2
  );
  assert.deepEqual(multiBlk.samples.a, [3, 3]);
  assert.deepEqual(multiBlk.samples.b, [9, 9]);

  const ctxW = simulateVerilog(
    `module cw(input [7:0] a, output [7:0] y); assign y = a + 4'd10; endmodule`,
    { a: [10] },
    1
  );
  assert.equal(ctxW.samples.y[0], 20);
});

test("audit regression: nested ternary completes instantly and VCD sanitizes $end", () => {
  let expr = "4'd1";
  for (let i = 0; i < 30; i++) expr = `(a ? ${expr} : 4'd2)`;
  const tr = simulateVerilog(`module t(input a, output [3:0] y); assign y = ${expr}; endmodule`, { a: [1] }, 1);
  assert.equal(tr.samples.y[0], 1);

  const vcd = exportToVcd({ ...tr, moduleName: "$end\nevil" });
  assert.ok(!vcd.includes("$scope module $end"));
});
