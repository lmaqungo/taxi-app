import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MapView } from './map/MapView.tsx';

const queryClient = new QueryClient();
const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY;

export default function App() {
  if (!MAPTILER_KEY) {
    return (
      <main className="mx-auto max-w-xl p-6 text-flag-black">
        <h1 className="text-xl font-bold">Map key missing</h1>
        <p className="mt-2">
          Copy <code>apps/web/.env.example</code> to <code>apps/web/.env.local</code>, set{' '}
          <code>VITE_MAPTILER_KEY</code>, and restart <code>pnpm dev</code>.
        </p>
      </main>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <MapView apiKey={MAPTILER_KEY} />
    </QueryClientProvider>
  );
}
