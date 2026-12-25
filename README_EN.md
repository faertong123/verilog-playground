<div align="center">

<img src="docs/assets/banner.jpg" alt="Verilog Playground Banner" width="100%" />

# Verilog Playground

**Zero-Dependency Browser Verilog HDL Simulator & Waveform Analyzer**  
Hand-written TypeScript lexer, recursive-descent parser, cycle-accurate simulator & IEEE-1364 `.vcd` exporter

[Live Demo](https://faertong123.github.io/verilog-playground/) · [中文 README](README.md) · [MITNC-1.0 License](LICENSE)

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tests](https://img.shields.io/badge/Node_Test-22%2F22_passing-34d399?style=flat-square)
![Pages](https://img.shields.io/badge/GitHub_Pages-Live-f97316?style=flat-square&logo=githubpages&logoColor=white)
![License](https://img.shields.io/badge/License-MITNC--1.0-f97316?style=flat-square)

</div>

---

## Highlights

- Pure-TS Verilog subset compiler separating blocking (`=`) vs non-blocking (`<=`) semantics.
- 6 built-in presets: `4-Bit ALU`, `Traffic Light FSM`, `UART TX`, `PWM Generator`, `4-Bit LFSR`, `Fibonacci Datapath`.
- Live multi-track SVG waveform viewer (`HEX / DEC / BIN`), editable per-cycle stimulus grid, and 1-click `.vcd` export.

## License

Released under **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`).
