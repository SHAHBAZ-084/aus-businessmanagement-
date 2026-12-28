import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { bridgeAvailable, installBrowserApi } from './browserApi';
import './styles/app.css';

function registerRendererErrorLogging() {
  window.addEventListener('error', (event) => {
    void window.api?.auth?.logClientError?.({
      source: 'window.error',
      message: event.message,
      detail: event.error?.stack,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    void window.api?.auth?.logClientError?.({
      source: 'unhandledrejection',
      message: reason instanceof Error ? reason.message : String(reason),
      detail: reason instanceof Error ? reason.stack : undefined,
    });
  });
}

async function boot() {
  if (!(window as unknown as { api?: unknown }).api) {
    const up = await bridgeAvailable();
    if (up) {
      installBrowserApi();
    }
  }

  registerRendererErrorLogging();

  const root = document.getElementById('root');
  if (root) {
    createRoot(root).render(
      <React.StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </React.StrictMode>
    );
  }
}

void boot();
