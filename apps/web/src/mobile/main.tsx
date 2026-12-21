import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './mobile.css';
import { MobileApp } from './MobileApp';
import { refreshLiveExamples } from '../app/io';

// the A40 example opens as the garage currently has it (bundled copy if that can't be fetched)
void refreshLiveExamples().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MobileApp />
    </StrictMode>,
  ),
);
