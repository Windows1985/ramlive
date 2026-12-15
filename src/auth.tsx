import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

interface Profile {
  id: string;
  username: string;
  balance: number;
}

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  isAdmin: boolean;
  loading: boolean;
  /** Set when the email link was opened but could not sign the user in (e.g. a different browser). */
  linkNotice: string | null;
  refreshProfile: () => Promise<void>;
  setBalance: (balance: number) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setIsAdmin(false);
      return;
    }
    const [{ data: p }, { data: admin }] = await Promise.all([
      supabase.from('profiles').select('id, username, balance').eq('id', s.user.id).maybeSingle(),
      supabase.rpc('is_admin'),
    ]);
    setProfile(p ?? null);
    setIsAdmin(admin === true);
  }, []);

  useEffect(() => {
    // An email confirmation link lands on ?code=… (PKCE). supabase-js exchanges it on init.
    const params = new URLSearchParams(window.location.search);
    const hadCode = params.has('code') || params.has('error_description');

    supabase.auth.getSession().then(async ({ data }) => {
      if (hadCode) {
        if (!data.session) {
          setLinkNotice(params.get('error_description') || 'Your email is confirmed. Please log in.');
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      }
      setSession(data.session);
      await loadProfile(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      // Defer Supabase calls out of the auth callback to avoid a client deadlock.
      setTimeout(() => void loadProfile(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  const refreshProfile = useCallback(() => loadProfile(session), [loadProfile, session]);
  const setBalance = useCallback((balance: number) => {
    setProfile((p) => (p ? { ...p, balance } : p));
  }, []);

  return (
    <AuthContext.Provider value={{ session, profile, isAdmin, loading, linkNotice, refreshProfile, setBalance }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
