import React, { useState } from 'react';
import { APP_SUBTITLE, APP_TITLE } from '../../shared/constants';
import { useAppStore } from '../store/useAppStore';
import { BuildingOutlineIcon } from './UI';

export function LockScreen() {
  const lockTitle = useAppStore((s) => s.lockTitle);
  const lockCancelable = useAppStore((s) => s.lockCancelable);
  const cancelGate = useAppStore((s) => s.cancelGate);
  const unlockSuccess = useAppStore((s) => s.unlockSuccess);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isInitial = lockTitle === 'Sign in';

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (!window.api?.auth?.login) {
        setError(
          'Desktop bridge offline. Keep the Electron app window open (npm run dev), then refresh this page.'
        );
        return;
      }
      if (!username.trim() || !password) {
        setError('Enter username and password.');
        return;
      }
      const res = await window.api.auth.login(username.trim(), password);
      if (!res?.ok) {
        setError('Wrong username or password.');
        setPassword('');
        return;
      }
      setUsername('');
      setPassword('');
      await unlockSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || 'Sign in failed.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lk-overlay">
      <div className="lb">
        {isInitial ? (
          <>
            <BuildingOutlineIcon size={48} />
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 14 }}>{APP_TITLE}</div>
            <p className="mu" style={{ margin: '4px 0 16px' }}>
              {APP_SUBTITLE}
            </p>
          </>
        ) : null}
        <h2 className="sc" style={{ color: 'var(--tx)', margin: isInitial ? '0 0 12px' : '0 0 4px' }}>
          {lockTitle}
        </h2>
        {!isInitial ? (
          <p className="mu" style={{ margin: '0 0 12px' }}>
            Enter your username and password
          </p>
        ) : null}
        <input
          className="in"
          placeholder="Username"
          aria-label="Username"
          autoComplete="off"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
        />
        <br />
        <br />
        <input
          className="in"
          type="password"
          placeholder="Password"
          aria-label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
        />
        <p className="rt" style={{ minHeight: 22 }}>
          {error}
        </p>
        <button type="button" className="b bl" disabled={busy} onClick={() => void submit()}>
          Sign in
        </button>
        {lockCancelable ? (
          <>
            {' '}
            <button type="button" className="b ol" onClick={cancelGate}>
              Cancel
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
