/* MetricTile — a single labelled metric value (recall/precision/citation/
   pass-total/cost tile) in the Evals tab's "latest run" row. Presentational
   only — the parent passes an already-formatted string. */
import { s } from "../../styles";

export function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div style={s.tile}>
      <div style={s.tileLabel}>{label}</div>
      <div style={s.tileValue}>{value}</div>
    </div>
  );
}
