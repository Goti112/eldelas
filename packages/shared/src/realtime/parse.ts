import { z } from 'zod';
import { isRodalies } from '../gtfs/ids.ts';

export type TripStatus = 'SCHEDULED' | 'CANCELED' | 'ADDED';

export interface RtTrip {
  tripId: string;
  nextStopId: string | null;
  delayS: number | null;
  status: TripStatus;
}

export class FeedFormatError extends Error {
  override name = 'FeedFormatError';
}

const StopTimeUpdate = z.object({
  stopId: z.string().optional(),
  arrival: z.object({ delay: z.number().optional() }).optional(),
});

const Entity = z.object({
  tripUpdate: z
    .object({
      trip: z.object({
        tripId: z.string(),
        scheduleRelationship: z.string().optional(),
      }),
      stopTimeUpdate: z.array(StopTimeUpdate).optional(),
      delay: z.number().optional(),
    })
    .optional(),
});

const Feed = z.object({
  header: z.object({ timestamp: z.union([z.string(), z.number()]) }),
  entity: z.array(Entity).optional(),
});

function toStatus(relationship: string | undefined): TripStatus {
  if (relationship === 'CANCELED' || relationship === 'DELETED') return 'CANCELED';
  if (relationship === 'ADDED') return 'ADDED';
  return 'SCHEDULED';
}

export function parseTripUpdates(json: unknown): { feedTimestamp: number; trips: RtTrip[] } {
  const parsed = Feed.safeParse(json);
  if (!parsed.success) {
    throw new FeedFormatError(`Unexpected trip updates feed: ${parsed.error.message}`);
  }
  const feedTimestamp = Number(parsed.data.header.timestamp);
  if (!Number.isFinite(feedTimestamp)) {
    throw new FeedFormatError(`Invalid feed timestamp: ${parsed.data.header.timestamp}`);
  }

  const trips: RtTrip[] = [];
  for (const { tripUpdate } of parsed.data.entity ?? []) {
    if (!tripUpdate) continue;
    const tripId = tripUpdate.trip.tripId.trim();
    if (!isRodalies(tripId)) continue;
    const next = tripUpdate.stopTimeUpdate?.[0];
    trips.push({
      tripId,
      nextStopId: next?.stopId?.trim() || null,
      delayS: tripUpdate.delay ?? next?.arrival?.delay ?? null,
      status: toStatus(tripUpdate.trip.scheduleRelationship),
    });
  }
  return { feedTimestamp, trips };
}
