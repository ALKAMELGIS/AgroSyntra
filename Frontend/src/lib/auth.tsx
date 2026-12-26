import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { clearApiCache } from "./hooks";
import { api, ApiError, getSession, onSession, setOrg, setSession, type Me, type Membership } from "./api";

type AuthState = {
  me: Me | null;
  loading: boolean;
  org: Membership | null;
  can: (perm: string) => boolean;
  /** the organisation's plan includes this feature (unknown plan → assume yes and let the API decide) */
  has: (feature: string) => boolean;
  /** otp: the 6-digit code when the account has two-step sign-in (the first try answers "two_factor_required") */
  login: (email: string, password: string, remember?: boolean, otp?: string) => Promise<void>;
  /** "Continue with Google": the ID token Google's button returns */
  loginWithGoogle: (credential: string) => Promise<void>;
  /** the one-time code Google / GitHub sign-in (by redirect) brings back to the sign-in page */
  loginWithOAuthCode: (code: string) => Promise<void>;
  register: (data: { email: string; password: string; full_name: string; org_name?: string }) => Promise<void>;
  /** support: open a customer's account (tokens from the owner console); the staff session is kept to come back to */
  signInAs: (tokens: { access_token: string; refresh_token: string }, label: string) => Promise<void>;
  /** back to the staff session after signInAs */
  endSignInAs: () => Promise<void>;
  logout: () => Promise<void>;
  switchOrg: (orgId: string) => void;
  reload: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

const STAFF = "ags.staff-session";
/** The customer a support person is signed in as (shown in a banner), or null. */
export function signedInAs(): string | null {
  try { return (JSON.parse(sessionStorage.getItem(STAFF) ?? "null") as { label?: string } | null)?.label ?? null; } catch { return null; }
}

let signedOut = false;
/** True just after the person signed out on purpose: the next page is the landing page, not "please sign in".
 *  Read-only during render (safe under StrictMode); it lapses on its own a moment later. */
export function justSignedOut(): boolean { return signedOut; }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [orgId, setOrgId] = useState<string | undefined>(getSession()?.org_id);

  const reload = useCallback(async () => {
    if (!getSession()) { setMe(null); setLoading(false); return; }
    try {
      const m = await api<Me>("/auth/me");
      setMe(m);
      const cur = getSession()?.org_id;
      if (!cur || !m.memberships.some((x) => x.org_id === cur)) {
        if (m.memberships[0]) { setOrg(m.memberships[0].org_id); setOrgId(m.memberships[0].org_id); }
      }
    } catch (e) {
      // only a rejected session signs the person out; a network blip while refreshing keeps them where they are
      if (e instanceof ApiError && e.status === 401) setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => onSession(() => { setOrgId(getSession()?.org_id); if (!getSession()) setMe(null); }), []);

  const value = useMemo<AuthState>(() => {
    const org = me?.memberships.find((m) => m.org_id === orgId) ?? me?.memberships[0] ?? null;
    return {
      me, loading, org,
      can: (p) => !!org?.permissions.includes(p),
      has: (f) => !org?.features || org.features.includes("*") || org.features.includes(f),
      login: async (email, password, remember = true, otp) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/login", { body: otp ? { email, password, otp } : { email, password } });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token }, remember);
        await reload();
      },
      loginWithGoogle: async (credential) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/google", { body: { credential } });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token }, true);
        await reload();
      },
      loginWithOAuthCode: async (code) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/oauth/exchange", { body: { code } });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token }, true);
        await reload();
      },
      signInAs: async (tokens, label) => {
        const s = getSession();
        try { if (s) sessionStorage.setItem(STAFF, JSON.stringify({ session: s, label })); } catch { /* private mode */ }
        setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token }, false);
        clearApiCache();
        await reload();
      },
      endSignInAs: async () => {
        let back: { session: { access_token: string; refresh_token: string; org_id?: string } } | null = null;
        try { back = JSON.parse(sessionStorage.getItem(STAFF) ?? "null"); sessionStorage.removeItem(STAFF); } catch { /* none */ }
        const s = getSession();
        if (s) await api("/auth/logout", { body: { refresh_token: s.refresh_token } }).catch(() => {});
        setSession(back?.session ?? null, true);
        clearApiCache();
        await reload();
      },
      register: async (data) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/register", { body: data });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token }, true);
        await reload();
      },
      logout: async () => {
        signedOut = true; // a chosen sign-out goes back to the landing page, not to the login form
        window.setTimeout(() => { signedOut = false; }, 3000);
        const s = getSession();
        if (s) await api("/auth/logout", { body: { refresh_token: s.refresh_token } }).catch(() => {});
        setSession(null);
        setMe(null);
        clearApiCache(); // answers kept in memory leave with the account too
        try { indexedDB.deleteDatabase("ags-obs"); } catch { /* no IndexedDB */ } // the browser's copy of field charts leaves with the account
      },
      switchOrg: (id) => { setOrg(id); setOrgId(id); },
      reload,
    };
  }, [me, loading, orgId, reload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
