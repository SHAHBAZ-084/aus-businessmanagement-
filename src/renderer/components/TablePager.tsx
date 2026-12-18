import React from 'react';

export function TablePager({
  page,
  pageSize,
  total,
  onChange,
  disabled,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  disabled?: boolean;
}) {
  const size = Math.max(1, pageSize || 25);
  const totalPages = Math.max(1, Math.ceil(Math.max(0, total) / size) || 1);
  const current = Math.min(Math.max(1, page || 1), totalPages);
  const from = total === 0 ? 0 : (current - 1) * size + 1;
  const to = Math.min(total, current * size);

  const go = (p: number) => {
    if (disabled) return;
    const next = Math.min(Math.max(1, p), totalPages);
    if (next !== current) onChange(next);
  };

  return (
    <div className="row table-pager" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
      <span className="mu">
        Showing {from}–{to} of {total}
      </span>
      <span className="sp" />
      <button type="button" className="b ol" disabled={disabled || current <= 1} onClick={() => go(1)}>
        First
      </button>
      <button
        type="button"
        className="b ol"
        disabled={disabled || current <= 1}
        onClick={() => go(current - 1)}
      >
        Previous
      </button>
      <span className="mu" style={{ minWidth: 90, textAlign: 'center' }}>
        Page {current} / {totalPages}
      </span>
      <button
        type="button"
        className="b ol"
        disabled={disabled || current >= totalPages}
        onClick={() => go(current + 1)}
      >
        Next
      </button>
      <button
        type="button"
        className="b ol"
        disabled={disabled || current >= totalPages}
        onClick={() => go(totalPages)}
      >
        Last
      </button>
    </div>
  );
}
