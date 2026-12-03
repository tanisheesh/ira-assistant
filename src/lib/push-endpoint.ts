/**
 * Web Push subscription endpoints are URLs the browser hands us; the server later POSTs to them.
 * Only accept HTTPS endpoints on the real browser push services so a forged subscription can't
 * turn the server into an SSRF proxy (internal IPs, metadata endpoints, arbitrary hosts).
 */
const PUSH_SERVICE_HOST_SUFFIXES = [
  "fcm.googleapis.com", // Chrome, Edge (Chromium), Android
  "push.services.mozilla.com", // Firefox
  "web.push.apple.com", // Safari / iOS
  "notify.windows.com", // legacy Edge (WNS)
] as const;

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false; // not a URL at all
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}
