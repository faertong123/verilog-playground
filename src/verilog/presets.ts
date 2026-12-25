import type { StimulusMap } from "./types.ts";

export interface VerilogPreset {
  id: string;
  nameZh: string;
  category: "Combinational" | "FSM" | "Interface" | "Datapath";
  description: string;
  cycles: number;
  code: string;
  stimulus: StimulusMap;
}

export const VERILOG_PRESETS: VerilogPreset[] = [
  {
    id: "alu4",
    nameZh: "4-Bit ALU",
    category: "Combinational",
    description: "支持加、减、与、或、异或、逻辑左移的 4 位算术逻辑单元，带零标志 zero。",
    cycles: 8,
    code: `module alu_4bit(
  input  [3:0] a,
  input  [3:0] b,
  input  [2:0] op,
  output reg [3:0] y,
  output wire zero
);
  always @(*) begin
    case (op)
      3'd0: y = a + b;
      3'd1: y = a - b;
      3'd2: y = a & b;
      3'd3: y = a | b;
      3'd4: y = a ^ b;
      3'd5: y = a << 1;
      default: y = 4'd0;
    endcase
  end

  assign zero = (y == 4'd0);
endmodule`,
    stimulus: {
      a:  [5, 9, 12, 6, 10, 3, 7, 0],
      b:  [3, 9,  5, 3,  6, 0, 1, 0],
      op: [0, 1,  2, 3,  4, 5, 0, 6],
    },
  },
  {
    id: "traffic_fsm",
    nameZh: "交通灯 FSM",
    category: "FSM",
    description: "三态摩尔型交通灯控制器（GREEN → YELLOW → RED），支持行人请求与同步复位。",
    cycles: 12,
    code: `module traffic_fsm(
  input clk,
  input rst,
  input ped_btn,
  output reg [1:0] state,
  output wire red,
  output wire yellow,
  output wire green
);
  parameter S_GREEN  = 2'd0;
  parameter S_YELLOW = 2'd1;
  parameter S_RED    = 2'd2;

  always @(posedge clk) begin
    if (rst) begin
      state <= S_GREEN;
    end else begin
      case (state)
        S_GREEN:  state <= ped_btn ? S_YELLOW : S_GREEN;
        S_YELLOW: state <= S_RED;
        S_RED:    state <= S_GREEN;
        default:  state <= S_GREEN;
      endcase
    end
  end

  assign green  = (state == S_GREEN);
  assign yellow = (state == S_YELLOW);
  assign red    = (state == S_RED);
endmodule`,
    stimulus: {
      rst:     [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      ped_btn: [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0],
    },
  },
  {
    id: "uart_tx",
    nameZh: "UART 发送器",
    category: "Interface",
    description: "简化版 8-bit 串口发送移位引擎：空闲态高电平，启动后输出起始位 + 数据位 + 停止位。",
    cycles: 14,
    code: `module uart_tx_mini(
  input clk,
  input rst,
  input start,
  input [7:0] data_in,
  output reg tx,
  output reg busy,
  output reg [3:0] bit_cnt
);
  reg [9:0] frame;

  always @(posedge clk) begin
    if (rst) begin
      tx      <= 1'b1;
      busy    <= 1'b0;
      bit_cnt <= 4'd0;
      frame   <= 10'h3FF;
    end else if (!busy && start) begin
      frame   <= {1'b1, data_in, 1'b0};
      busy    <= 1'b1;
      bit_cnt <= 4'd10;
      tx      <= 1'b0;
    end else if (busy) begin
      tx      <= frame[0];
      frame   <= {1'b1, frame[9:1]};
      bit_cnt <= bit_cnt - 4'd1;
      if (bit_cnt == 4'd1) begin
        busy <= 1'b0;
      end
    end else begin
      tx <= 1'b1;
    end
  end
endmodule`,
    stimulus: {
      rst:     [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      start:   [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      data_in: [0xA5, 0xA5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    },
  },
  {
    id: "pwm",
    nameZh: "PWM 发生器",
    category: "Datapath",
    description: "3 位锯齿波计数器与占空比阈值比较器，演示脉冲宽度调制。",
    cycles: 16,
    code: `module pwm_gen(
  input clk,
  input rst,
  input [2:0] duty,
  output reg [2:0] cnt,
  output wire pwm_out
);
  always @(posedge clk) begin
    if (rst)
      cnt <= 3'd0;
    else
      cnt <= cnt + 3'd1;
  end

  assign pwm_out = (cnt < duty);
endmodule`,
    stimulus: {
      rst:  [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      duty: [3, 3, 3, 3, 3, 3, 3, 3, 5, 5, 5, 5, 5, 5, 5, 5],
    },
  },
  {
    id: "lfsr4",
    nameZh: "4-Bit LFSR",
    category: "Datapath",
    description: "最大周期线性反馈移位寄存器（多项式 x⁴ + x³ + 1），硬件伪随机数与内建自测试核心。",
    cycles: 16,
    code: `module lfsr_4bit(
  input clk,
  input rst,
  output reg [3:0] q
);
  wire fb;
  assign fb = q[3] ^ q[2];

  always @(posedge clk) begin
    if (rst)
      q <= 4'b0001;
    else
      q <= {q[2:0], fb};
  end
endmodule`,
    stimulus: {
      rst: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    },
  },
  {
    id: "fib",
    nameZh: "Fibonacci 数据通路",
    category: "Datapath",
    description: "双寄存器非阻塞赋值 (<=) 经典示例，展示并行采样更新产生斐波那契数列。",
    cycles: 12,
    code: `module fibonacci_seq(
  input clk,
  input rst,
  output reg [7:0] a,
  output reg [7:0] b
);
  always @(posedge clk) begin
    if (rst) begin
      a <= 8'd0;
      b <= 8'd1;
    end else begin
      a <= b;
      b <= a + b;
    end
  end
endmodule`,
    stimulus: {
      rst: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    },
  },
];
