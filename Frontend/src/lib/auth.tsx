import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, getSession, onSession, setOrg, setSession, type Me, type Membership } from "./api";

type AuthState = {
  me: Me | null;
  loading: boolean;
  org: Membership | null;
  can: (perm: string) => boolean;
  /** the organisation's plan includes this feature (unknown plan → assume yes and let the API decide) */
  has: (feature: string) => boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: { email: string; password: string; full_name: string; org_name: string }) => Promise<void>;
  logout: () => Promise<void>;
  switchOrg: (orgId: string) => void;
  reload: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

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
      login: async (email, password) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/login", { body: { email, password } });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token });
        await reload();
      },
      register: async (data) => {
        const t = await api<{ access_token: string; refresh_token: string }>("/auth/register", { body: data });
        setSession({ access_token: t.access_token, refresh_token: t.refresh_token });
        await reload();
      },
      logout: async () => {
        const s = getSession();
        if (s) await api("/auth/logout", { body: { refresh_token: s.refresh_token } }).catch(() => {});
        setSession(null);
        setMe(null);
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
