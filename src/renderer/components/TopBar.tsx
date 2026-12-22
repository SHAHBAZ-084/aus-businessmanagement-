import React, { useEffect, useState } from 'react';
import { NotificationItem } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { BusinessLogo, FieldRow, Modal, NavIcon, Pill } from './UI';

export function TopBar() {
  const businesses = useAppStore((s) => s.businesses);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const setBusiness = useAppStore((s) => s.setBusiness);
  const navigate = useAppStore((s) => s.navigate);
  const lockScreen = useAppStore((s) => s.lockScreen);

  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState('All');
  const [notes, setNotes] = useState<NotificationItem[]>([]);
  const [otherCount, setOtherCount] = useState(0);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNext, setPwdNext] = useState('');
  const [pwdRepeat, setPwdRepeat] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const showToast = useAppStore((s) => s.showToast);

  const biz = businesses.find((b) => b.id === activeBusinessId) || businesses[0];

  useEffect(() => {
    if (!activeBusinessId) return;
    void (async () => {
      const list = await window.api.notifications.list(activeBusinessId);
      const rows = Array.isArray(list)
        ? list
        : Array.isArray((list as { items?: NotificationItem[] })?.items)
          ? (list as { items: NotificationItem[] }).items
          : [];
      setNotes(rows);
      const bundledOther = (list as { otherBusinessesCount?: number })?.otherBusinessesCount;
      if (typeof bundledOther === 'number') {
        setOtherCount(bundledOther);
        return;
      }
      let extra = 0;
      for (const b of businesses) {
        if (b.id === activeBusinessId) continue;
        const other = await window.api.notifications.list(b.id);
        const otherRows = Array.isArray(other)
          ? other
          : Array.isArray((other as { items?: NotificationItem[] })?.items)
            ? (other as { items: NotificationItem[] }).items
            : [];
        extra += otherRows.filter((n) => n.group !== 'System').length;
      }
      setOtherCount(extra);
    })();
  }, [activeBusinessId, businesses, refreshTick, notifOpen]);

  useEffect(() => {
    const close = () => {
      setMenuOpen(false);
      setProfileOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const openTarget = (target: string) => {
    setNotifOpen(false);
    if (target.startsWith('acc:')) {
      const sub = target.slice(4) as 'tr' | 'inv' | 'bl' | 'pay';
      useAppStore.getState().setAccSub(sub);
      return;
    }
    if (target.startsWith('job:')) {
      useAppStore.getState().setTab('jb', target.slice(4));
      navigate('job');
      return;
    }
    if (target.startsWith('con:')) {
      const id = Number(target.slice(4));
      if (id) useAppStore.getState().setContactView({ kind: 'card', id });
      navigate('con');
      return;
    }
    if (target === 'tsk') {
      navigate('tsk');
      return;
    }
    if (target === 'adm:bu') {
      useAppStore.getState().setAdmSub('bu');
      navigate('adm');
      return;
    }
    if (target === 'job') navigate('job');
  };

  const filtered =
    notifFilter === 'All' ? notes : notes.filter((n) => n.group === notifFilter);
  const levelColour = (level: string) =>
    level === 'Urgent' ? 'r' : level === 'Soon' ? 'o' : 'b';

  return (
    <>
      <header className="top">
        <button
          type="button"
          className="lg"
          title="Logout"
          aria-label="Logout"
          onClick={lockScreen}
        >
          <BusinessLogo business={biz} height={36} />
        </button>
        <div className="dd">
          <button
            type="button"
            className="ddb"
            onClick={(e) => {
              e.stopPropagation();
              setProfileOpen(false);
              setMenuOpen((o) => !o);
            }}
          >
            {biz?.name || 'Business'} ▾
          </button>
          {menuOpen ? (
            <div className="menu" style={{ display: 'block' }} onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  navigate('port');
                }}
              >
                Portfolio Settings ⚙
              </button>
              <hr />
              {businesses.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void setBusiness(b.id);
                  }}
                >
                  {b.id === activeBusinessId ? '✓ ' : ''}
                  {b.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="bell"
          aria-label={`Notifications: ${notes.length}`}
          style={{ marginLeft: 'auto' }}
          onClick={() => setNotifOpen(true)}
        >
          <NavIcon name="bell" />
          {notes.length ? <span className="bdg">{notes.length}</span> : null}
        </button>
        <div className="dd">
          <button
            type="button"
            className="av"
            aria-label="Profile"
            style={{ border: 0, cursor: 'pointer', padding: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
              setProfileOpen((o) => !o);
            }}
          >
            <NavIcon name="person" />
          </button>
          {profileOpen ? (
            <div
              className="menu"
              style={{ display: 'block', left: 'auto', right: 0, minWidth: 140 }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setPwdCurrent('');
                  setPwdNext('');
                  setPwdRepeat('');
                  setPwdError('');
                  setPwdOpen(true);
                }}
              >
                Change password
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  lockScreen();
                }}
              >
                Logout
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {pwdOpen ? (
        <Modal
          title="Change password"
          onClose={() => setPwdOpen(false)}
          width={420}
          footer={
            <>
              <button type="button" className="b ol" onClick={() => setPwdOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="b bl"
                disabled={pwdBusy}
                onClick={async () => {
                  setPwdBusy(true);
                  setPwdError('');
                  try {
                    const res = await window.api.auth.changeUserPassword(
                      pwdCurrent,
                      pwdNext,
                      pwdRepeat
                    );
                    if (!res.ok) {
                      setPwdError(res.error || 'Could not change password');
                      return;
                    }
                    setPwdOpen(false);
                    showToast('Password changed');
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    setPwdError(msg || 'Could not change password');
                  } finally {
                    setPwdBusy(false);
                  }
                }}
              >
                Save
              </button>
            </>
          }
        >
          <p className="mu">This changes the password used to sign in and unlock the app.</p>
          <FieldRow label="Current password">
            <input
              className="in"
              type="password"
              aria-label="Current password"
              value={pwdCurrent}
              onChange={(e) => setPwdCurrent(e.target.value)}
            />
          </FieldRow>
          <FieldRow label="New password">
            <input
              className="in"
              type="password"
              aria-label="New password"
              value={pwdNext}
              onChange={(e) => setPwdNext(e.target.value)}
            />
          </FieldRow>
          <FieldRow label="Repeat new password">
            <input
              className="in"
              type="password"
              aria-label="Repeat new password"
              value={pwdRepeat}
              onChange={(e) => setPwdRepeat(e.target.value)}
            />
          </FieldRow>
          {pwdError ? <p className="rt">{pwdError}</p> : null}
        </Modal>
      ) : null}

      {notifOpen ? (
        <Modal
          title={`Notifications (${notes.length})`}
          onClose={() => setNotifOpen(false)}
          width={640}
          footer={
            <>
              <button
                type="button"
                className="b ol"
                onClick={async () => {
                  await window.api.notifications.dismissAll(activeBusinessId);
                  setNotifOpen(false);
                  useAppStore.getState().bumpRefresh();
                }}
              >
                Dismiss all
              </button>
              <button type="button" className="b ol" onClick={() => setNotifOpen(false)}>
                Close
              </button>
            </>
          }
        >
          <div className="row">
            {['All', 'Money', 'Jobs', 'People', 'System'].map((f) => (
              <button
                key={f}
                type="button"
                className={`b ${notifFilter === f ? 'bl' : 'ol'}`}
                onClick={() => setNotifFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          {filtered.length === 0 ? (
            <div className="em">No notifications. You are all caught up.</div>
          ) : (
            filtered.map((n) => (
              <div className="nt" key={n.key}>
                <Pill label={n.level} colour={levelColour(n.level)} />
                <span>{n.text}</span>
                <button type="button" className="b ol" onClick={() => openTarget(n.target)}>
                  Open
                </button>
                <button
                  type="button"
                  className="b ol"
                  aria-label="Dismiss"
                  onClick={async () => {
                    await window.api.notifications.dismiss(n.key, activeBusinessId);
                    useAppStore.getState().bumpRefresh();
                  }}
                >
                  ✕
                </button>
              </div>
            ))
          )}
          {otherCount > 0 ? (
            <p className="mu">
              The other business(es) have {otherCount} more alert(s). Switch business in the top bar
              to see them.
            </p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
