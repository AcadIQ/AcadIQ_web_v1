/**
 * Module 1 (Identity, Roles and Ownership) default configuration values.
 * Server enforces authoritative limits; frontend mirrors them for UX validation.
 */
export const MODULE1_DEFAULTS = {
  /** Admin invitation lifetime in days (open question vs 24h temp password in CONTRACT.md). */
  inviteLifetimeDays: 7,
  /** Temporary password lifetime in hours per docs/auth-provisioning/CONTRACT.md. */
  tempPasswordTtlHours: 24,
  /** One-time sign-in email link lifetime in minutes. */
  signInLinkTtlMinutes: 15,
  /** Password reset link lifetime in minutes. */
  resetLinkTtlMinutes: 30,
  /** Minimum password length enforced by policy. */
  minPasswordLength: 12,
  /** Maximum password length enforced by backend. */
  maxPasswordLength: 128,
  /** Default guest access duration in days. */
  guestDefaultDays: 14,
  /** Maximum guest access duration in days (no 14-day minimum). */
  guestMaxDays: 90,
  /** Failed login attempts before temporary delay is applied. */
  loginFailureThreshold: 5,
  /** Window in minutes for counting repeated login failures. */
  loginFailureWindowMinutes: 10,
  /** Whether former owners lose read access after hand-over. */
  formerOwnerLosesReadAfterHandover: true,
} as const;
