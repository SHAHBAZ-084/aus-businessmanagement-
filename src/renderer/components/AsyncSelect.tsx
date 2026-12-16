import React, { useEffect, useRef, useState } from 'react';

export type AsyncSelectItem = { id: number | string; label: string };

type PageResult = { rows: AsyncSelectItem[]; nextCursor: string | null };

type Props = {
  value: number | string | null;
  /** Display text for the current value when the dropdown is closed */
  label?: string;
  selectedLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  loadPage: (args: { q: string; cursor: string | null }) => Promise<PageResult>;
  onChange: (id: number | string | null, item: AsyncSelectItem | null) => void;
  width?: number | string;
};

/**
 * Type-ahead select for unlimited tables: 50 results per call + Load more.
 * Selected id stays visible even when not in the current page.
 */
export function AsyncSelect({
  value,
  label,
  selectedLabel = '',
  placeholder = 'Search…',
  disabled,
  loadPage,
  onChange,
  width = '100%',
}: Props) {
  const resolvedLabel = label ?? selectedLabel;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<AsyncSelectItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [display, setDisplay] = useState(resolvedLabel);
  const wrapRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDisplay(resolvedLabel);
  }, [resolvedLabel, value]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const fetchPage = async (query: string, cursor: string | null, append: boolean) => {
    setLoading(true);
    try {
      const page = await loadPage({ q: query, cursor });
      setRows((prev) => (append ? [...prev, ...page.rows] : page.rows));
      setNextCursor(page.nextCursor);
    } finally {
      setLoading(false);
    }
  };

  const openSearch = () => {
    if (disabled) return;
    setOpen(true);
    void fetchPage(q, null, false);
  };

  const onType = (text: string) => {
    setQ(text);
    setDisplay(text);
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void fetchPage(text, null, false), 200);
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', width }}>
      <input
        className="in"
        style={{ width: '100%' }}
        disabled={disabled}
        placeholder={placeholder}
        value={open ? q : display || resolvedLabel || ''}
        onFocus={openSearch}
        onChange={(e) => onType(e.target.value)}
      />
      {value != null && value !== '' && !open ? (
        <button
          type="button"
          className="b ol"
          style={{ position: 'absolute', right: 4, top: 4, padding: '2px 6px' }}
          onClick={() => {
            onChange(null, null);
            setQ('');
            setDisplay('');
          }}
        >
          ✕
        </button>
      ) : null}
      {open ? (
        <div
          style={{
            position: 'absolute',
            zIndex: 40,
            left: 0,
            right: 0,
            top: '100%',
            maxHeight: 240,
            overflow: 'auto',
            background: 'var(--panel, #fff)',
            border: '1px solid var(--line, #ccc)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
          }}
        >
          {rows.map((r) => (
            <button
              key={String(r.id)}
              type="button"
              className="b"
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                borderRadius: 0,
                background: value === r.id ? 'var(--tint, #eef5ff)' : 'transparent',
              }}
              onClick={() => {
                onChange(r.id, r);
                setDisplay(r.label);
                setQ('');
                setOpen(false);
              }}
            >
              {r.label}
            </button>
          ))}
          {!rows.length && !loading ? (
            <div className="mu" style={{ padding: 8 }}>
              No matches
            </div>
          ) : null}
          {nextCursor ? (
            <button
              type="button"
              className="b ol"
              style={{ width: '100%', borderRadius: 0 }}
              disabled={loading}
              onClick={() => void fetchPage(q, nextCursor, true)}
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
