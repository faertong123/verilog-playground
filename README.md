<div align="center">

<img src="docs/assets/banner.jpg" alt="Verilog Playground Banner" width="100%" />

# Verilog Playground

**浏览器端轻量级 Verilog HDL 解析、周期精确仿真与波形分析器**  
纯 TypeScript 手写词法器 / 递归下降解析器 / 事件驱动引擎 · 一键导出 `.vcd` · 零后端依赖

[在线体验 (Live Demo)](https://faertong123.github.io/verilog-playground/) · [English README](README_EN.md) · [仿真引擎](src/verilog/simulator.ts) · [MITNC-1.0 License](LICENSE)

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18.3-61DAFB?style=flat-square&logo=react&logoColor=111)
![Tests](https://img.shields.io/badge/Node_Test-22%2F22_passing-34d399?style=flat-square)
![Pages](https://img.shields.io/badge/GitHub_Pages-Live-f97316?style=flat-square&logo=githubpages&logoColor=white)
![License](https://img.shields.io/badge/License-MITNC--1.0-f97316?style=flat-square)

</div>

---

## 核心特性

- **纯 TypeScript Verilog 子集引擎**：支持 ANSI/非 ANSI 端口、`[MSB:LSB]` 参数化位宽、Sized Literals（`4'b1010` / `8'hFF`）、`assign`、`always @(posedge clk / *)`、`if/else`、`case/default`、位切片、拼接 `{a, b}`，严格区分阻塞赋值 (`=`) 与非阻塞并行赋值 (`<=`)。
- **6 大经典 IC 课程预设**：`4-Bit ALU`、`交通灯 FSM`、`UART 发送器`、`PWM 发生器`、`4-Bit LFSR 伪随机`、`Fibonacci 数据通路`。
- **交互式波形与 Testbench**：单比特方波 + 多比特总线菱形数据包（支持 `HEX / DEC / BIN` 切换与缩放），点击表格即可修改每拍输入激励，并支持导出 IEEE-1364 `.vcd` 文件供 GTKWave / Surfer 打开。

## 快速开始

```bash
npm install
npm run dev      # http://localhost:5177
npm test         # 运行 22 项 Verilog 引擎单元测试
npm run build    # TypeScript 检查 + Vite 构建
```

## 开源协议

本项目采用 **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`）。
