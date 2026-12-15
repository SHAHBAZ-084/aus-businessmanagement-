import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { BusinessLogo } from './UI';

export function BusinessPicker() {
  const businesses = useAppStore((s) => s.businesses);
  const pickBusinessAfterLogin = useAppStore((s) => s.pickBusinessAfterLogin);

  return (
    <div className="lk-overlay">
      <div style={{ width: 'min(720px, 92vw)' }}>
        <h1 className="ti" style={{ textAlign: 'center', marginBottom: 8 }}>
          Choose a business
        </h1>
        <p className="mu" style={{ textAlign: 'center', marginBottom: 22 }}>
          Pick which business to open
        </p>
        <div className="g4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {businesses.map((b) => (
            <button
              key={b.id}
              type="button"
              className="cd ck"
              style={{ minHeight: 140, display: 'grid', placeItems: 'center', gap: 12 }}
              onClick={() => void pickBusinessAfterLogin(b.id)}
            >
              <BusinessLogo business={b} height={48} />
              <b style={{ fontSize: 18 }}>{b.name}</b>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
