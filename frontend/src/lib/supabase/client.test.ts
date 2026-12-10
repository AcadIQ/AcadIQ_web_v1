import { afterEach, describe, expect, it } from "vitest";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  getSupabaseUser,
  isSupabaseConfigured,
} from "@/lib/supabase/client";

describe("supabase browser client", () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    }
    if (originalKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalKey;
    }
  });

  it("returns null safely when Supabase env vars are missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    await expect(getSupabaseAccessToken()).resolves.toBeNull();
    await expect(getSupabaseUser()).resolves.toBeNull();
  });

  it("treats placeholder .env.example values as unconfigured", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY";

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    await expect(getSupabaseAccessToken()).resolves.toBeNull();
  });
});
