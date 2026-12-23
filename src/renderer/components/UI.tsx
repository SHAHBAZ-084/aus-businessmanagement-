import React from 'react';
import { PILL_COLOURS } from '../../shared/constants';
import { Business } from '../../shared/types';

export function NavIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    dash: (
      <>
        <path d="M3 16a9 9 0 0118 0" />
        <path d="M12 16l4-6" />
      </>
    ),
    con: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
      </>
    ),
    acc: (
      <>
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="M9 8h6M9 12h6M9 16h3" />
      </>
    ),
    tsk: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12l3 3 5-6" />
      </>
    ),
    job: <path d="M14 6a4 4 0 005 5l-9 9a2 2 0 01-3-3z" />,
    rep: <path d="M3 6h7l2 2h9v11H3z" />,
    adm: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" />
      </>
    ),
    bell: (
      <>
        <path d="M6 16v-5a6 6 0 0112 0v5l2 2H4z" />
        <path d="M10 21h4" />
      </>
    ),
    person: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
      </>
    ),
  };
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name] || null}
    </svg>
  );
}

export function BuildingOutlineIcon({ size = 48 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--ti)"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 21h18" />
      <path d="M5 21V7l7-4 7 4v14" />
      <path d="M9 21v-5h6v5" />
      <path d="M9 10h.01M15 10h.01M9 13h.01M15 13h.01" />
    </svg>
  );
}

export function BusinessLogo({
  business,
  height = 36,
}: {
  business?: Business | null;
  height?: number;
}) {
  if (!business) return null;
  if (business.logo_data_url) {
    return (
      <img
        src={business.logo_data_url}
        alt={business.name}
        style={{ height, maxWidth: height * 4, objectFit: 'contain' }}
      />
    );
  }
  const initials =
    business.name.length <= 4
      ? business.name
      : business.name
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0])
          .join('')
          .slice(0, 4)
          .toUpperCase();
  return (
    <span className="rhs" style={{ fontSize: Math.round(height * 0.55) }}>
      {initials || 'BIZ'}
    </span>
  );
}

export function Pill({ label, colour }: { label: string; colour?: string }) {
  const c = colour || PILL_COLOURS[label] || 'n';
  return <span className={`pt ${c}`}>{label}</span>;
}

export interface StatBoxItem {
  value: string | number;
  label: string;
  colour: 'r' | 'o' | 'g' | 'b' | 'p' | 't' | 'n';
  onClick?: () => void;
}

export function StatBoxes({ items }: { items: StatBoxItem[] }) {
  return (
    <div className="sxr">
      {items.map((it, idx) => (
        <button
          key={idx}
          type="button"
          className={`sx ${it.colour}`}
          onClick={it.onClick}
          style={{ cursor: it.onClick ? 'pointer' : 'default' }}
        >
          <b>{it.value}</b>
          <small>{it.label}</small>
        </button>
      ))}
    </div>
  );
}

export function Tabs({
  items,
  active,
  onChange,
}: {
  items: string[];
  active: string;
  onChange: (val: string) => void;
}) {
  return (
    <div className="tbs">
      {items.map((x) => (
        <button
          key={x}
          type="button"
          className={active === x ? 'on' : ''}
          onClick={() => onChange(x)}
        >
          {x}
        </button>
      ))}
    </div>
  );
}

export function Segmented({
  options,
  value,
  onChange,
  width,
}: {
  options: string[];
  value: string;
  onChange: (val: string) => void;
  width?: number;
}) {
  return (
    <div className="sg" style={width ? { width } : undefined}>
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          className={value === opt ? 'on' : ''}
          onClick={() => onChange(opt)}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  footer,
  width = 640,
  children,
}: {
  title: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  width?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="md-overlay" role="dialog" aria-modal="true">
      <div className="mb" style={{ maxWidth: width }}>
        <div className="mh">
          <b>{title}</b>
          <button type="button" className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="mbd">{children}</div>
        {footer ? <div className="mf">{footer}</div> : null}
      </div>
    </div>
  );
}

export function FieldRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fl">
      <label>{label}</label>
      <div>{children}</div>
    </div>
  );
}

export function DonutChart({
  values,
  colours,
  centerText,
}: {
  values: number[];
  colours: string[];
  centerText: string | number;
}) {
  const total = values.reduce((s, x) => s + x, 0) || 1;
  const r = 44;
  const K = 2 * Math.PI * r;
  let offset = 0;

  return (
    <svg viewBox="0 0 120 120" width="120" height="120">
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--ln)" strokeWidth="14" />
      {values.map((v, i) => {
        const dash = `${(v / total) * K} ${K}`;
        const dashOffset = (-offset / total) * K;
        offset += v;
        return (
          <circle
            key={i}
            cx="60"
            cy="60"
            r={r}
            fill="none"
            stroke={colours[i]}
            strokeWidth="14"
            strokeDasharray={dash}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 60 60)"
          />
        );
      })}
      <text
        x="60"
        y="68"
        textAnchor="middle"
        fontSize="24"
        fontWeight="700"
        fill="currentColor"
      >
        {centerText}
      </text>
    </svg>
  );
}

export function BarChart({
  values,
  labels,
  colour = '#e88a96',
}: {
  values: number[];
  labels: string[];
  colour?: string;
}) {
  const max = Math.max(...values, 1);
  const w = Math.max(values.length * 50, 150);
  return (
    <svg viewBox={`0 0 ${w} 110`} width="100%" height="110">
      {values.map((v, i) => {
        const h = (v / max) * 80;
        return (
          <g key={i}>
            <rect
              x={i * 50 + 8}
              y={90 - h}
              width="34"
              height={h}
              rx="3"
              fill={colour}
            />
            <text
              x={i * 50 + 25}
              y="106"
              textAnchor="middle"
              fontSize="10"
              fill="var(--mu)"
            >
              {labels[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function SparkLine({ points }: { points: number[] }) {
  if (!points.length) return null;
  const max = Math.max(...points, 10);
  const step = points.length > 1 ? 200 / (points.length - 1) : 200;
  const pts = points
    .map((v, i) => `${(i * step).toFixed(1)},${(58 - (v / max) * 48).toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox="0 0 200 60" width="100%" height="60">
      <polyline fill="none" stroke="#d94f5c" strokeWidth="2" points={pts} />
    </svg>
  );
}
