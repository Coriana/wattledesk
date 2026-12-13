import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: true },
  },
});

// A single write can change multiple lists, saved searches and report totals.
// Mark cached views stale without issuing requests for pages the user has left.
export function invalidateCachedViews() {
  void queryClient.invalidateQueries({ type: 'inactive', refetchType: 'none' });
}
