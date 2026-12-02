import { useId } from "react";
import { formatNumber } from "../lib/format";

export interface Point {
  label: string;
  value: number;
}

export function Sparkline({
  values,
  tone = "accent",
  width = 120,
  height = 36,
}: {
  values: number[];
  tone?: "accent" | "warn" | "bad";
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = height - 3 - ((value - min) / span) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg className={`sparkline sparkline-${tone}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AreaChart({
  data,
  height = 230,
  formatValue = (value: number) => formatNumber(Math.round(value)),
  ariaLabel,
}: {
  data: Point[];
  height?: number;
  formatValue?: (value: number) => string;
  ariaLabel: string;
}) {
  const gradientId = useId().replace(/:/g, "");
  const width = 640;
  const padding = { top: 16, right: 12, bottom: 30, left: 12 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  if (data.length < 2) return null;
  const max = Math.max(...data.map((point) => point.value));
  const min = Math.min(...data.map((point) => point.value));
  const span = max - min || 1;
  const step = chartWidth / (data.length - 1);
  const coords = data.map((point, index) => ({
    x: padding.left + index * step,
    y: padding.top + chartHeight - ((point.value - min) / span) * chartHeight,
    point,
  }));
  const line = coords.map((entry) => `${entry.x.toFixed(1)},${entry.y.toFixed(1)}`).join(" ");
  const area = `${padding.left},${padding.top + chartHeight} ${line} ${(padding.left + chartWidth).toFixed(1)},${padding.top + chartHeight}`;

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
        const y = padding.top + chartHeight * ratio;
        return (
          <line
            key={ratio}
            x1={padding.left}
            x2={padding.left + chartWidth}
            y1={y}
            y2={y}
            className="chart-grid"
          />
        );
      })}
      <polygon points={area} fill={`url(#${gradientId})`} />
      <polyline points={line} fill="none" className="chart-line" />
      {coords.map((entry) => (
        <circle key={entry.point.label} cx={entry.x} cy={entry.y} r={3} className="chart-dot">
          <title>
            {entry.point.label}: {formatValue(entry.point.value)}
          </title>
        </circle>
      ))}
      {data.map((point, index) => (
        <text
          key={point.label}
          x={padding.left + index * step}
          y={height - 8}
          textAnchor="middle"
          className="chart-label"
        >
          {index % 2 === 0 ? point.label : ""}
        </text>
      ))}
    </svg>
  );
}

export function BarChart({
  data,
  height = 220,
  formatValue = (value: number) => formatNumber(value),
  ariaLabel,
}: {
  data: Point[];
  height?: number;
  formatValue?: (value: number) => string;
  ariaLabel: string;
}) {
  const width = 640;
  const padding = { top: 16, right: 12, bottom: 30, left: 12 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  if (data.length === 0) return null;
  const max = Math.max(...data.map((point) => point.value)) || 1;
  const slot = chartWidth / data.length;
  const barWidth = Math.max(8, Math.min(26, slot * 0.55));

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={ariaLabel}
    >
      {[0, 0.5, 1].map((ratio) => {
        const y = padding.top + chartHeight * ratio;
        return (
          <line
            key={ratio}
            x1={padding.left}
            x2={padding.left + chartWidth}
            y1={y}
            y2={y}
            className="chart-grid"
          />
        );
      })}
      {data.map((point, index) => {
        const barHeight = Math.max(2, (point.value / max) * chartHeight);
        const x = padding.left + slot * index + (slot - barWidth) / 2;
        const y = padding.top + chartHeight - barHeight;
        return (
          <g key={point.label}>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx={4}
              className="chart-bar"
            >
              <title>
                {point.label}: {formatValue(point.value)}
              </title>
            </rect>
            {index % 2 === 0 ? (
              <text
                x={x + barWidth / 2}
                y={height - 8}
                textAnchor="middle"
                className="chart-label"
              >
                {point.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function Gauge({
  percent,
  label,
  caption,
  size = 148,
}: {
  percent: number;
  label: string;
  caption?: string;
  size?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = size / 2 - 12;
  const circumference = 2 * Math.PI * radius;
  const dash = (clamped / 100) * circumference;
  const tone = clamped >= 90 ? "bad" : clamped >= 75 ? "warn" : "accent";
  return (
    <div className={`gauge gauge-${tone}`} style={{ width: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${Math.round(clamped)}%`}>
        <circle cx={size / 2} cy={size / 2} r={radius} className="gauge-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          className="gauge-value"
          strokeDasharray={`${dash} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="gauge-label">
        <strong>{formatNumber(Math.round(clamped))}٪</strong>
        <span>{caption ?? label}</span>
      </div>
    </div>
  );
}

export function MiniBars({
  values,
  tone = "accent",
}: {
  values: number[];
  tone?: "accent" | "warn";
}) {
  const max = Math.max(...values) || 1;
  return (
    <span className={`mini-bars mini-bars-${tone}`} aria-hidden="true">
      {values.map((value, index) => (
        <span key={index} style={{ height: `${Math.max(12, (value / max) * 100)}%` }} />
      ))}
    </span>
  );
}
