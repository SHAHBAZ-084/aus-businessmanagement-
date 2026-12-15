import React, { useEffect, useState } from 'react';
import { NotificationItem } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { BusinessLogo, Modal, NavIcon, Pill } from './UI';

export function TopBar() {
  const businesses = useAppStore((s) => s.businesses);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const refreshTick = useAppStore((s) => s.refreshTick);
  const setBusiness = useAppStore((s) => s.setBusiness);
  const navigate = useAppStore((s) => s.navigate);
  const lockScreen = useAppStore((s) => s.lockScreen);
  const showToast = useAppStore((s) => s.showToast);

  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState('All');
  const [notes, setNotes] = useState<NotificationItem[]>([]);
  const [otherCount, setOtherCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState<Array<{ label: string; go: () => void }>>([]);
  const [username, setUsername] = useState('AD');

  const biz = businesses.find((b) => b.id === activeBusinessId) || businesses[0];

  useEffect(() => {
    void window.api.auth.getUsername().then((u) => {
      const name = String(u || 'admin');
      setUsername(name.slice(0, 2).toUpperCase());
    });
  }, []);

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
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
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

  const runSearch = async (q: string) => {
    const query = q.trim();
    if (!query || !activeBusinessId) return;
    const result = await window.api.search.query(activeBusinessId, query, 40);
    const hits: Array<{ label: string; go: () => void }> = result.rows.map((r) => {
      if (r.entity_type === 'contact') {
        return {
          label: `Contact: ${r.label}`,
          go: () => {
            setSearchOpen(false);
            useAppStore.getState().setContactView({ kind: 'card', id: r.entity_id });
            navigate('con');
          },
        };
      }
      if (r.entity_type === 'job') {
        return {
          label: `Job: ${r.label}`,
          go: () => {
            setSearchOpen(false);
            navigate('job');
            showToast(`Open job #${r.entity_id} from the Jobs list`);
          },
        };
      }
      if (r.entity_type === 'invoice') {
        return {
          label: `Invoice: ${r.label}`,
          go: () => {
            setSearchOpen(false);
            useAppStore.getState().setAccSub('inv');
          },
        };
      }
      return {
        label: `Bill: ${r.label}`,
        go: () => {
          setSearchOpen(false);
          useAppStore.getState().setAccSub('bl');
        },
      };
    });
    setSearchHits(hits);
    setSearchOpen(true);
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
          title="Click to lock the screen"
          aria-label="Lock screen"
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
        <div className="srch">
          <input
            placeholder={`Search ${biz?.name || ''}`}
            aria-label="Search"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runSearch(searchQ);
            }}
          />
        </div>
        <button
          type="button"
          className="bell"
          aria-label={`Notifications: ${notes.length}`}
          onClick={() => setNotifOpen(true)}
        >
          <NavIcon name="bell" />
          {notes.length ? <span className="bdg">{notes.length}</span> : null}
        </button>
        <span className="av">{username}</span>
      </header>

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

      {searchOpen ? (
        <Modal title="Search results" onClose={() => setSearchOpen(false)} width={520}>
          {searchHits.length === 0 ? (
            <p className="mu">No matches.</p>
          ) : (
            searchHits.map((h, i) => (
              <p key={i}>
                <a className="lk" onClick={h.go}>
                  {h.label}
                </a>
              </p>
            ))
          )}
        </Modal>
      ) : null}
    </>
  );
}
