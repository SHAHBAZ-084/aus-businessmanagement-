import { useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';

export function useAutoLock() {
  const locked = useAppStore((s) => s.locked);
  const settings = useAppStore((s) => s.settings);
  const lockScreen = useAppStore((s) => s.lockScreen);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const minutes = Number(settings?.auto_lock_minutes ?? 10);
    const clear = () => {
      if (timer.current) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };

    const arm = () => {
      clear();
      if (locked || minutes <= 0) return;
      timer.current = window.setTimeout(() => {
        lockScreen();
      }, minutes * 60_000);
    };

    arm();
    const events = ['mousemove', 'keydown', 'click', 'touchstart'] as const;
    events.forEach((e) => document.addEventListener(e, arm));
    return () => {
      clear();
      events.forEach((e) => document.removeEventListener(e, arm));
    };
  }, [locked, settings?.auto_lock_minutes, lockScreen]);
}
