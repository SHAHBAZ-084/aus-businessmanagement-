import React, { useEffect } from 'react';
import { BusinessPicker } from './components/BusinessPicker';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LockScreen } from './components/LockScreen';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { useAutoLock } from './hooks/useAutoLock';
import { AccountsPage } from './pages/AccountsPage';
import { AdminPage } from './pages/AdminPage';
import { ContactsPage } from './pages/ContactsPage';
import { DashboardPage } from './pages/DashboardPage';
import { JobsPage } from './pages/JobsPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { ReportsPage } from './pages/ReportsPage';
import { TasksPage } from './pages/TasksPage';
import { useAppStore } from './store/useAppStore';

function ModuleView() {
  const module = useAppStore((s) => s.module);
  switch (module) {
    case 'dash':
      return <DashboardPage />;
    case 'con':
      return <ContactsPage />;
    case 'acc':
      return <AccountsPage />;
    case 'tsk':
      return <TasksPage />;
    case 'job':
      return <JobsPage />;
    case 'rep':
      return <ReportsPage />;
    case 'adm':
      return <AdminPage />;
    case 'port':
      return <PortfolioPage />;
    default:
      return <DashboardPage />;
  }
}

export default function App() {
  const locked = useAppStore((s) => s.locked);
  const showBusinessPicker = useAppStore((s) => s.showBusinessPicker);
  const toastText = useAppStore((s) => s.toastText);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const module = useAppStore((s) => s.module);
  const pageReset = useAppStore((s) => s.pageReset);
  const navigate = useAppStore((s) => s.navigate);

  useAutoLock();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const showLocked = () => useAppStore.getState().showSessionLocked();
    window.addEventListener('pbm-session-locked', showLocked);
    const off = window.api?.auth?.onLocked?.(showLocked);
    return () => {
      window.removeEventListener('pbm-session-locked', showLocked);
      off?.();
    };
  }, []);

  if (locked) {
    return (
      <>
        <LockScreen />
        {toastText ? <div className="toast">{toastText}</div> : null}
      </>
    );
  }

  if (showBusinessPicker) {
    return (
      <>
        <BusinessPicker />
        {toastText ? <div className="toast">{toastText}</div> : null}
      </>
    );
  }

  return (
    <>
      <TopBar />
      <div className="wrap">
        <Sidebar />
        <main className="mn">
          <ErrorBoundary resetKey={`${module}:${pageReset}`} onBack={() => navigate('dash')}>
            <ModuleView />
          </ErrorBoundary>
        </main>
      </div>
      {toastText ? <div className="toast">{toastText}</div> : null}
    </>
  );
}
