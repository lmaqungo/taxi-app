import { useQuery } from '@tanstack/react-query';
import type { RouteDetail, SubmissionDetail, SubmissionResponse } from '@taxi/shared';
import { fetchSubmission } from '../api.ts';

/** The version of a route the drawer shows (§6): one that can be voted on, or a former one. */
export type ViewedVersion =
  | { kind: 'live'; submission: SubmissionDetail }
  /** A version-history entry: read-only (rule 8). Undefined while it loads. */
  | { kind: 'history'; submission: SubmissionResponse | null | undefined };

/**
 * Which version of the route is being looked at: the current one by default, a pending
 * update or a former version when one is chosen in the drawer. Former versions are fetched
 * on demand; they never change, so they stay cached.
 */
export function useViewedVersion(route: RouteDetail | null | undefined, viewingId: string | null): ViewedVersion | null {
  const live = route ? [route.current, ...route.pending].find((s) => s.submissionId === (viewingId ?? route.current.submissionId)) : undefined;
  const historyId = route && viewingId && !live && route.history.some((h) => h.submissionId === viewingId) ? viewingId : null;
  const history = useQuery({
    queryKey: ['submissions', historyId],
    queryFn: ({ signal }) => fetchSubmission(historyId!, fetch, signal),
    enabled: historyId !== null,
    staleTime: Infinity,
  });
  if (!route) return null;
  if (historyId) return { kind: 'history', submission: history.data };
  // A pending update that has gone (its round closed) falls back to the current version.
  return { kind: 'live', submission: live ?? route.current };
}
