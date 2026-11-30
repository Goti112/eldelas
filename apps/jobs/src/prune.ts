import { collectorRuns, rtObservations, scheduledTrips, stopArrivals, type Db } from '@eldelas/db';
import { localDate } from '@eldelas/shared';
import { lt } from 'drizzle-orm';

export const RETENTION = {
  scheduleDays: 3,
  observationDays: 14,
  arrivalDays: 30,
  collectorRunDays: 30,
};

const DAY_MS = 86_400_000;
const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

export async function prune(db: Db, now: Date): Promise<Record<string, number>> {
  const schedule = await db
    .delete(scheduledTrips)
    .where(lt(scheduledTrips.serviceDate, localDate(now, -RETENTION.scheduleDays)))
    .returning({ id: scheduledTrips.tripId });
  const observations = await db
    .delete(rtObservations)
    .where(lt(rtObservations.observedAt, daysBefore(now, RETENTION.observationDays)))
    .returning({ id: rtObservations.id });
  const arrivals = await db
    .delete(stopArrivals)
    .where(lt(stopArrivals.serviceDate, localDate(now, -RETENTION.arrivalDays)))
    .returning({ id: stopArrivals.tripId });
  const runs = await db
    .delete(collectorRuns)
    .where(lt(collectorRuns.startedAt, daysBefore(now, RETENTION.collectorRunDays)))
    .returning({ id: collectorRuns.id });
  return {
    scheduled_trips: schedule.length,
    rt_observations: observations.length,
    stop_arrivals: arrivals.length,
    collector_runs: runs.length,
  };
}
