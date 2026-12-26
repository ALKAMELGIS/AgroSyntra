import { useEffect, useState } from "react";
import { api, API_BASE } from "@/lib/api";
import { getLang } from "@/lib/i18n";
import { GoogleButton } from "./GoogleButton";

type Providers = { google_client_id: string; signup_enabled: boolean; oauth?: { google?: boolean; github?: boolean } };
let providers: Promise<Providers | null> | null = null;
const loadProviders = () => (providers ??= api<Providers>("/auth/providers").catch(() => null));

/** Why a Google / GitHub sign-in came back without a session (?oauth_error=…), in words. */
export const OAUTH_ERRORS: Record<string, string> = {
  google_not_set_up: "Sign-in with Google is not set up on this server yet",
  github_not_set_up: "Sign-in with GitHub is not set up on this server yet",
  cancelled: "The sign-in was cancelled",
  expired: "This sign-in has expired, start again",
  sign_in_refused: "The provider did not accept this sign-in, try again",
  email_not_verified: "Your account there has no verified e-mail address",
  signup_disabled: "Sign-up is currently disabled",
  disabled: "Account disabled",
  two_factor: "This account uses two-step sign-in: sign in with your password and code",
  unreachable: "The provider could not be reached, try again",
};

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.3-.4-3.5z" />
  </svg>
);
const GitHubMark = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

/** "Continue with Google / GitHub", above the e-mail form with an "or" line under it. Google and GitHub sign in by
 *  redirect (the server's OAuth clients); a Google client ID alone (Admin → Settings) keeps Google's own button.
 *  A provider the server has not set up says so when pressed, instead of disappearing. */
export function SocialSignIn({ onGoogleCredential, onError }: { onGoogleCredential: (credential: string) => void; onError: (message: string) => void }) {
  const [p, setP] = useState<Providers | null | undefined>(undefined);
  useEffect(() => { void loadProviders().then(setP); }, []);
  const ar = getLang() === "ar";
  const go = (provider: "google" | "github") => {
    if (!p?.oauth?.[provider]) { onError(OAUTH_ERRORS[`${provider}_not_set_up`]); return; }
    const back = `${location.origin}${location.pathname}`;
    location.assign(`${API_BASE}/api/v1/auth/oauth/${provider}/start?return=${encodeURIComponent(back)}`);
  };
  const googleByButton = !!p && !p.oauth?.google && !!p.google_client_id; // Google's own button (ID token), no redirect client
  return (
    <>
      {googleByButton && <GoogleButton label="continue_with" onCredential={onGoogleCredential} divider={false} />}
      <div className="auth-social">
        {!googleByButton && (
          <button type="button" className="auth-social-btn" onClick={() => go("google")} data-no-i18n>
            <GoogleMark /><span>Google</span>
          </button>
        )}
        <button type="button" className="auth-social-btn" onClick={() => go("github")} data-no-i18n>
          <GitHubMark /><span>GitHub</span>
        </button>
      </div>
      <div className="auth-or"><span>{ar ? "أو بالبريد الإلكتروني" : "or with e-mail"}</span></div>
    </>
  );
}
