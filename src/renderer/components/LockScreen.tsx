import React, { useState } from 'react';
import { APP_SUBTITLE, APP_TITLE } from '../../shared/constants';
import { useAppStore } from '../store/useAppStore';
import { BuildingOutlineIcon } from './UI';
import loginBackground from '../assets/login-background.jpg';

export function LockScreen() {
  const lockTitle = useAppStore((s) => s.lockTitle);
  const lockCancelable = useAppStore((s) => s.lockCancelable);
  const pendingGate = useAppStore((s) => s.pendingGate);
  const cancelGate = useAppStore((s) => s.cancelGate);
  const unlockSuccess = useAppStore((s) => s.unlockSuccess);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isInitial = lockTitle === 'Sign in';
  const adminGate = pendingGate === 'adm' || pendingGate === 'port';

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (adminGate) {
        if (!window.api?.auth?.adminLogin) {
          setError(
            'Desktop bridge offline. Keep the Electron app window open (npm run dev), then refresh this page.'
          );
          return;
        }
        if (!password) {
          setError('Enter the admin password.');
          return;
        }
        const res = await window.api.auth.adminLogin(password);
        if (!res?.ok) {
          setError('Wrong admin password.');
          setPassword('');
          return;
        }
        setUsername('');
        setPassword('');
        await unlockSuccess();
        return;
      }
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
    <div
      className="lk-overlay"
      style={{
        backgroundImage: `url(${loginBackground})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    >
      <div className="lb">
        <BuildingOutlineIcon size={48} />
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 14 }}>{APP_TITLE}</div>
        <p className="mu" style={{ margin: '4px 0 16px' }}>
          {APP_SUBTITLE}
        </p>
        <h2 className="sc" style={{ color: '#3a3f47', margin: isInitial ? '0 0 12px' : '0 0 4px' }}>
          {lockTitle}
        </h2>
        {!isInitial ? (
          <p className="mu" style={{ margin: '0 0 12px' }}>
            {adminGate ? 'Enter the admin password' : 'Enter your username and password'}
          </p>
        ) : null}
        {adminGate ? null : (
          <>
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
          </>
        )}
        <input
          className="in"
          type="password"
          placeholder={adminGate ? 'Admin password' : 'Password'}
          aria-label={adminGate ? 'Admin password' : 'Password'}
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
