/**
 * Invitation links look like https://<app>/#invite=<token>. The token lives in the URL fragment, which the
 * browser never sends to any server or in Referer headers. On load we move it to sessionStorage (so it
 * survives the Google sign-in popup) and strip it from the address bar and history.
 */
const KEY = 'mymark.pendingInvite';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function captureInviteTokenFromUrl(): string | null {
  try {
    const match = window.location.hash.match(/^#invite=([A-Za-z0-9_-]+)$/);
    if (match) {
      if (TOKEN_RE.test(match[1])) sessionStorage.setItem(KEY, match[1]);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    const stored = sessionStorage.getItem(KEY);
    return stored && TOKEN_RE.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function clearPendingInviteToken() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: nothing to clear */
  }
}
