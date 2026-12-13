import { apiFetch } from '@/integrations/supabase/client';

type AccountAction = 'first-run' | 'recover' | 'accept' | 'invite' | 'role' | 'users';

export async function accountRequest<T = { success: boolean }>(action: AccountAction, body: object): Promise<T> {
  const response = await apiFetch(`/auth/${action}`, {
    method: 'POST',
    authenticated: action === 'invite' || action === 'role' || action === 'users',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || response.statusText || 'Unable to complete the request.');
  return result;
}

export function consumePostLoginRedirect(from: unknown): string {
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem('post_login_redirect');
    sessionStorage.removeItem('post_login_redirect');
  } catch {
    // An unavailable session store should never prevent sign-in.
  }

  return [saved, from].find((path): path is string =>
    typeof path === 'string' && /^\/(?![/\\])/.test(path) && !/[\t\r\n]/.test(path),
  ) || '/';
}
