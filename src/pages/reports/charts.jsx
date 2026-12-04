// Report charts: one component per chart type the reports send (area, bar, hbar, stacked, pie, line, combo,
// groupedh), all in the Koko palette with formatted axes, tooltips and value labels.
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, LineChart, Line, ComposedChart, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, CartesianGrid, Legend, LabelList,
} from 'recharts'

// Wine, champagne, rose, slate, green… then lighter steps
export const PALETTE = ['#7B2D45', '#C9A96E', '#A9506B', '#5E5862', '#22A55A', '#D99DB0', '#B08F55', '#E39B2B', '#2C2830', '#86C9A0', '#EBC9D3', '#DDC79C']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmt(v, format, currency) {
  if (v == null || v === '') return '—'
  if (format === 'money') return `PKR ${Math.round(Number(v)).toLocaleString('en-PK')}`
  if (format === 'currency') return `${currency || ''} ${Number(v).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`.trim()
  if (format === 'percent') return `${Number(v).toLocaleString('en-PK', { maximumFractionDigits: 1 })}%`
  if (format === 'days') return `${Number(v).toLocaleString('en-PK', { maximumFractionDigits: 1 })} day${Number(v) === 1 ? '' : 's'}`
  if (format === 'number') return Number(v).toLocaleString('en-PK', { maximumFractionDigits: 2 })
  if (format === 'date') return fmtDay(v, true)
  if (format === 'day') return fmtDay(v, false)
  if (format === 'month') return fmtMonth(v)
  return String(v)
}
export function fmtDay(d, year = true) {
  if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return d || '—'
  return `${Number(d.slice(8, 10))} ${MONTHS.at(Number(d.slice(5, 7)) - 1)}${year ? ` ${d.slice(0, 4)}` : ''}`
}
export const fmtMonth = (m) => (m && /^\d{4}-\d{2}/.test(m) ? `${MONTHS.at(Number(m.slice(5, 7)) - 1)} ${m.slice(0, 4)}` : m || '—')
const compact = (n, format, currency) => {
  const a = Math.abs(n), sign = n < 0 ? '-' : ''
  const short = a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : `${Math.round(a * 10) / 10}`
  return format === 'percent' ? `${sign}${short}%` : format === 'currency' && currency ? `${sign}${short}` : `${sign}${short}`
}
const xTick = (fmtType) => (v) => (fmtType === 'day' ? fmtDay(v, false) : fmtType === 'month' ? fmtMonth(v).replace(/ (\d{2})(\d{2})$/, " '$2") : String(v).length > 16 ? `${String(v).slice(0, 15)}…` : v)

function Tip({ active, payload, label, chart, currency }) {
  if (!active || !payload?.length) return null
  const title = chart.xFormat === 'day' ? fmtDay(label) : chart.xFormat === 'month' ? fmtMonth(label) : label
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-lift">
      <p className="mb-1 font-semibold text-ink">{title}</p>
      {payload.filter((p) => p.value != null).map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-ink-soft">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color || p.fill }} />
          <span>{p.name}</span><span className="ml-auto pl-3 font-semibold tabular-nums text-ink">{fmt(p.value, chart.series.find((s) => s.key === p.dataKey)?.axis === 'right' ? 'number' : chart.format, currency)}</span>
        </p>
      ))}
    </div>
  )
}

const axis = { tick: { fontSize: 11, fill: 'currentColor' }, className: 'text-faint', axisLine: false, tickLine: false }
const grid = <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-line" vertical={false} />
const legend = <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />

function PieBlock({ chart, currency }) {
  const s = chart.series[0]
  // The 7 biggest slices, the rest together as Other, so the chart and its key stay readable
  const all = chart.data.filter((d) => Number(d[s.key]) > 0).sort((a, b) => Number(b[s.key]) - Number(a[s.key]))
  const data = all.length > 8 ? [...all.slice(0, 7), { [chart.x]: `Other (${all.length - 7})`, [s.key]: all.slice(7).reduce((t, d) => t + Number(d[s.key]), 0) }] : all
  const total = data.reduce((t, d) => t + Number(d[s.key]), 0)
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="relative h-60">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey={s.key} nameKey={chart.x} innerRadius="58%" outerRadius="88%" paddingAngle={data.length > 1 ? 1.5 : 0} stroke="none" isAnimationActive={false}>
              {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
            </Pie>
            <Tooltip content={<Tip chart={{ ...chart, xFormat: null }} currency={currency} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <p className="text-[11px] uppercase tracking-wider text-muted">Total</p>
          <p className="font-display text-lg font-semibold tabular-nums text-ink">{chart.format === 'money' ? compact(total) : fmt(total, chart.format, currency)}</p>
        </div>
      </div>
      <ul className="space-y-1.5 text-sm">
        {data.map((d, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 flex-shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="min-w-0 flex-1 truncate text-ink-soft">{d[chart.x]}</span>
            <span className="tabular-nums text-muted">{total ? `${Math.round((Number(d[s.key]) / total) * 1000) / 10}%` : ''}</span>
            <span className="w-28 text-right font-semibold tabular-nums text-ink">{fmt(d[s.key], chart.format, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ReportChart({ chart, currency }) {
  const { type, data, x, series } = chart
  const tip = <Tooltip cursor={{ fill: 'rgba(201,169,110,0.12)' }} content={<Tip chart={chart} currency={currency} />} />
  const yTick = (v) => compact(v, chart.format, currency)
  if (!data?.length) return <p className="py-10 text-center text-sm text-muted">Nothing to show for these dates.</p>
  if (type === 'pie') return <PieBlock chart={chart} currency={currency} />
  // Many categories in upright bars can't be read: show the top 15 as a ranked list of bars instead
  if (type === 'bar' && !chart.xFormat && data.length > 12) {
    const key = series[0].key
    return <ReportChart chart={{ ...chart, type: 'hbar', data: [...data].sort((a, b) => Number(b[key]) - Number(a[key])).slice(0, 15) }} currency={currency} />
  }
  const height = type === 'hbar' || type === 'groupedh' ? Math.max(220, data.length * (type === 'groupedh' ? 34 : 28) + 40) : 280
  const many = data.length > 14
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {type === 'area' ? (
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs><linearGradient id={`g-${chart.title}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={PALETTE[0]} stopOpacity={0.32} /><stop offset="100%" stopColor={PALETTE[0]} stopOpacity={0} /></linearGradient></defs>
            {grid}<XAxis dataKey={x} tickFormatter={xTick(chart.xFormat)} minTickGap={24} {...axis} /><YAxis tickFormatter={yTick} width={56} {...axis} />{tip}{series.length > 1 && legend}
            {series.map((s, i) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.dashed ? PALETTE[1] : PALETTE[i % PALETTE.length]} strokeWidth={s.dashed ? 1.75 : 2.5}
              strokeDasharray={s.dashed ? '5 4' : undefined} fill={s.dashed ? 'none' : `url(#g-${chart.title})`} isAnimationActive={false} dot={false} />)}
          </AreaChart>
        ) : type === 'line' ? (
          <LineChart data={data} margin={{ top: 16, right: 16, left: 0, bottom: 0 }}>
            {grid}<XAxis dataKey={x} tickFormatter={xTick(chart.xFormat)} {...axis} /><YAxis tickFormatter={yTick} width={48} domain={chart.format === 'percent' ? [0, 100] : ['auto', 'auto']} {...axis} />{tip}
            {series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={PALETTE[i]} strokeWidth={2.5} dot={{ r: 3, fill: PALETTE[i] }} connectNulls isAnimationActive={false}>
              {!many && <LabelList dataKey={s.key} position="top" formatter={(v) => (v == null ? '' : compact(v, chart.format))} style={{ fontSize: 10, fill: '#5E5862' }} />}
            </Line>)}
          </LineChart>
        ) : type === 'combo' ? (
          <ComposedChart data={data} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
            {grid}<XAxis dataKey={x} tickFormatter={xTick(chart.xFormat)} {...axis} /><YAxis tickFormatter={yTick} width={56} {...axis} />
            {series.some((s) => s.axis === 'right') && <YAxis yAxisId="right" orientation="right" width={40} {...axis} />}
            {tip}{legend}
            {series.filter((s) => !s.line).map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={PALETTE[i % PALETTE.length]} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />)}
            {series.filter((s) => s.line).map((s) => <Line key={s.key} yAxisId={s.axis === 'right' ? 'right' : undefined} type="monotone" dataKey={s.key} name={s.label} stroke={PALETTE[8]} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />)}
          </ComposedChart>
        ) : type === 'stacked' ? (
          <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            {grid}<XAxis dataKey={x} tickFormatter={xTick(chart.xFormat)} minTickGap={12} {...axis} /><YAxis tickFormatter={yTick} width={56} {...axis} />{tip}{legend}
            {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={PALETTE[i % PALETTE.length]} maxBarSize={44} isAnimationActive={false}
              radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]} />)}
          </BarChart>
        ) : type === 'hbar' || type === 'groupedh' ? (
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 72, left: 4, bottom: 0 }}>
            <XAxis type="number" hide /><YAxis type="category" dataKey={x} width={150} tickFormatter={xTick(null)} {...axis} className="text-ink-soft" />{tip}{type === 'groupedh' && legend}
            {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={PALETTE[i % PALETTE.length]} radius={[0, 5, 5, 0]} barSize={type === 'groupedh' ? 10 : 16} isAnimationActive={false}>
              <LabelList dataKey={s.key} position="right" formatter={(v) => (chart.format === 'money' ? compact(v) : fmt(v, chart.format, currency))} style={{ fontSize: 11, fill: '#5E5862', fontWeight: 600 }} />
            </Bar>)}
          </BarChart>
        ) : (
          <BarChart data={data} margin={{ top: 20, right: 12, left: 0, bottom: 0 }}>
            {grid}<XAxis dataKey={x} tickFormatter={xTick(chart.xFormat)} interval={many ? 'preserveStartEnd' : 0} {...axis} /><YAxis tickFormatter={yTick} width={56} {...axis} />{tip}
            {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={PALETTE[i % PALETTE.length]} radius={[5, 5, 0, 0]} maxBarSize={48} isAnimationActive={false}>
              {!many && <LabelList dataKey={s.key} position="top" formatter={(v) => (v ? (chart.format === 'money' || chart.format === 'currency' ? compact(v) : fmt(v, chart.format, currency)) : '')} style={{ fontSize: 10.5, fill: '#5E5862', fontWeight: 600 }} />}
              {series.length === 1 && data.length <= 12 && data.map((_, j) => <Cell key={j} fill={PALETTE[(i + j) % 2 === 0 ? 0 : 2]} />)}
            </Bar>)}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  )
}
