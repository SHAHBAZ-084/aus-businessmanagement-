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
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordRepeat, setNewPasswordRepeat] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isInitial = lockTitle === 'Sign in' && !mustChangePassword;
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
      const name = username.trim();
      const res = await window.api.auth.login(name, password);
      if (!res?.ok) {
        setError('Wrong username or password.');
        setPassword('');
        return;
      }
      if (res.must_change_password) {
        setMustChangePassword(true);
        setNewPassword('');
        setNewPasswordRepeat('');
        setPassword('');
        return;
      }
      setUsername('');
      setPassword('');
      setMustChangePassword(false);
      await unlockSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || 'Sign in failed.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const submitPasswordChange = async () => {
    setBusy(true);
    setError('');
    try {
      if (!window.api?.auth?.changeDefaultPassword) {
        setError('Desktop bridge offline. Refresh and try again.');
        return;
      }
      const name = username.trim();
      if (!name || !password) {
        setError('Enter your current default password again.');
        return;
      }
      if (!newPassword || !newPasswordRepeat) {
        setError('Enter and confirm your new password.');
        return;
      }
      const res = await window.api.auth.changeDefaultPassword(
        name,
        password,
        newPassword,
        newPasswordRepeat
      );
      if (!res?.ok) {
        setError(res?.error || 'Could not change password.');
        return;
      }
      setPassword('');
      setNewPassword('');
      setNewPasswordRepeat('');
      setMustChangePassword(false);
      await unlockSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || 'Password change failed.');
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
          {mustChangePassword ? 'Choose a new password' : lockTitle}
        </h2>
        {!isInitial && !mustChangePassword ? (
          <p className="mu" style={{ margin: '0 0 12px' }}>
            {adminGate ? 'Enter the admin password' : 'Enter your username and password'}
          </p>
        ) : null}
        {mustChangePassword ? (
          <p className="mu" style={{ margin: '0 0 12px' }}>
            The default password must be changed before you can use the app.
          </p>
        ) : null}
        {adminGate || mustChangePassword ? null : (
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
        {mustChangePassword ? (
          <>
            <input
              className="in"
              type="password"
              placeholder="Current password (1234)"
              aria-label="Current password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitPasswordChange();
              }}
            />
            <br />
            <br />
            <input
              className="in"
              type="password"
              placeholder="New password"
              aria-label="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitPasswordChange();
              }}
            />
            <br />
            <br />
            <input
              className="in"
              type="password"
              placeholder="Confirm new password"
              aria-label="Confirm new password"
              value={newPasswordRepeat}
              onChange={(e) => setNewPasswordRepeat(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitPasswordChange();
              }}
            />
          </>
        ) : (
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
        )}
        <p className="rt" style={{ minHeight: 22 }}>
          {error}
        </p>
        <button
          type="button"
          className="b bl"
          disabled={busy}
          onClick={() => void (mustChangePassword ? submitPasswordChange() : submit())}
        >
          {mustChangePassword ? 'Save password' : 'Sign in'}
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
