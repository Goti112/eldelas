export const TIME_ZONE = 'Europe/Madrid';

export function parseGtfsTime(hms: string): number {
  const parts = hms.trim().split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`Unrecognised GTFS time: "${hms}"`);
  }
  const [h, m, s] = parts as [number, number, number];
  return h * 3600 + m * 60 + s;
}

export function serviceInstant(serviceDate: string, seconds: number): Date {
  const instant = Temporal.PlainDate.from(serviceDate)
    .toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '12:00' })
    .subtract({ hours: 12 })
    .add({ seconds });
  return new Date(instant.epochMilliseconds);
}

export function localDate(instant: Date, offsetDays = 0): string {
  return Temporal.Instant.fromEpochMilliseconds(instant.getTime())
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate()
    .add({ days: offsetDays })
    .toString();
}
