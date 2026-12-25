import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const OWN_LABEL = 'Type my own description';
const MENU_MAX_HEIGHT = 216;

type MenuPos = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

export function DescriptionCombobox({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const skipOpenRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<MenuPos | null>(null);

  const presets = useMemo(
    () => options.map((item) => String(item || '').trim()).filter(Boolean),
    [options]
  );
  const hasPresets = presets.length > 0;

  const visible = useMemo(() => {
    if (!typing) return presets;
    const q = value.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter((item) => item.toLowerCase().includes(q));
  }, [presets, typing, value]);

  const items = useMemo(() => [OWN_LABEL, ...visible], [visible]);

  const placeMenu = () => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (!box) return;
    const width = Math.max(box.width, 360);
    const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - box.bottom - 8;
    const spaceAbove = box.top - 8;
    const needed = Math.min(MENU_MAX_HEIGHT, Math.max(items.length, 1) * 36);
    const openUp = spaceBelow < needed && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(MENU_MAX_HEIGHT, openUp ? spaceAbove : spaceBelow));
    setPos(
      openUp
        ? { left, width, bottom: window.innerHeight - box.top + 2, maxHeight }
        : { left, width, top: box.bottom + 2, maxHeight }
    );
  };

  const showAll = () => {
    if (!hasPresets) return;
    if (skipOpenRef.current) {
      skipOpenRef.current = false;
      return;
    }
    setTyping(false);
    setOpen(true);
    const match = presets.findIndex((item) => item === value);
    setActive(match >= 0 ? match + 1 : 0);
  };

  const close = () => {
    setOpen(false);
    setTyping(false);
  };

  const choose = (index: number) => {
    if (index <= 0) {
      skipOpenRef.current = true;
      onChange('');
      close();
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    const next = items[index];
    if (next) onChange(next);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    placeMenu();
  }, [open, items.length, value, typing]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onWin = () => placeMenu();
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', onWin);
    window.addEventListener('scroll', onWin, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('resize', onWin);
      window.removeEventListener('scroll', onWin, true);
    };
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const el = menuRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  if (!hasPresets) {
    return (
      <input
        className="in"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <div ref={wrapRef} className="desc-combo">
      <input
        ref={inputRef}
        className="in"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setTyping(true);
          setOpen(true);
          setActive(0);
        }}
        onClick={showAll}
        onFocus={showAll}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) {
              showAll();
              return;
            }
            setActive((i) => Math.min(items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) {
              showAll();
              return;
            }
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            if (!open) return;
            e.preventDefault();
            choose(active);
          } else if (e.key === 'Escape') {
            if (!open) return;
            e.preventDefault();
            close();
          }
        }}
      />
      <button
        type="button"
        className="desc-combo-btn"
        aria-label="Show descriptions"
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open && !typing) {
            close();
            return;
          }
          showAll();
          inputRef.current?.focus();
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M6 9l6 6 6-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              className="desc-combo-menu"
              role="listbox"
              style={{
                left: pos.left,
                width: pos.width,
                top: pos.top,
                bottom: pos.bottom,
                maxHeight: pos.maxHeight,
              }}
            >
              {items.map((item, index) => {
                const selected = index === 0 ? false : item === value;
                return (
                  <button
                    key={`${item}-${index}`}
                    id={`${listId}-${index}`}
                    type="button"
                    role="option"
                    data-index={index}
                    aria-selected={selected || index === active}
                    className={`desc-combo-option${selected || index === active ? ' on' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(index)}
                  >
                    {item}
                  </button>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
