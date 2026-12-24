import React from 'react';
import { isNegativeTypedValue, pastedTextIsNegative } from '../../shared/nonNegative';

export function NonNegativeInput({
  value,
  onValue,
  ariaLabel,
  step,
  disabled,
  className,
}: {
  value: string | number;
  onValue: (value: string) => void;
  ariaLabel?: string;
  step?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <input
      className={className || 'in'}
      type="number"
      min={0}
      step={step}
      aria-label={ariaLabel}
      disabled={disabled}
      value={value}
      onChange={(e) => {
        if (isNegativeTypedValue(e.target.value)) return;
        onValue(e.target.value);
      }}
      onPaste={(e) => {
        const text = e.clipboardData.getData('text');
        if (pastedTextIsNegative(text)) e.preventDefault();
      }}
    />
  );
}
