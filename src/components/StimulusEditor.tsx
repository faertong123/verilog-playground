import type { SignalDecl, StimulusMap } from "../verilog/types.ts";

interface StimulusEditorProps {
  inputs: SignalDecl[];
  cycles: number;
  stimulus: StimulusMap;
  onChange: (name: string, cycle: number, value: number) => void;
}

export default function StimulusEditor({ inputs, cycles, stimulus, onChange }: StimulusEditorProps) {
  if (inputs.length === 0) {
    return (
      <div className="card-sub">
        当前模块为纯自治时序电路（无外部数据输入端口），直接观察右侧时钟驱动波形即可。
      </div>
    );
  }

  return (
    <div style={{ overflowX: "auto" }}>
      <table className="stim-table">
        <thead>
          <tr>
            <th className="stim-name">输入信号</th>
            {Array.from({ length: cycles }, (_, c) => (
              <th key={c} className="mono">T{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {inputs.map((sig) => {
            const arr = stimulus[sig.name] ?? [];
            const maxVal = sig.width >= 31 ? 0x7fffffff : (1 << sig.width) - 1;
            return (
              <tr key={sig.name}>
                <td className="stim-name mono">
                  {sig.width > 1 ? `${sig.name}[${sig.msb}:${sig.lsb}]` : sig.name}
                </td>
                {Array.from({ length: cycles }, (_, c) => {
                  const val = arr[c] ?? 0;
                  if (sig.width === 1) {
                    return (
                      <td key={c}>
                        <button
                          type="button"
                          className={`stim-bit ${val ? "on" : ""}`}
                          onClick={() => onChange(sig.name, c, val ? 0 : 1)}
                        >
                          {val ? 1 : 0}
                        </button>
                      </td>
                    );
                  }
                  return (
                    <td key={c}>
                      <input
                        className="stim-num"
                        type="number"
                        min={0}
                        max={maxVal}
                        value={val}
                        onChange={(e) =>
                          onChange(
                            sig.name,
                            c,
                            Math.max(0, Math.min(maxVal, Number(e.target.value) || 0))
                          )
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
