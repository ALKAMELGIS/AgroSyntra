/** The public site (the one landing page of AgroSyntra). The app's own "/" and every "home" link lead there.
 * VITE_SITE_URL in production; locally the site runs beside the app on port 5174 of the same host. */
export const SITE_URL: string = ((import.meta.env.VITE_SITE_URL as string | undefined) || `${location.protocol}//${location.hostname}:5174`).replace(/\/$/, "") + "/";

/** Go to the public site (replacing the current entry, so Back does not bounce through the app's "/"). */
export function toSite(): void { window.location.replace(SITE_URL); }
