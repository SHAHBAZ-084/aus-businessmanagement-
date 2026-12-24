import React, { useEffect, useRef, useState } from 'react';
import { formatDateAU, parseDisplayDate } from '../../shared/calc';

export function DateField({
  value,
  onChange,
  ariaLabel,
  disabled,
  min,
}: {
  value: string;
  onChange: (iso: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  min?: string;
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

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker || disabled) return;
    if (typeof picker.showPicker === 'function') picker.showPicker();
    else picker.click();
  };

  return (
    <div className="date-field">
      <div className="date-field-box">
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
        />
        <button
          type="button"
          className="date-field-btn"
          disabled={disabled}
          aria-label="Open calendar"
          onMouseDown={(e) => e.preventDefault()}
          onClick={openPicker}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M3 10h18" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M8 3v4M16 3v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <input
          ref={pickerRef}
          className="date-field-picker"
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value || ''}
          min={min || undefined}
          disabled={disabled}
          onChange={(e) => {
            setError('');
            onChange(e.target.value);
          }}
        />
      </div>
      {error ? (
        <span className="mu" style={{ color: '#b42318' }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
