const DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Formats a moment as the YYYY-MM-DD date in Asia/Kolkata, the date the server uses. */
export function toInstitutionDate(value: Date): string {
  const parts = DATE_FORMAT.formatToParts(value);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function institutionToday(): string {
  return toInstitutionDate(new Date());
}
