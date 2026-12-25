import { useMemo, useRef, useState, type MouseEvent } from "react";
import {
  Activity,
  Code2,
  Download,
  Github,
  Moon,
  RotateCcw,
  Sun,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { VERILOG_PRESETS, type VerilogPreset } from "./verilog/presets.ts";
import { simulateVerilog } from "./verilog/simulator.ts";
import { exportToVcd } from "./verilog/vcd.ts";
import { VerilogError, type BusRadix, type StimulusMap } from "./verilog/types.ts";
import WaveformViewer from "./components/WaveformViewer.tsx";
import StimulusEditor from "./components/StimulusEditor.tsx";

type DocumentWithVT = Document & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> };
};

export default function App() {
  const [presetId, setPresetId] = useState<string>(VERILOG_PRESETS[0].id);
  const [code, setCode] = useState<string>(VERILOG_PRESETS[0].code);
  const [cycles, setCycles] = useState<number>(VERILOG_PRESETS[0].cycles);
  const [stimulus, setStimulus] = useState<StimulusMap>(VERILOG_PRESETS[0].stimulus);
  const [radix, setRadix] = useState<BusRadix>("HEX");
  const [zoom, setZoom] = useState<number>(1.0);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("verilog-pg-theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const selectPreset = (p: VerilogPreset) => {
    setPresetId(p.id);
    setCode(p.code);
    setCycles(p.cycles);
    setStimulus(JSON.parse(JSON.stringify(p.stimulus)));
  };

  const simResult = useMemo(() => {
    try {
      const trace = simulateVerilog(code, stimulus, cycles);
      return { trace, error: null as VerilogError | Error | null };
    } catch (err) {
      return { trace: null, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }, [code, stimulus, cycles]);

  const errorLine = simResult.error instanceof VerilogError ? simResult.error.line : -1;
  const lineCount = code.split("\n").length;

  const editableInputs = useMemo(() => {
    if (!simResult.trace) return [];
    return simResult.trace.signals.filter(
      (s) => s.direction === "input" && s.name !== simResult.trace!.clockName
    );
  }, [simResult.trace]);

  const handleStimChange = (name: string, cycleIdx: number, val: number) => {
    setStimulus((prev) => {
      const next = [...(prev[name] ?? Array.from({ length: cycles }, () => 0))];
      while (next.length < cycles) next.push(0);
      next[cycleIdx] = val;
      return { ...prev, [name]: next };
    });
  };

  const handleDownloadVcd = () => {
    if (!simResult.trace) return;
    const vcd = exportToVcd(simResult.trace);
    const blob = new Blob([vcd], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${simResult.trace.moduleName}.vcd`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    const next: "dark" | "light" = theme === "dark" ? "light" : "dark";
    const root = document.documentElement;
    const x = e.clientX || window.innerWidth - 36;
    const y = e.clientY || 28;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.style.setProperty("--theme-x", `${x}px`);
    root.style.setProperty("--theme-y", `${y}px`);
    root.style.setProperty("--theme-r", `${r}px`);

    const doc = document as DocumentWithVT;
    if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.dataset.theme = next;
      setTheme(next);
      return;
    }
    root.classList.remove("theme-to-dark", "theme-to-light");
    root.classList.add(next === "dark" ? "theme-to-dark" : "theme-to-light");
    const vt = doc.startViewTransition(() => {
      root.dataset.theme = next;
      setTheme(next);
    });
    vt.finished.finally(() => root.classList.remove("theme-to-dark", "theme-to-light"));
  };

  const activePreset = VERILOG_PRESETS.find((p) => p.id === presetId) ?? VERILOG_PRESETS[0];

  return (
    <div className="vp-shell">
      <header className="vp-header">
        <div className="vp-header-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <Code2 size={20} />
            </div>
            <div>
              <h1>Verilog Playground</h1>
              <p>纯 TypeScript Verilog 词法/语法解析 + 周期精确仿真 + VCD 导出</p>
            </div>
          </div>

          <div className="header-actions">
            {simResult.trace ? (
              <span className="badge ok">● 编译通过 · {simResult.trace.moduleName}</span>
            ) : (
              <span className="badge err">● 语法/仿真错误</span>
            )}
            <button
              type="button"
              className="pill-btn primary"
              onClick={handleDownloadVcd}
              disabled={!simResult.trace}
            >
              <Download size={13} /> 导出 .VCD
            </button>
            <button type="button" className="icon-btn" onClick={toggleTheme} aria-label="切换主题">
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <a
              className="icon-btn"
              href="https://github.com/faertong123/verilog-playground"
              target="_blank"
              rel="noreferrer"
              aria-label="GitHub"
            >
              <Github size={17} />
            </a>
          </div>
        </div>
      </header>

      <main className="vp-main">
        <div className="card" style={{ padding: "12px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div className="pill-group">
              {VERILOG_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`pill-btn ${presetId === p.id ? "active" : ""}`}
                  onClick={() => selectPreset(p)}
                >
                  {p.nameZh}
                </button>
              ))}
            </div>
            <span className="badge copper">{activePreset.category}</span>
          </div>
          <p className="card-sub" style={{ marginTop: 8 }}>{activePreset.description}</p>
        </div>

        <div className="ide-grid">
          <div className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title"><Code2 size={16} color="var(--accent)" /> Verilog RTL 源码编辑器</h2>
                <p className="card-sub">支持 assign、always @(posedge clk / *)、if/case、位切片、拼接与 = / &lt;=</p>
              </div>
              <button
                type="button"
                className="pill-btn"
                onClick={() => selectPreset(activePreset)}
              >
                <RotateCcw size={12} /> 恢复预设
              </button>
            </div>

            <div className="editor-wrap">
              <div className="editor-gutter mono" ref={gutterRef}>
                {Array.from({ length: lineCount }, (_, idx) => {
                  const ln = idx + 1;
                  return (
                    <div key={ln} className={`gutter-line ${ln === errorLine ? "err-line" : ""}`}>
                      {ln}
                    </div>
                  );
                })}
              </div>
              <textarea
                className="code-textarea"
                spellCheck={false}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onScroll={(e) => {
                  if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
              />
            </div>

            {simResult.error && (
              <div className="error-box">{simResult.error.message}</div>
            )}
            {simResult.trace?.warnings.map((w) => (
              <div key={w} className="error-box" style={{ color: "var(--amber)", borderColor: "rgba(251,191,36,0.4)", background: "rgba(251,191,36,0.1)" }}>
                ⚠ {w}
              </div>
            ))}
          </div>

          <div className="stack">
            <div className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title"><Activity size={16} color="var(--cyan)" /> 交互式逻辑分析仪波形</h2>
                  <p className="card-sub">单比特方波 + 多比特总线菱形数据包（修改代码或激励后毫秒级重绘）</p>
                </div>
                <div className="pill-group">
                  {(["HEX", "DEC", "BIN"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`pill-btn cyan mono ${radix === r ? "active" : ""}`}
                      onClick={() => setRadix(r)}
                    >
                      {r}
                    </button>
                  ))}
                  <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))} aria-label="缩小">
                    <ZoomOut size={14} />
                  </button>
                  <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))} aria-label="放大">
                    <ZoomIn size={14} />
                  </button>
                </div>
              </div>

              {simResult.trace ? (
                <WaveformViewer trace={simResult.trace} radix={radix} zoom={zoom} />
              ) : (
                <div className="card-sub" style={{ padding: 24, textAlign: "center" }}>
                  请先修复左侧代码语法错误以重新生成波形。
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">激励向量编辑器 (Testbench Stimulus)</h2>
                  <p className="card-sub">点击每拍开关或修改总线数值，实时驱动仿真</p>
                </div>
                <div className="pill-group" style={{ alignItems: "center" }}>
                  <span className="badge mono">{cycles} cycles</span>
                  <button type="button" className="pill-btn" onClick={() => setCycles((c) => Math.max(4, c - 2))}>−2</button>
                  <button type="button" className="pill-btn" onClick={() => setCycles((c) => Math.min(24, c + 2))}>+2</button>
                </div>
              </div>
              <StimulusEditor
                inputs={editableInputs}
                cycles={cycles}
                stimulus={stimulus}
                onChange={handleStimChange}
              />
            </div>
          </div>
        </div>
      </main>

      <footer className="vp-footer">
        <span>Verilog Playground · 纯前端 HDL 仿真引擎（零后端 / 零 WASM 下载）</span>
        <span>
          生态：
          <a href="https://faertong123.github.io/" target="_blank" rel="noreferrer">Portfolio</a>
          {" · "}
          <a href="https://faertong123.github.io/ic-physics-lab/" target="_blank" rel="noreferrer">ic-physics-lab</a>
          {" · "}
          <a href="https://faertong123.github.io/chip-layout-studio/" target="_blank" rel="noreferrer">chip-layout-studio</a>
        </span>
        <span>License: MITNC-1.0</span>
      </footer>
    </div>
  );
}
