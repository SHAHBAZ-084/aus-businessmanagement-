import React, { useEffect, useRef, useState } from 'react';
import { formatDateAU, parseDisplayDate } from '../../shared/calc';

export function DateField({
  value,
  onChange,
  ariaLabel,
  disabled,
}: {
  value: string;
  onChange: (iso: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value ? formatDateAU(value) : '');
  const [error, setError] = useState('');

  useEffect(() => {
    setText(value ? formatDateAU(value) : '');
    setError('');
  }, [value]);

  const commit = (next: string) => {
    const parsed = parseDisplayDate(next);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError('');
    setText(parsed.iso ? formatDateAU(parsed.iso) : '');
    if (parsed.iso !== (value || '')) onChange(parsed.iso);
  };

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, minWidth: 150 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input
          className="in"
          aria-label={ariaLabel || 'Date'}
          placeholder="DD/MM/YY"
          value={text}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value);
            setError('');
          }}
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(text);
            }
          }}
          style={{ width: 110 }}
        />
        <button
          type="button"
          className="b ol"
          disabled={disabled}
          aria-label="Open calendar"
          onClick={() => {
            const picker = pickerRef.current;
            if (!picker) return;
            if (typeof picker.showPicker === 'function') picker.showPicker();
            else picker.click();
          }}
        >
          Calendar
        </button>
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value || ''}
          disabled={disabled}
          onChange={(e) => {
            setError('');
            onChange(e.target.value);
          }}
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
        />
      </div>
      {error ? <span className="mu" style={{ color: '#b42318' }}>{error}</span> : null}
    </div>
  );
}
