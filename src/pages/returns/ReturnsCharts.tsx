// Chart components for the Returns analysis page. Bars/heatmap use the app's existing status
// colors (good/warning/critical — the same three the RateBadge pills already use) since return
// rate is an error-rate metric, not neutral series identity. The composition donut is the one
// true multi-category identity chart on this page, so it borrows three hues validated for
// categorical CVD-safety together (blue/orange/aqua) rather than the app's muted brand tones,
// which read as visually too close together under color-vision deficiency simulation.
import { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie } from "recharts";
import { returnRateBand, type SizeStat, type SkuSizeStat } from "@/lib/returnsAnalysis";

const STATUS_COLOR: Record<ReturnType<typeof returnRateBand>, string> = {
  high: "hsl(var(--destructive))",
  medium: "hsl(var(--warning))",
  low: "hsl(var(--success))",
  na: "hsl(var(--muted-foreground))",
};

const HEATMAP_BG: Record<ReturnType<typeof returnRateBand>, string> = {
  high: "bg-destructive/20",
  medium: "bg-warning/25",
  low: "bg-success/15",
  na: "bg-muted/40",
};

// Validated together for adjacent + all-pairs CVD separation (see dataviz skill palette.md
// slots 1-3) — kept as literal hex since these are a deliberate exception to the app's brand
// tones, needed only for this one identity-carrying chart.
const COMPOSITION_COLORS = ["#2a78d6", "#eb6834", "#1baf7a"];

function truncate(s: string, max: number) {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function SizeRateTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as SizeStat;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-surface-md">
      <div className="font-semibold">{d.size}</div>
      <div className="mt-1 text-muted-foreground">
        <b className="text-foreground">{d.rate}%</b> return rate · {d.delivered} delivered · {d.returns} returned
      </div>
    </div>
  );
}

export function SizeRateBarChart({ rows }: { rows: SizeStat[] }) {
  const height = Math.max(140, rows.length * 32 + 24);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 4 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" unit="%" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} tickLine={false} />
          <YAxis type="category" dataKey="size" width={76} tick={{ fontSize: 11, fill: "hsl(var(--foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} tickLine={false} />
          <Tooltip content={<SizeRateTooltip />} cursor={{ fill: "hsl(var(--accent))" }} />
          <Bar dataKey="rate" radius={[0, 4, 4, 0]} maxBarSize={18}>
            {rows.map((r) => <Cell key={r.size} fill={STATUS_COLOR[returnRateBand(r.rate, r.delivered)]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ReasonTooltip({ active, payload, total }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as { reason: string; count: number };
  return (
    <div className="max-w-[220px] rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-surface-md">
      <div className="font-semibold">{d.reason}</div>
      <div className="mt-1 text-muted-foreground">
        <b className="text-foreground">{d.count}</b> return{d.count === 1 ? "" : "s"} · {((d.count / total) * 100).toFixed(1)}% of shown returns
      </div>
    </div>
  );
}

function ReasonTick({ x, y, payload }: any) {
  return (
    <text x={x} y={y} dy={3} textAnchor="end" fontSize={11} fill="hsl(var(--foreground))">
      {truncate(payload.value, 26)}
    </text>
  );
}

export function ReasonsBarChart({ rows }: { rows: [string, number][] }) {
  const data = rows.map(([reason, count]) => ({ reason, count }));
  const total = data.reduce((s, d) => s + d.count, 0) || 1;
  const height = Math.max(140, data.length * 32 + 24);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 4 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} tickLine={false} />
          <YAxis type="category" dataKey="reason" width={168} tick={<ReasonTick />} axisLine={{ stroke: "hsl(var(--border))" }} tickLine={false} />
          <Tooltip content={<ReasonTooltip total={total} />} cursor={{ fill: "hsl(var(--accent))" }} />
          <Bar dataKey="count" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function CompositionTooltip({ active, payload, total }: any) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as { name: string; value: number };
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-surface-md">
      <div className="font-semibold">{d.name}</div>
      <div className="mt-1 text-muted-foreground">
        <b className="text-foreground">{d.value.toLocaleString("en-IN")}</b> · {((d.value / total) * 100).toFixed(1)}%
      </div>
    </div>
  );
}

export function CompositionDonut({ matched, unmatched, rto }: { matched: number; unmatched: number; rto: number }) {
  const data = [
    { name: "Matched returns", value: matched },
    { name: "Unmatched returns", value: unmatched },
    { name: "Courier RTOs", value: rto },
  ].filter((d) => d.value > 0);
  const total = matched + unmatched + rto;
  if (total === 0) return null;

  return (
    <div className="flex items-center gap-4 rounded-2xl border border-border bg-card p-3 shadow-surface">
      <div className="h-[104px] w-[104px] shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={32} outerRadius={50} paddingAngle={3} stroke="hsl(var(--card))" strokeWidth={2}>
              {data.map((_, i) => <Cell key={i} fill={COMPOSITION_COLORS[i]} />)}
            </Pie>
            <Tooltip content={<CompositionTooltip total={total} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Return composition</div>
        {data.map((d, i) => (
          <div key={d.name} className="flex items-center gap-1.5 text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: COMPOSITION_COLORS[i] }} />
            <span className="text-muted-foreground">{d.name}</span>
            <span className="font-semibold tabular-nums">{d.value.toLocaleString("en-IN")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReturnRateHeatmap({ rows, sizes }: { rows: SkuSizeStat[]; sizes: string[] }) {
  const [hovered, setHovered] = useState<SkuSizeStat | null>(null);
  const skus = Array.from(new Set(rows.map((r) => r.sku))).sort((a, b) => {
    const totalA = rows.filter((r) => r.sku === a).reduce((s, r) => s + r.delivered, 0);
    const totalB = rows.filter((r) => r.sku === b).reduce((s, r) => s + r.delivered, 0);
    return totalB - totalA;
  });
  const cellMap = new Map(rows.map((r) => [r.sku + "||" + r.size, r]));

  if (skus.length === 0 || sizes.length === 0) {
    return <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">No SKU × size data in this selection.</p>;
  }

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full border-collapse text-[10.5px]">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 border-b border-r border-border bg-card p-1.5 text-left font-medium text-muted-foreground">SKU</th>
              {sizes.map((size) => (
                <th key={size} className="min-w-[42px] border-b border-border bg-card p-1 text-center font-medium text-muted-foreground">
                  {size.replace(" Years", "y").replace(" Months", "m")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {skus.map((sku) => (
              <tr key={sku}>
                <td className="sticky left-0 z-10 max-w-[130px] truncate border-r border-border bg-card p-1.5 font-medium" title={sku}>{sku}</td>
                {sizes.map((size) => {
                  const cell = cellMap.get(sku + "||" + size);
                  const band = cell ? returnRateBand(cell.rate, cell.delivered) : "na";
                  return (
                    <td
                      key={size}
                      className={`cursor-default border border-border/60 p-1.5 text-center tabular-nums transition-colors ${HEATMAP_BG[band]} ${hovered === cell ? "ring-2 ring-inset ring-foreground/30" : ""}`}
                      onMouseEnter={() => cell && setHovered(cell)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => cell && setHovered(cell)}
                      onBlur={() => setHovered(null)}
                      tabIndex={cell ? 0 : -1}
                    >
                      {cell ? `${cell.rate}%` : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 min-h-[48px] rounded-xl border border-border bg-card p-2.5 text-xs">
        {hovered ? (
          <>
            <b>{hovered.sku}</b> · {hovered.size} — {hovered.delivered} delivered, {hovered.returns} returned (<b>{hovered.rate}%</b>)
            {hovered.topReasons.length > 0 && (
              <div className="mt-1 text-muted-foreground">{hovered.topReasons.map(([r, n]) => `${r} (${n})`).join(" · ")}</div>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Tap or focus a cell for the exact numbers and top reasons.</span>
        )}
      </div>
    </div>
  );
}
