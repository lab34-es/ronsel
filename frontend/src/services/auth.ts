const TOKEN_PARAMETER = 'ronsel-token';
const TOKEN_STORAGE = 'ronsel.access-token';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const storedToken = (): string | null => {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE);
  }
  catch {
    return null;
  }
};

/**
 * Keep a network listener's capability in this origin and this browser tab.
 *
 * The server puts it in the fragment, which is not sent in the HTTP request.
 * Capture it before API or socket clients are created, then remove it from the
 * visible URL. Session storage is origin-scoped, including the port, so the
 * token is not sent as a cookie to unrelated services on the same host.
 */
const captureToken = (): string | null => {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const candidate = fragment.get(TOKEN_PARAMETER);

  if (!candidate || !TOKEN_PATTERN.test(candidate)) { return storedToken(); }

  try {
    window.sessionStorage.setItem(TOKEN_STORAGE, candidate);
  }
  catch {
    // The in-memory value still authenticates this page when storage is off.
  }

  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${window.location.search}`
  );

  return candidate;
};

export const accessToken = captureToken();

export const authorizationHeaders: Record<string, string> = accessToken
  ? { Authorization: `Bearer ${accessToken}` }
  : {};

export const socketOptions = accessToken
  ? { query: { [TOKEN_PARAMETER]: accessToken } }
  : {};
