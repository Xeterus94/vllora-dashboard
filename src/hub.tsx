import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import './waas/hub.css';
import HubApp from './HubApp';
import { createHubQueryClient } from './lib/hub-query';

// One cache for the whole hub: the sidebar, the KPIs and the tables all read the
// same four resources, so a write refreshes them together (see lib/hub-query).
const queryClient = createHubQueryClient(() => window.location.reload());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HubApp />
    </QueryClientProvider>
  </StrictMode>,
);
