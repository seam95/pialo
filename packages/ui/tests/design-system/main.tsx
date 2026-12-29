import React from 'react';
import { createRoot } from 'react-dom/client';

import { applyPreviewSelection, DEFAULT_PREVIEW_SELECTION } from './preview-environment';
import { Preview } from './Preview';
import './preview.css';

applyPreviewSelection(DEFAULT_PREVIEW_SELECTION);

const container = document.getElementById('root');
if (!container) throw new Error('Missing preview root');

createRoot(container).render(
  <React.StrictMode>
    <Preview />
  </React.StrictMode>,
);
