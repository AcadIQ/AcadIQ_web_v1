/** Longest password the server accepts, counted in UTF-8 bytes. */
export const MAX_PASSWORD_BYTES = 72;

export function isPasswordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES;
}

const REASON_LABELS: Record<string, string> = {
  min_length_12: "Password must be at least 12 characters long.",
  max_length_72:
    "Password is too long. Use 72 characters or fewer. Accented letters and symbols count as more than one.",
  invalid_control_chars: "Password cannot contain control characters.",
  contains_email_local_part:
    "Password must not contain your email address or local part.",
  contains_username: "Password must not contain your username.",
  common_password:
    "Password is too common. Choose a less predictable passphrase.",
  must_differ_from_current:
    "New password must be different from your current password.",
};

/** Turns a `weak_password` reason code from the API into a sentence. */
export function formatPasswordReason(code: string): string {
  return REASON_LABELS[code] ?? code;
}
