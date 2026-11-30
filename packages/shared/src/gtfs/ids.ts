export interface TripIdParts {
  serviceId: string;
  trainNumber: string;
  line: string;
}

const TRIP_ID = /^(\d{2}\d{2}[A-Z])(\d{5})([A-Z0-9a-z]+)$/;
const RODALIES_PREFIX = '51';

export function isRodalies(tripId: string): boolean {
  return tripId.trim().startsWith(RODALIES_PREFIX);
}

export function parseTripId(tripId: string): TripIdParts {
  const match = TRIP_ID.exec(tripId.trim());
  if (!match) {
    throw new Error(`Unrecognised trip id: "${tripId}"`);
  }
  const [, serviceId, trainNumber, line] = match as unknown as [string, string, string, string];
  return { serviceId, trainNumber, line };
}
