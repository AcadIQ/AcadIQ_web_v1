import { MODULE1_DEFAULTS } from "@/config/module1Defaults";
import type { AppRole, AuthMeResponse, LoginResponse } from "@/lib/api/auth";
import type {
  AdminUserRecord,
  CreateAdminUserInput,
  CreateAdminUserResponse,
  ListAdminUsersResponse,
  ResendInviteResponse,
  UpdateAdminUserInput,
} from "@/lib/api/users";

/**
 * Mock server is strictly disabled in production builds.
 */
export const IS_MOCK_ENABLED = process.env.NODE_ENV !== "production";

export const MOCK_SESSION_STORAGE_KEY = "acadiq_m1_mock_session_v1";
const MOCK_SESSION_EVENT = "acadiq-m1-mock-session-changed";

export type CanonicalRole = "admin" | "owner" | "reviewer" | "viewer" | "guest";

export interface MockCollege {
  id: string;
  name: string;
}

export interface SignInEventRecord {
  id: string;
  at: string;
  ip: string;
  method: "password" | "magic_link";
  result: "success" | "failure" | "delayed";
}

export interface MockUserInternal extends AdminUserRecord {
  college_id: string;
  college_name: string;
  password: string;
  guest_published_year?: string;
  guest_expires_at?: string | null;
  recent_sign_ins: SignInEventRecord[];
}

export interface OwnershipItemRecord {
  id: string;
  college_id: string;
  code: string;
  title: string;
  framework: string;
  owner_id: string | null;
  owner_name: string | null;
  deputy_id: string | null;
  deputy_name: string | null;
  start_date: string | null;
  end_date: string | null;
  open_tasks: number;
  value_text: string;
  evidence_note: string;
  verified: boolean;
  last_edited_by: string | null;
  last_edited_at: string | null;
}

export interface GuestGrantRecord {
  id: string;
  college_id: string;
  user_id: string;
  full_name: string;
  email: string;
  published_year: string;
  expires_at: string;
  active: boolean;
  expired: boolean;
}

export interface HandoverPreviewResult {
  leaving_user_id: string;
  leaving_user_name: string;
  successor_user_id: string;
  successor_user_name: string;
  items: OwnershipItemRecord[];
  total_items: number;
  total_open_tasks: number;
}

export interface MockApiError {
  status: number;
  errorCode: string;
  message: string;
  referenceCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

export interface MockSessionState {
  token: string;
  userId: string;
  email: string;
  role: CanonicalRole;
  collegeId: string;
  collegeName: string;
  expiresAt: string;
}

export interface MockApiResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  errorCode?: string;
  referenceCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

interface MockTokenLink {
  token: string;
  email: string;
  kind: "magic_link" | "reset_password";
  expiresAt: number;
  used: boolean;
}

const COLLEGES: MockCollege[] = [
  { id: "college-a", name: "CHRIST (Deemed to be University), Bengaluru" },
  { id: "college-b", name: "St. Xavier's Autonomous College, Mumbai" },
];

const PUBLISHED_YEARS = ["2025-26", "2024-25", "2023-24"];

export const MOCK_DEFAULT_PASSWORD = "AcadIQ!2026Pass";

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function daysFromTodayDate(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function createInitialUsers(): MockUserInternal[] {
  const now = "2026-12-20T09:00:00Z";
  return [
    // College A — ONLY ONE active admin
    {
      id: "u-a-admin",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Dr. Meenakshi Nair",
      username: "admin_a",
      email: "admin-a@christ.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "admin",
      is_admin: true,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-12-22T10:15:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [
        {
          id: "si-1",
          at: "2026-12-22T10:15:00Z",
          ip: "103.42.18.14",
          method: "password",
          result: "success",
        },
      ],
    },
    {
      id: "u-a-owner",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Prof. Vikramaditya Rao",
      username: "owner_a",
      email: "owner-a@christ.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "owner",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-12-21T14:20:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [
        {
          id: "si-2",
          at: "2026-12-21T14:20:00Z",
          ip: "103.42.18.22",
          method: "password",
          result: "success",
        },
      ],
    },
    {
      id: "u-a-reviewer",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Dr. Ananya Deshmukh",
      username: "reviewer_a",
      email: "reviewer-a@christ.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "reviewer",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-12-21T11:05:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [
        {
          id: "si-3",
          at: "2026-12-21T11:05:00Z",
          ip: "103.42.18.30",
          method: "password",
          result: "success",
        },
      ],
    },
    {
      id: "u-a-viewer",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Rohan Kulkarni",
      username: "viewer_a",
      email: "viewer-a@christ.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "viewer",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-12-20T16:45:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-a-guest",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "N. Subramanian (NAAC Peer)",
      username: null,
      email: "guest-a@audit.org",
      password: MOCK_DEFAULT_PASSWORD,
      role: "guest",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      guest_published_year: "2025-26",
      guest_expires_at: addDaysIso(14),
      last_login_at: "2026-12-22T08:00:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-a-disabled",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Former Coordinator (Disabled)",
      username: "disabled_a",
      email: "disabled-a@christ.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "owner",
      is_admin: false,
      active: false,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-11-10T09:00:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-a-expired-guest",
      college_id: "college-a",
      college_name: COLLEGES[0].name,
      full_name: "Expired External Auditor",
      username: null,
      email: "expired-guest-a@audit.org",
      password: MOCK_DEFAULT_PASSWORD,
      role: "guest",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      guest_published_year: "2024-25",
      guest_expires_at: addDaysIso(-3),
      last_login_at: "2026-12-01T09:00:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    // College B — completely isolated
    {
      id: "u-b-admin",
      college_id: "college-b",
      college_name: COLLEGES[1].name,
      full_name: "Fr. Joseph D'Souza",
      username: "admin_b",
      email: "admin-b@xaviers.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "admin",
      is_admin: true,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: "2026-12-22T09:30:00Z",
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-b-owner",
      college_id: "college-b",
      college_name: COLLEGES[1].name,
      full_name: "Prof. Kavita Parekh",
      username: "owner_b",
      email: "owner-b@xaviers.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "owner",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: null,
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-b-reviewer",
      college_id: "college-b",
      college_name: COLLEGES[1].name,
      full_name: "Dr. Farhan Merchant",
      username: "reviewer_b",
      email: "reviewer-b@xaviers.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "reviewer",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: null,
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-b-viewer",
      college_id: "college-b",
      college_name: COLLEGES[1].name,
      full_name: "Sneha Gokhale",
      username: "viewer_b",
      email: "viewer-b@xaviers.edu",
      password: MOCK_DEFAULT_PASSWORD,
      role: "viewer",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      last_login_at: null,
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
    {
      id: "u-b-guest",
      college_id: "college-b",
      college_name: COLLEGES[1].name,
      full_name: "R. Krishnamurthy (NBA)",
      username: null,
      email: "guest-b@audit.org",
      password: MOCK_DEFAULT_PASSWORD,
      role: "guest",
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      invite_status: "accepted",
      invite_seq: 1,
      guest_published_year: "2025-26",
      guest_expires_at: addDaysIso(21),
      last_login_at: null,
      created_at: now,
      updated_at: now,
      recent_sign_ins: [],
    },
  ];
}

function createInitialItems(): OwnershipItemRecord[] {
  return [
    {
      id: "item-a-1",
      college_id: "college-a",
      code: "NAAC-2.4.2",
      title: "Full-time Faculty with PhD Qualification",
      framework: "NAAC / NIRF",
      owner_id: "u-a-owner",
      owner_name: "Prof. Vikramaditya Rao",
      deputy_id: "u-a-reviewer",
      deputy_name: "Dr. Ananya Deshmukh",
      start_date: daysFromTodayDate(-30),
      end_date: daysFromTodayDate(60),
      open_tasks: 2,
      value_text: "312 doctoral faculty (51%)",
      evidence_note: "HRMS doctoral registry & convocation certificates",
      verified: false,
      last_edited_by: "u-a-owner",
      last_edited_at: "2026-12-20T11:00:00Z",
    },
    {
      id: "item-a-2",
      college_id: "college-a",
      code: "NAAC-3.2.1",
      title: "Extramural Research Grants & Consultancy",
      framework: "NAAC Criterion 3",
      owner_id: "u-a-owner",
      owner_name: "Prof. Vikramaditya Rao",
      deputy_id: null,
      deputy_name: null,
      start_date: daysFromTodayDate(-45),
      end_date: daysFromTodayDate(-5), // Expired ownership!
      open_tasks: 3,
      value_text: "27 funded projects",
      evidence_note: "Sanction letters awaiting Q3 sign-off",
      verified: false,
      last_edited_by: "u-a-reviewer", // Edited last by reviewer-a -> reviewer-a cannot verify!
      last_edited_at: "2026-12-19T15:30:00Z",
    },
    {
      id: "item-a-3",
      college_id: "college-a",
      code: "ESG-E1",
      title: "Campus Renewable Energy & Solar Metering",
      framework: "ESG / QS",
      owner_id: null,
      owner_name: null,
      deputy_id: null,
      deputy_name: null,
      start_date: null,
      end_date: null,
      open_tasks: 1,
      value_text: "54% automated telemetry",
      evidence_note: "Unassigned utility meter feed",
      verified: false,
      last_edited_by: null,
      last_edited_at: null,
    },
    {
      id: "item-b-1",
      college_id: "college-b",
      code: "NIRF-GO-1",
      title: "St. Xavier's Graduation & Placement Outcomes",
      framework: "NIRF GO",
      owner_id: "u-b-owner",
      owner_name: "Prof. Kavita Parekh",
      deputy_id: null,
      deputy_name: null,
      start_date: daysFromTodayDate(-20),
      end_date: daysFromTodayDate(90),
      open_tasks: 1,
      value_text: "94% minimum-time graduation",
      evidence_note: "College B controller ledger",
      verified: true,
      last_edited_by: "u-b-owner",
      last_edited_at: "2026-12-18T10:00:00Z",
    },
    {
      id: "item-b-2",
      college_id: "college-b",
      code: "NAAC-7.1.3",
      title: "St. Xavier's Waste & Water Recycling Audit",
      framework: "NAAC / ESG",
      owner_id: null,
      owner_name: null,
      deputy_id: null,
      deputy_name: null,
      start_date: null,
      end_date: null,
      open_tasks: 2,
      value_text: "Pending assignment",
      evidence_note: "College B unowned item",
      verified: false,
      last_edited_by: null,
      last_edited_at: null,
    },
  ];
}

interface MockServerDB {
  users: MockUserInternal[];
  items: OwnershipItemRecord[];
  failureTimestamps: Record<string, number[]>;
  delayUntil: Record<string, number>;
  tokens: Map<string, MockTokenLink>;
  activeSession: MockSessionState | null;
}

const db: MockServerDB = {
  users: createInitialUsers(),
  items: createInitialItems(),
  failureTimestamps: {},
  delayUntil: {},
  tokens: new Map<string, MockTokenLink>([
    [
      "expired-demo-link",
      {
        token: "expired-demo-link",
        email: "owner-a@christ.edu",
        kind: "magic_link",
        expiresAt: Date.now() - 60_000,
        used: false,
      },
    ],
    [
      "used-demo-link",
      {
        token: "used-demo-link",
        email: "owner-a@christ.edu",
        kind: "magic_link",
        expiresAt: Date.now() + 10 * 60_000,
        used: true,
      },
    ],
  ]),
  activeSession: null,
};

function assertMockAllowed() {
  if (!IS_MOCK_ENABLED) {
    throw new Error("Mock server is disabled in production builds.");
  }
}

function makeRefCode(status: number): string {
  return `REF-${status}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function emitSessionChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MOCK_SESSION_EVENT));
  }
}

export function subscribeMockSession(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(MOCK_SESSION_EVENT, listener);
  return () => window.removeEventListener(MOCK_SESSION_EVENT, listener);
}

export function resetMockServer(): void {
  assertMockAllowed();
  db.users = createInitialUsers();
  db.items = createInitialItems();
  db.failureTimestamps = {};
  db.delayUntil = {};
  db.tokens.clear();
  db.tokens.set("expired-demo-link", {
    token: "expired-demo-link",
    email: "owner-a@christ.edu",
    kind: "magic_link",
    expiresAt: Date.now() - 60_000,
    used: false,
  });
  db.tokens.set("used-demo-link", {
    token: "used-demo-link",
    email: "owner-a@christ.edu",
    kind: "magic_link",
    expiresAt: Date.now() + 10 * 60_000,
    used: true,
  });
  db.activeSession = null;
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(MOCK_SESSION_STORAGE_KEY);
    emitSessionChange();
  }
}

export function getMockSession(): MockSessionState | null {
  if (!IS_MOCK_ENABLED) return null;
  if (db.activeSession) return db.activeSession;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(MOCK_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MockSessionState;
        if (parsed && parsed.userId && parsed.token) {
          db.activeSession = parsed;
          return parsed;
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

function saveMockSession(session: MockSessionState | null) {
  db.activeSession = session;
  if (typeof window !== "undefined") {
    if (session) {
      window.localStorage.setItem(MOCK_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(MOCK_SESSION_STORAGE_KEY);
    }
    emitSessionChange();
  }
}

export function expireMockSessionForTest(): void {
  assertMockAllowed();
  if (db.activeSession) {
    saveMockSession({
      ...db.activeSession,
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
    });
  }
}

/**
 * Dev-only role switcher helper (blocked in production builds).
 */
export function devSwitchMockUser(email: string): MockSessionState | null {
  assertMockAllowed();
  const user = db.users.find(
    (u) => u.email.toLowerCase() === email.trim().toLowerCase(),
  );
  if (!user) return null;
  const session: MockSessionState = {
    token: `mock-jwt-${user.id}-${Date.now()}`,
    userId: user.id,
    email: user.email,
    role: user.role as CanonicalRole,
    collegeId: user.college_id,
    collegeName: user.college_name,
    expiresAt: addDaysIso(1),
  };
  saveMockSession(session);
  return session;
}

export function getMockPermissionsForRole(
  role: AppRole,
): { action: string; resource: string }[] {
  // Enforces prompt §4 strictly:
  // Admin cannot verify values; Reviewer cannot access user/ownership admin screens.
  switch (role) {
    case "admin":
      return [
        { action: "manage", resource: "user" },
        { action: "manage", resource: "ownership" },
        { action: "publish", resource: "snapshot" },
        { action: "read", resource: "record" },
        { action: "read", resource: "report" },
      ];
    case "owner":
      return [
        { action: "read", resource: "record" },
        { action: "write", resource: "record" },
        { action: "read", resource: "snapshot" },
      ];
    case "reviewer":
      return [
        { action: "read", resource: "record" },
        { action: "verify", resource: "record" },
        { action: "read", resource: "report" },
        { action: "read", resource: "snapshot" },
      ];
    case "viewer":
      return [
        { action: "read", resource: "record" },
        { action: "read", resource: "report" },
        { action: "read", resource: "snapshot" },
      ];
    case "guest":
      return [{ action: "read", resource: "snapshot" }];
    default:
      return [];
  }
}

function getAuthenticatedActor(): MockApiResponse<MockUserInternal> {
  const session = getMockSession();
  if (!session) {
    return {
      ok: false,
      status: 401,
      errorCode: "session_ended",
      error: "Your session has ended. Please sign in again.",
      referenceCode: makeRefCode(401),
    };
  }
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    saveMockSession(null);
    return {
      ok: false,
      status: 401,
      errorCode: "session_ended",
      error: "Your session has ended. Please sign in again.",
      referenceCode: makeRefCode(401),
    };
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user || !user.active) {
    saveMockSession(null);
    return {
      ok: false,
      status: 403,
      errorCode: "account_inactive",
      error: "Your account has been disabled. Contact your administrator.",
      referenceCode: makeRefCode(403),
    };
  }
  if (
    user.role === "guest" &&
    user.guest_expires_at &&
    new Date(user.guest_expires_at).getTime() <= Date.now()
  ) {
    saveMockSession(null);
    return {
      ok: false,
      status: 403,
      errorCode: "guest_expired",
      error: "Your guest auditor access has expired.",
      referenceCode: makeRefCode(403),
    };
  }
  return { ok: true, status: 200, data: user };
}

export async function mockLogin(
  identifier: string,
  password: string,
): Promise<MockApiResponse<LoginResponse>> {
  assertMockAllowed();
  const key = identifier.trim().toLowerCase();
  const now = Date.now();
  const windowMs = MODULE1_DEFAULTS.loginFailureWindowMinutes * 60 * 1000;

  const until = db.delayUntil[key] ?? 0;
  if (until > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((until - now) / 1000));
    return {
      ok: false,
      status: 429,
      errorCode: "too_many_attempts",
      error: `Please wait ${retryAfterSeconds}s before trying to sign in again.`,
      retryAfterSeconds,
    };
  }

  const user = db.users.find(
    (u) =>
      u.email.toLowerCase() === key ||
      (u.username && u.username.toLowerCase() === key),
  );

  const validPassword = Boolean(user && user.password === password);
  if (!user || !validPassword) {
    const recent = (db.failureTimestamps[key] ?? []).filter(
      (ts) => now - ts < windowMs,
    );
    recent.push(now);
    db.failureTimestamps[key] = recent;

    if (recent.length >= MODULE1_DEFAULTS.loginFailureThreshold) {
      const delaySec = 2; // 2-second temporary mock delay so users & tests can wait and then succeed
      db.delayUntil[key] = now + delaySec * 1000;
      return {
        ok: false,
        status: 429,
        errorCode: "too_many_attempts",
        error: `Too many failed attempts. Please wait ${delaySec} seconds before retrying.`,
        retryAfterSeconds: delaySec,
      };
    }

    return {
      ok: false,
      status: 401,
      errorCode: "invalid_credentials",
      error: "Invalid credentials. Check your email and password and try again.",
    };
  }

  if (!user.active) {
    return {
      ok: false,
      status: 403,
      errorCode: "account_inactive",
      error: "Invalid credentials. Check your email and password and try again.",
    };
  }

  if (
    user.role === "guest" &&
    user.guest_expires_at &&
    new Date(user.guest_expires_at).getTime() <= now
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "guest_expired",
      error: "Guest access has expired. Request a new grant from your administrator.",
    };
  }

  if (
    user.must_change_password &&
    user.temp_password_expires_at &&
    new Date(user.temp_password_expires_at).getTime() <= now
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "temp_password_expired",
      error: "Temporary password has expired; contact your administrator.",
    };
  }

  // Clear failure counter on valid sign-in after delay ends
  delete db.failureTimestamps[key];
  delete db.delayUntil[key];

  const loginTime = new Date().toISOString();
  user.last_login_at = loginTime;
  user.recent_sign_ins = [
    {
      id: `si-${Date.now()}`,
      at: loginTime,
      ip: "127.0.0.1",
      method: "password" as const,
      result: "success" as const,
    },
    ...user.recent_sign_ins,
  ].slice(0, 10);

  const token = `mock-jwt-${user.id}-${now}`;
  saveMockSession({
    token,
    userId: user.id,
    email: user.email,
    role: user.role as CanonicalRole,
    collegeId: user.college_id,
    collegeName: user.college_name,
    expiresAt: addDaysIso(1),
  });

  return {
    ok: true,
    status: 200,
    data: {
      access_token: token,
      refresh_token: `mock-refresh-${user.id}`,
      expires_in: 3600,
      token_type: "bearer",
      must_change_password: user.must_change_password,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        is_admin: user.is_admin,
      },
    },
  };
}

export async function mockRequestMagicLink(
  email: string,
): Promise<MockApiResponse<{ message: string; devToken?: string }>> {
  assertMockAllowed();
  const cleanEmail = email.trim().toLowerCase();
  const token = `ml-${Math.random().toString(36).slice(2, 10)}`;
  db.tokens.set(token, {
    token,
    email: cleanEmail,
    kind: "magic_link",
    expiresAt: Date.now() + MODULE1_DEFAULTS.signInLinkTtlMinutes * 60 * 1000,
    used: false,
  });
  return {
    ok: true,
    status: 200,
    data: {
      message:
        "If an active account exists for that email, a one-time sign-in link has been sent (expires in 15 minutes).",
      devToken: token,
    },
  };
}

export async function mockVerifyMagicLink(
  token: string,
): Promise<MockApiResponse<LoginResponse>> {
  assertMockAllowed();
  const entry = db.tokens.get(token.trim());
  if (!entry || entry.kind !== "magic_link") {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_link",
      error: "This sign-in link is invalid. Request a new one-time link.",
    };
  }
  if (entry.used) {
    return {
      ok: false,
      status: 400,
      errorCode: "link_used",
      error: "This sign-in link has already been used. Request a new link.",
    };
  }
  if (entry.expiresAt <= Date.now()) {
    return {
      ok: false,
      status: 400,
      errorCode: "link_expired",
      error: "This sign-in link has expired. Request a new link.",
    };
  }
  entry.used = true;

  const user = db.users.find((u) => u.email.toLowerCase() === entry.email);
  if (!user || !user.active) {
    return {
      ok: false,
      status: 403,
      errorCode: "account_inactive",
      error: "This account is inactive or unavailable.",
    };
  }
  if (
    user.role === "guest" &&
    user.guest_expires_at &&
    new Date(user.guest_expires_at).getTime() <= Date.now()
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "guest_expired",
      error: "Guest auditor access has expired.",
    };
  }

  const sessionToken = `mock-jwt-${user.id}-${Date.now()}`;
  saveMockSession({
    token: sessionToken,
    userId: user.id,
    email: user.email,
    role: user.role as CanonicalRole,
    collegeId: user.college_id,
    collegeName: user.college_name,
    expiresAt: addDaysIso(1),
  });

  return {
    ok: true,
    status: 200,
    data: {
      access_token: sessionToken,
      refresh_token: `mock-refresh-${user.id}`,
      expires_in: 3600,
      token_type: "bearer",
      must_change_password: user.must_change_password,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        is_admin: user.is_admin,
      },
    },
  };
}

export async function mockRequestPasswordReset(
  email: string,
): Promise<MockApiResponse<{ message: string; devToken?: string }>> {
  assertMockAllowed();
  const token = `rst-${Math.random().toString(36).slice(2, 10)}`;
  db.tokens.set(token, {
    token,
    email: email.trim().toLowerCase(),
    kind: "reset_password",
    expiresAt: Date.now() + MODULE1_DEFAULTS.resetLinkTtlMinutes * 60 * 1000,
    used: false,
  });
  return {
    ok: true,
    status: 200,
    data: {
      message:
        "If an active account exists for that email, a password reset link has been sent (valid for 30 minutes).",
      devToken: token,
    },
  };
}

export async function mockResetPassword(
  token: string,
  newPassword: string,
): Promise<MockApiResponse<{ message: string }>> {
  assertMockAllowed();
  if (newPassword.length < MODULE1_DEFAULTS.minPasswordLength) {
    return {
      ok: false,
      status: 400,
      errorCode: "weak_password",
      error: `Password must be at least ${MODULE1_DEFAULTS.minPasswordLength} characters.`,
      reasons: ["min_length_12"],
    };
  }
  const entry = db.tokens.get(token.trim());
  if (!entry || entry.kind !== "reset_password") {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_link",
      error: "This reset link is invalid. Request a new password reset.",
    };
  }
  if (entry.used || entry.expiresAt <= Date.now()) {
    return {
      ok: false,
      status: 400,
      errorCode: "link_expired",
      error: "This reset link has expired or was already used. Request a new one.",
    };
  }
  entry.used = true;
  const user = db.users.find((u) => u.email.toLowerCase() === entry.email);
  if (user) {
    user.password = newPassword;
    user.must_change_password = false;
    user.invite_status = "accepted";
    user.updated_at = new Date().toISOString();
  }
  saveMockSession(null);
  return {
    ok: true,
    status: 200,
    data: {
      message:
        "Password updated. All other active sessions have been signed out.",
    },
  };
}

export async function mockChangePassword(
  newPassword: string,
): Promise<MockApiResponse<void>> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) return { ok: false, status: actor.status, error: actor.error, errorCode: actor.errorCode };
  if (newPassword.length < MODULE1_DEFAULTS.minPasswordLength) {
    return {
      ok: false,
      status: 400,
      errorCode: "weak_password",
      error: `Password must be at least ${MODULE1_DEFAULTS.minPasswordLength} characters.`,
      reasons: ["min_length_12"],
    };
  }
  actor.data.password = newPassword;
  actor.data.must_change_password = false;
  actor.data.invite_status = "accepted";
  actor.data.updated_at = new Date().toISOString();
  return { ok: true, status: 204 };
}

export async function mockLogout(): Promise<MockApiResponse<void>> {
  assertMockAllowed();
  saveMockSession(null);
  return { ok: true, status: 204 };
}

export async function mockGetMe(): Promise<MockApiResponse<AuthMeResponse>> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) {
    return {
      ok: false,
      status: actor.status,
      error: actor.error,
      errorCode: actor.errorCode,
      referenceCode: actor.referenceCode,
    };
  }
  const u = actor.data;
  return {
    ok: true,
    status: 200,
    data: {
      user_id: u.id,
      institution_name: u.college_name,
      full_name: u.full_name,
      username: u.username,
      email: u.email,
      role: u.role,
      is_admin: u.is_admin,
      active: u.active,
      must_change_password: u.must_change_password,
      temp_password_expires_at: u.temp_password_expires_at,
      permissions: getMockPermissionsForRole(u.role),
    },
  };
}

export async function mockGetProfile(): Promise<
  MockApiResponse<{
    user: AdminUserRecord;
    collegeName: string;
    guestPublishedYear?: string;
    guestExpiresAt?: string | null;
    recentSignIns: SignInEventRecord[];
  }>
> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) return { ok: false, status: actor.status, error: actor.error, errorCode: actor.errorCode };
  const u = actor.data;
  return {
    ok: true,
    status: 200,
    data: {
      user: u,
      collegeName: u.college_name,
      guestPublishedYear: u.guest_published_year,
      guestExpiresAt: u.guest_expires_at,
      recentSignIns: u.recent_sign_ins,
    },
  };
}

function requireAdminActor(): MockApiResponse<MockUserInternal> {
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) return actor;
  if (actor.data.role !== "admin") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Access denied. Administrator privileges are required for this action.",
      referenceCode: makeRefCode(403),
    };
  }
  return actor;
}

export async function mockListUsers(): Promise<
  MockApiResponse<ListAdminUsersResponse>
> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const collegeUsers = db.users.filter(
    (u) => u.college_id === admin.data!.college_id,
  );
  return {
    ok: true,
    status: 200,
    data: { items: collegeUsers },
  };
}

export async function mockGetUserDetail(userId: string): Promise<
  MockApiResponse<{
    user: AdminUserRecord;
    ownedItems: OwnershipItemRecord[];
    recentSignIns: SignInEventRecord[];
  }>
> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const target = db.users.find(
    (u) => u.id === userId && u.college_id === admin.data!.college_id,
  );
  if (!target) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "User not found in your college.",
    };
  }
  const ownedItems = db.items.filter(
    (item) =>
      item.college_id === admin.data!.college_id &&
      (item.owner_id === target.id || item.deputy_id === target.id),
  );
  return {
    ok: true,
    status: 200,
    data: {
      user: target,
      ownedItems,
      recentSignIns: target.recent_sign_ins,
    },
  };
}

export async function mockCreateUser(
  input: CreateAdminUserInput,
): Promise<MockApiResponse<CreateAdminUserResponse>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const email = input.email.trim().toLowerCase();
  if (db.users.some((u) => u.email.toLowerCase() === email)) {
    return {
      ok: false,
      status: 409,
      errorCode: "conflict",
      error: "A user with this email already exists.",
    };
  }
  const now = new Date().toISOString();
  const expiresAt = addDaysIso(1); // 24h temp password per CONTRACT.md
  const role = (input.is_admin ? "admin" : input.role) as MockUserInternal["role"];
  const created: MockUserInternal = {
    id: `u-${Date.now()}`,
    college_id: admin.data.college_id,
    college_name: admin.data.college_name,
    full_name: input.full_name.trim(),
    username: input.username?.trim() || null,
    email,
    password: MOCK_DEFAULT_PASSWORD,
    role,
    is_admin: role === "admin",
    active: true,
    must_change_password: true,
    temp_password_expires_at: expiresAt,
    invite_status: "sent",
    invite_seq: 1,
    last_login_at: null,
    created_at: now,
    updated_at: now,
    recent_sign_ins: [],
  };
  db.users.unshift(created);
  return {
    ok: true,
    status: 201,
    data: {
      user: created,
      invite: { status: "sent", expires_at: expiresAt },
    },
  };
}

export async function mockUpdateUser(
  userId: string,
  patch: UpdateAdminUserInput,
): Promise<MockApiResponse<AdminUserRecord>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const target = db.users.find(
    (u) => u.id === userId && u.college_id === admin.data!.college_id,
  );
  if (!target) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "User not found.",
    };
  }
  if (
    target.id === admin.data.id &&
    (patch.role !== undefined || patch.active !== undefined)
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Cannot modify your own role or active status.",
    };
  }

  const activeAdmins = db.users.filter(
    (u) =>
      u.college_id === admin.data!.college_id &&
      u.role === "admin" &&
      u.active,
  );
  const wouldRemoveLastAdmin =
    target.role === "admin" &&
    target.active &&
    activeAdmins.length <= 1 &&
    (patch.active === false || (patch.role && patch.role !== "admin"));

  if (wouldRemoveLastAdmin) {
    return {
      ok: false,
      status: 409,
      errorCode: "conflict",
      error:
        "Cannot disable or demote the last active admin in this college. Assign another active admin first.",
    };
  }

  if (patch.full_name !== undefined) target.full_name = patch.full_name.trim();
  if (patch.role !== undefined) {
    target.role = patch.role;
    target.is_admin = patch.role === "admin";
  }
  if (patch.active !== undefined) target.active = patch.active;
  target.updated_at = new Date().toISOString();

  return { ok: true, status: 200, data: target };
}

export async function mockBulkUpdateUsers(
  userIds: string[],
  patch: { role?: AppRole; active?: boolean },
): Promise<MockApiResponse<{ updatedCount: number }>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }

  for (const id of userIds) {
    const res = await mockUpdateUser(id, patch as UpdateAdminUserInput);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: res.error,
        errorCode: res.errorCode,
      };
    }
  }
  return { ok: true, status: 200, data: { updatedCount: userIds.length } };
}

export async function mockResendInvite(
  userId: string,
): Promise<MockApiResponse<ResendInviteResponse>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const target = db.users.find(
    (u) => u.id === userId && u.college_id === admin.data!.college_id,
  );
  if (!target) {
    return { ok: false, status: 404, errorCode: "not_found", error: "User not found." };
  }
  const expiresAt = addDaysIso(1);
  target.invite_seq += 1;
  target.invite_status = "sent";
  target.must_change_password = true;
  target.temp_password_expires_at = expiresAt;
  return {
    ok: true,
    status: 200,
    data: { invite: { status: "sent", expires_at: expiresAt } },
  };
}

export async function mockListOwnershipItems(): Promise<
  MockApiResponse<{ items: OwnershipItemRecord[]; users: AdminUserRecord[] }>
> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) {
    return {
      ok: false,
      status: actor.status,
      error: actor.error,
      errorCode: actor.errorCode,
      referenceCode: actor.referenceCode,
    };
  }
  const u = actor.data;
  if (u.role === "reviewer") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Reviewers do not have access to ownership administration.",
      referenceCode: makeRefCode(403),
    };
  }

  const collegeItems = db.items.filter((i) => i.college_id === u.college_id);
  const collegeUsers = db.users.filter((p) => p.college_id === u.college_id);
  return {
    ok: true,
    status: 200,
    data: { items: collegeItems, users: collegeUsers },
  };
}

export async function mockListRoleWorkspaceItems(): Promise<
  MockApiResponse<OwnershipItemRecord[]>
> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) {
    return {
      ok: false,
      status: actor.status,
      error: actor.error,
      errorCode: actor.errorCode,
      referenceCode: actor.referenceCode,
    };
  }
  const u = actor.data;
  const collegeItems = db.items.filter((i) => i.college_id === u.college_id);
  if (u.role === "owner") {
    return {
      ok: true,
      status: 200,
      data: collegeItems.filter(
        (i) => i.owner_id === u.id || i.deputy_id === u.id,
      ),
    };
  }
  return { ok: true, status: 200, data: collegeItems };
}

export async function mockAssignOwnership(input: {
  itemIds: string[];
  ownerId: string | null;
  deputyId: string | null;
  startDate: string;
  endDate: string;
}): Promise<MockApiResponse<{ updatedCount: number }>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }

  if (input.endDate && input.startDate && input.endDate < input.startDate) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_dates",
      error: "End date cannot be before start date.",
    };
  }

  if (input.ownerId && input.deputyId && input.ownerId === input.deputyId) {
    return {
      ok: false,
      status: 409,
      errorCode: "overlapping_ownership",
      error: "Owner and deputy must be different people.",
    };
  }

  const owner = input.ownerId
    ? db.users.find(
        (u) => u.id === input.ownerId && u.college_id === admin.data!.college_id,
      )
    : null;
  const deputy = input.deputyId
    ? db.users.find(
        (u) => u.id === input.deputyId && u.college_id === admin.data!.college_id,
      )
    : null;

  if (owner && !owner.active) {
    return {
      ok: false,
      status: 400,
      errorCode: "inactive_user",
      error: "Cannot assign an inactive user as primary owner. Only active users can own items.",
    };
  }

  if (deputy && !deputy.active) {
    return {
      ok: false,
      status: 400,
      errorCode: "inactive_user",
      error: "Cannot assign an inactive user as deputy. Only active users can own items.",
    };
  }

  for (const itemId of input.itemIds) {
    const item = db.items.find(
      (i) => i.id === itemId && i.college_id === admin.data!.college_id,
    );
    if (!item) {
      return {
        ok: false,
        status: 404,
        errorCode: "not_found",
        error: "Item not found in this college.",
      };
    }
    item.owner_id = owner ? owner.id : null;
    item.owner_name = owner ? owner.full_name : null;
    item.deputy_id = deputy ? deputy.id : null;
    item.deputy_name = deputy ? deputy.full_name : null;
    item.start_date = input.ownerId ? input.startDate : null;
    item.end_date = input.ownerId ? input.endDate : null;
  }

  return { ok: true, status: 200, data: { updatedCount: input.itemIds.length } };
}

export async function mockEndOwnership(
  itemId: string,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const item = db.items.find(
    (i) => i.id === itemId && i.college_id === admin.data!.college_id,
  );
  if (!item) {
    return { ok: false, status: 404, errorCode: "not_found", error: "Item not found." };
  }
  item.owner_id = null;
  item.owner_name = null;
  item.deputy_id = null;
  item.deputy_name = null;
  item.start_date = null;
  item.end_date = null;
  return { ok: true, status: 200, data: item };
}

export async function mockPreviewHandover(
  leavingUserId: string,
  successorUserId: string,
): Promise<MockApiResponse<HandoverPreviewResult>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const leaving = db.users.find(
    (u) => u.id === leavingUserId && u.college_id === admin.data!.college_id,
  );
  const successor = db.users.find(
    (u) => u.id === successorUserId && u.college_id === admin.data!.college_id,
  );
  if (!leaving || !successor) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Selected user was not found in this college.",
    };
  }
  if (leaving.id === successor.id) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Successor must be a different person.",
    };
  }

  const affected = db.items.filter(
    (i) =>
      i.college_id === admin.data!.college_id &&
      (i.owner_id === leaving.id || i.deputy_id === leaving.id),
  );
  return {
    ok: true,
    status: 200,
    data: {
      leaving_user_id: leaving.id,
      leaving_user_name: leaving.full_name,
      successor_user_id: successor.id,
      successor_user_name: successor.full_name,
      items: affected,
      total_items: affected.length,
      total_open_tasks: affected.reduce((s, i) => s + i.open_tasks, 0),
    },
  };
}

export async function mockExecuteHandover(input: {
  leavingUserId: string;
  successorUserId: string;
  simulateFailure?: boolean;
}): Promise<MockApiResponse<{ movedItems: number }>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }

  const successor = db.users.find(
    (u) =>
      u.id === input.successorUserId && u.college_id === admin.data!.college_id,
  );
  if (!successor || !successor.active) {
    return {
      ok: false,
      status: 400,
      errorCode: "handover_failed",
      error: "Hand-over failed: successor account is inactive. No items were changed.",
    };
  }
  if (input.simulateFailure) {
    return {
      ok: false,
      status: 500,
      errorCode: "handover_failed",
      error:
        "Atomic hand-over failed mid-transaction. All items and open tasks remain unchanged.",
    };
  }

  let moved = 0;
  for (const item of db.items) {
    if (item.college_id !== admin.data.college_id) continue;
    if (item.owner_id === input.leavingUserId) {
      item.owner_id = successor.id;
      item.owner_name = successor.full_name;
      moved += 1;
    }
    if (item.deputy_id === input.leavingUserId) {
      item.deputy_id = successor.id;
      item.deputy_name = successor.full_name;
      moved += 1;
    }
  }
  return { ok: true, status: 200, data: { movedItems: moved } };
}

export async function mockSaveItemValue(
  itemId: string,
  valueText: string,
  evidenceNote: string,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) return { ok: false, status: actor.status, error: actor.error, errorCode: actor.errorCode };

  const u = actor.data;
  const item = db.items.find(
    (i) => i.id === itemId && i.college_id === u.college_id,
  );
  if (!item) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Item not found or outside your college.",
      referenceCode: makeRefCode(403),
    };
  }
  if (u.role !== "owner") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Only an assigned owner or deputy can edit item values.",
      referenceCode: makeRefCode(403),
    };
  }
  if (item.owner_id !== u.id && item.deputy_id !== u.id) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: `You are not assigned as owner or deputy for "${item.title}".`,
      referenceCode: makeRefCode(403),
    };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (item.end_date && today > item.end_date) {
    return {
      ok: false,
      status: 403,
      errorCode: "ownership_expired",
      error: `Save refused: ownership for "${item.title}" ended on ${item.end_date}.`,
      referenceCode: makeRefCode(403),
    };
  }

  item.value_text = valueText;
  item.evidence_note = evidenceNote;
  item.verified = false;
  item.last_edited_by = u.id;
  item.last_edited_at = new Date().toISOString();
  return { ok: true, status: 200, data: item };
}

export async function mockVerifyItemValue(
  itemId: string,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok || !actor.data) return { ok: false, status: actor.status, error: actor.error, errorCode: actor.errorCode };

  const u = actor.data;
  if (u.role !== "reviewer") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error:
        u.role === "admin"
          ? "Administrators cannot verify data values."
          : "Only a Reviewer can verify data values.",
      referenceCode: makeRefCode(403),
    };
  }

  const item = db.items.find(
    (i) => i.id === itemId && i.college_id === u.college_id,
  );
  if (!item) {
    return { ok: false, status: 404, errorCode: "not_found", error: "Item not found." };
  }
  if (item.last_edited_by === u.id) {
    return {
      ok: false,
      status: 403,
      errorCode: "self_verification_forbidden",
      error: `Reviewers cannot verify "${item.title}" because they edited it last.`,
      referenceCode: makeRefCode(403),
    };
  }
  item.verified = true;
  return { ok: true, status: 200, data: item };
}

export async function mockListPublishedYears(): Promise<
  MockApiResponse<string[]>
> {
  assertMockAllowed();
  const actor = getAuthenticatedActor();
  if (!actor.ok) return { ok: false, status: actor.status, error: actor.error, errorCode: actor.errorCode };
  return { ok: true, status: 200, data: [...PUBLISHED_YEARS] };
}

export async function mockListGuests(): Promise<
  MockApiResponse<GuestGrantRecord[]>
> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const now = Date.now();
  const guests = db.users
    .filter(
      (u) => u.college_id === admin.data!.college_id && u.role === "guest",
    )
    .map((u) => {
      const expiresAt = u.guest_expires_at ?? addDaysIso(MODULE1_DEFAULTS.guestDefaultDays);
      return {
        id: u.id,
        college_id: u.college_id,
        user_id: u.id,
        full_name: u.full_name,
        email: u.email,
        published_year: u.guest_published_year ?? PUBLISHED_YEARS[0],
        expires_at: expiresAt,
        active: u.active,
        expired: new Date(expiresAt).getTime() <= now,
      };
    });
  return { ok: true, status: 200, data: guests };
}

export async function mockCreateGuest(input: {
  full_name: string;
  email: string;
  published_year: string;
  expires_in_days: number;
}): Promise<MockApiResponse<GuestGrantRecord>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }

  if (
    !Number.isFinite(input.expires_in_days) ||
    input.expires_in_days < 1 ||
    input.expires_in_days > MODULE1_DEFAULTS.guestMaxDays
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_expiry",
      error: `Guest access must be between 1 and ${MODULE1_DEFAULTS.guestMaxDays} days.`,
    };
  }

  const email = input.email.trim().toLowerCase();
  if (db.users.some((u) => u.email.toLowerCase() === email)) {
    return {
      ok: false,
      status: 409,
      errorCode: "conflict",
      error: "A user with this email already exists.",
    };
  }

  const now = new Date().toISOString();
  const expiresAt = addDaysIso(input.expires_in_days);
  const user: MockUserInternal = {
    id: `u-guest-${Date.now()}`,
    college_id: admin.data.college_id,
    college_name: admin.data.college_name,
    full_name: input.full_name.trim(),
    username: null,
    email,
    password: MOCK_DEFAULT_PASSWORD,
    role: "guest",
    is_admin: false,
    active: true,
    must_change_password: false,
    temp_password_expires_at: null,
    invite_status: "accepted",
    invite_seq: 1,
    guest_published_year: input.published_year,
    guest_expires_at: expiresAt,
    last_login_at: null,
    created_at: now,
    updated_at: now,
    recent_sign_ins: [],
  };
  db.users.unshift(user);

  return {
    ok: true,
    status: 201,
    data: {
      id: user.id,
      college_id: user.college_id,
      user_id: user.id,
      full_name: user.full_name,
      email: user.email,
      published_year: input.published_year,
      expires_at: expiresAt,
      active: true,
      expired: false,
    },
  };
}

export async function mockRevokeGuest(
  userId: string,
): Promise<MockApiResponse<void>> {
  assertMockAllowed();
  const admin = requireAdminActor();
  if (!admin.ok || !admin.data) {
    return {
      ok: false,
      status: admin.status,
      error: admin.error,
      errorCode: admin.errorCode,
      referenceCode: admin.referenceCode,
    };
  }
  const guest = db.users.find(
    (u) =>
      u.id === userId &&
      u.college_id === admin.data!.college_id &&
      u.role === "guest",
  );
  if (!guest) {
    return { ok: false, status: 404, errorCode: "not_found", error: "Guest not found." };
  }
  guest.active = false;
  guest.guest_expires_at = new Date().toISOString();
  return { ok: true, status: 200 };
}
