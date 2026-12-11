"use client";

import { useCallback, useEffect, useState } from "react";
import {
  createClient,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";

import {
  clearControlStateOnAuthChange,
  hydrateControlStateFromApi,
} from "@/lib/admin/controlStore";

const PLACEHOLDER_URL = "https://YOUR_PROJECT_REF.supabase.co";
const PLACEHOLDER_KEY = "YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY";

let cachedClient: SupabaseClient | null = null;
let cachedEnvSignature: string | null = null;
let trackedAuthUserId: string | null | undefined = undefined;

function readSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";

  if (
    !url ||
    !anonKey ||
    url === PLACEHOLDER_URL ||
    anonKey === PLACEHOLDER_KEY
  ) {
    return null;
  }

  return { url, anonKey };
}

/**
 * Returns true when browser-safe Supabase Auth environment variables are
 * configured with non-placeholder values.
 */
export function isSupabaseConfigured(): boolean {
  return readSupabaseConfig() !== null;
}

/**
 * Lazy, null-safe browser Supabase client singleton.
 * Strictly for Supabase Auth sign-in and session handling — never query
 * `public.*` business tables directly from the browser.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (typeof window === "undefined") {
    return null;
  }

  const config = readSupabaseConfig();
  if (!config) {
    cachedClient = null;
    cachedEnvSignature = null;
    trackedAuthUserId = undefined;
    return null;
  }

  const signature = `${config.url}|${config.anonKey}`;
  if (cachedClient && cachedEnvSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedEnvSignature = signature;
  return cachedClient;
}

/**
 * Resolves the current Supabase session (or null if unauthenticated / unconfigured).
 */
export async function getSupabaseSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) {
    return null;
  }

  try {
    const { data, error } = await client.auth.getSession();
    if (error) {
      return null;
    }
    return data.session ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolves the current Supabase JWT access token for Go API Bearer calls,
 * returning null when offline, unconfigured, or signed out.
 */
export async function getSupabaseAccessToken(): Promise<string | null> {
  const session = await getSupabaseSession();
  return session?.access_token ?? null;
}

/**
 * Resolves the current authenticated Supabase user summary, if any.
 */
export async function getSupabaseUser(): Promise<User | null> {
  const session = await getSupabaseSession();
  return session?.user ?? null;
}

export interface SupabaseAuthStatus {
  configured: boolean;
  loading: boolean;
  user: User | null;
  email: string | null;
  signOut: () => Promise<void>;
}

function handleAuthSessionTransition(
  session: Session | null,
  isSignOutEvent = false,
): void {
  const nextUserId = session?.user?.id ?? null;

  if (isSignOutEvent || nextUserId === null) {
    if (trackedAuthUserId !== null) {
      trackedAuthUserId = null;
      clearControlStateOnAuthChange();
    }
    return;
  }

  if (trackedAuthUserId === undefined) {
    trackedAuthUserId = nextUserId;
    if (session?.access_token) {
      void hydrateControlStateFromApi(session.access_token);
    }
    return;
  }

  if (trackedAuthUserId !== nextUserId) {
    trackedAuthUserId = nextUserId;
    clearControlStateOnAuthChange();
    if (session?.access_token) {
      void hydrateControlStateFromApi(session.access_token);
    }
  }
}

/**
 * Signs out of Supabase Auth and clears all cached tenant control state
 * and session identity markers so stale data never leaks across users.
 */
export async function signOutSupabaseSession(): Promise<void> {
  trackedAuthUserId = null;
  clearControlStateOnAuthChange();

  const client = getSupabaseClient();
  if (!client) {
    return;
  }
  try {
    await client.auth.signOut();
  } catch {
    // Local cache has already been cleared.
  }
}

/**
 * Hydration-safe hook tracking Supabase Auth session state in the browser.
 */
export function useSupabaseAuthStatus(): SupabaseAuthStatus {
  const [configured] = useState<boolean>(() => isSupabaseConfigured());
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(() => isSupabaseConfigured());

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      return;
    }

    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (!active) {
        return;
      }
      handleAuthSessionTransition(data.session ?? null);
      setUser(data.session?.user ?? null);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (!active) {
        return;
      }
      handleAuthSessionTransition(session, event === "SIGNED_OUT");
      setUser(session?.user ?? null);
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = useCallback(async () => {
    await signOutSupabaseSession();
    setUser(null);
  }, []);

  return {
    configured,
    loading,
    user,
    email: user?.email ?? null,
    signOut,
  };
}
