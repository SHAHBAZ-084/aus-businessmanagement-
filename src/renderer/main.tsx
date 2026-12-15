import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { bridgeAvailable, installBrowserApi } from './browserApi';
import './styles/app.css';

async function boot() {
  if (!(window as unknown as { api?: unknown }).api) {
    const up = await bridgeAvailable();
    if (up) {
      installBrowserApi();
    }
  }

  const root = document.getElementById('root');
  if (root) {
    createRoot(root).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  }
}

void boot();
