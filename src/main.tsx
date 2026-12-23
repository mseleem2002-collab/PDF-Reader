import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { UpdateBanner } from './components/UpdateBanner.tsx';
import { trackVisibleViewport } from './lib/device.ts';
import { ErrorBoundary, RuntimeErrorBanner } from './components/ErrorBoundary.tsx';

trackVisibleViewport();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <RuntimeErrorBanner />
      <UpdateBanner />
      <App />
    </ErrorBoundary>
  </StrictMode>
);
