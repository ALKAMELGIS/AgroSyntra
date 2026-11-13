/** The public site (the one landing page of AgroSyntra). The app's own "/" and every "home" link lead there.
 * VITE_SITE_URL in production; locally the site runs beside the app on port 5174 of the same host. The phone app
 * reaches the app alone (over the internet, no site beside it), so there the front door is the sign-in page. */
const local = location.port === "5173" || location.port === "5174";
const configured = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, "");
export const SITE_URL: string = configured ? `${configured}/`
  : local ? `${location.protocol}//${location.hostname}:5174/` : `${location.origin}${import.meta.env.BASE_URL}login`;

/** Go to the public site (replacing the current entry, so Back does not bounce through the app's "/"). */
export function toSite(): void { window.location.replace(SITE_URL); }
export const HAS_SITE: boolean = Boolean(configured) || local;
