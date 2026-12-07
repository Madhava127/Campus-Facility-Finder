import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { requireSupabase, supabase } from "@/lib/supabase";
import type { InstitutionMember } from "@/types/database";

type AuthState = {
  session: Session | null;
  user: User | null;
  memberships: InstitutionMember[];
  loading: boolean;
  refreshMemberships: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<InstitutionMember[]>([]);
  const [loading, setLoading] = useState(Boolean(supabase));
  const requestVersionRef = useRef(0);
  const mountedRef = useRef(true);

  const loadMembershipsForUser = useCallback(async (explicitUserId?: string) => {
    const client = requireSupabase();
    const requestVersion = ++requestVersionRef.current;

    let userId = explicitUserId;
    if (!userId) {
      const { data: authData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      userId = authData.user?.id;
    }

    if (!userId) {
      if (mountedRef.current && requestVersion === requestVersionRef.current) {
        setMemberships([]);
      }
      return;
    }

    const { data, error } = await client
      .from("institution_members")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "active");
    if (error) throw error;

    if (mountedRef.current && requestVersion === requestVersionRef.current) {
      setMemberships(data);
    }
  }, []);

  const refreshMemberships = useCallback(async () => {
    await loadMembershipsForUser();
  }, [loadMembershipsForUser]);

  useEffect(() => {
    mountedRef.current = true;
    if (!supabase) {
      setLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }

    let active = true;
    void supabase.auth.getSession().then(async ({ data, error }) => {
      if (error) {
        console.error("Could not restore the authentication session.", error);
      }
      if (!active) return;
      setSession(data.session);
      try {
        if (data.session) {
          await loadMembershipsForUser(data.session.user.id);
        } else {
          requestVersionRef.current += 1;
          setMemberships([]);
        }
      } catch (membershipError) {
        console.error("Could not load institution memberships.", membershipError);
        if (active) setMemberships([]);
      } finally {
        if (active) setLoading(false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession) {
        requestVersionRef.current += 1;
        setMemberships([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      queueMicrotask(() => {
        void loadMembershipsForUser(nextSession.user.id)
          .catch((error: unknown) => {
            console.error("Could not refresh institution memberships.", error);
            if (active) setMemberships([]);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      });
    });

    return () => {
      active = false;
      mountedRef.current = false;
      listener.subscription.unsubscribe();
    };
  }, [loadMembershipsForUser]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const client = requireSupabase();
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;

      setSession(data.session);
      setLoading(true);
      try {
        await loadMembershipsForUser(data.user.id);
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [loadMembershipsForUser],
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      const { error } = await requireSupabase().auth.signUp({
        email,
        password,
        options: { data: { display_name: displayName } },
      });
      if (error) throw error;
    },
    [],
  );

  const signOut = useCallback(async () => {
    const { error } = await requireSupabase().auth.signOut();
    if (error) throw error;
    requestVersionRef.current += 1;
    setSession(null);
    setMemberships([]);
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await requireSupabase().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw error;
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      memberships,
      loading,
      refreshMemberships,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
    }),
    [
      session,
      memberships,
      loading,
      refreshMemberships,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider.");
  return context;
}
