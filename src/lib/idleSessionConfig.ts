/** Default inactivity sign-out duration for authenticated app users. */
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 15;

/**
 * Milliseconds before idle sign-out. Override with VITE_IDLE_TIMEOUT_MINUTES (integer minutes).
 */
export function idleSessionTimeoutMs(): number {
  const raw = import.meta.env.VITE_IDLE_TIMEOUT_MINUTES;
  if (raw === undefined || raw === "") {
    return DEFAULT_IDLE_TIMEOUT_MINUTES * 60 * 1000;
  }
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return DEFAULT_IDLE_TIMEOUT_MINUTES * 60 * 1000;
  }
  return minutes * 60 * 1000;
}