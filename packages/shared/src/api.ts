import { z } from 'zod';

/** Response shapes of apps/api, shared with apps/web. Times are local "HH:MM" strings. */

export const ReliabilitySchema = z.object({
  days: z.number().int(),
  canceled: z.number().int(),
  late: z.number().int(),
  lateShare: z.number().nullable(),
  avgDelayS: z.number().int().nullable(),
  p50DelayS: z.number().int().nullable(),
  p90DelayS: z.number().int().nullable(),
});

export const LiveSchema = z.object({
  state: z.enum(['scheduled', 'running', 'arrived', 'canceled']),
  delayS: z.number().int().nullable(),
});

export const LineRefSchema = z.object({
  line: z.string(),
  color: z.string().nullable(),
});

export const StationSchema = z.object({
  id: z.string(),
  name: z.string(),
  lines: z.array(LineRefSchema),
});

export const StationListSchema = z.object({ stations: z.array(StationSchema) });

export const JourneyOptionSchema = z.object({
  trainNumber: z.string(),
  line: z.string(),
  color: z.string().nullable(),
  departure: z.string(),
  arrival: z.string(),
  minutes: z.number().int(),
  onTimeShare: z.number().nullable(),
  history: ReliabilitySchema,
  live: LiveSchema.nullable(),
});

export const JourneySchema = z.object({
  from: StationSchema,
  to: StationSchema,
  date: z.string(),
  arriveBy: z.string(),
  windowDays: z.number().int(),
  options: z.array(JourneyOptionSchema),
  recommendation: z
    .object({
      trainNumber: z.string(),
      reason: z.enum(['reliable', 'best_available']),
      onTimeShare: z.number(),
    })
    .nullable(),
});

export const LineSummarySchema = z.object({
  line: z.string(),
  color: z.string().nullable(),
  name: z.string(),
  trainsToday: z.number().int(),
  history: ReliabilitySchema,
});

export const LineListSchema = z.object({
  windowDays: z.number().int(),
  lines: z.array(LineSummarySchema),
});

export const LineTrainSchema = z.object({
  trainNumber: z.string(),
  origin: z.string(),
  destination: z.string(),
  departure: z.string(),
  arrival: z.string(),
  history: ReliabilitySchema,
  live: LiveSchema.nullable(),
});

export const LineDetailSchema = LineSummarySchema.extend({
  windowDays: z.number().int(),
  date: z.string(),
  stations: z.array(z.object({ id: z.string(), name: z.string() })),
  trains: z.array(LineTrainSchema),
});

export const StationDepartureSchema = z.object({
  trainNumber: z.string(),
  line: z.string(),
  color: z.string().nullable(),
  time: z.string(),
  destination: z.string(),
  history: ReliabilitySchema,
  live: LiveSchema.nullable(),
});

export const StationDetailSchema = StationSchema.extend({
  windowDays: z.number().int(),
  date: z.string(),
  departures: z.array(StationDepartureSchema),
});

export const ErrorSchema = z.object({ error: z.string() });

export type Reliability = z.infer<typeof ReliabilitySchema>;
export type Live = z.infer<typeof LiveSchema>;
export type Station = z.infer<typeof StationSchema>;
export type StationList = z.infer<typeof StationListSchema>;
export type JourneyOption = z.infer<typeof JourneyOptionSchema>;
export type Journey = z.infer<typeof JourneySchema>;
export type LineSummary = z.infer<typeof LineSummarySchema>;
export type LineList = z.infer<typeof LineListSchema>;
export type LineTrain = z.infer<typeof LineTrainSchema>;
export type LineDetail = z.infer<typeof LineDetailSchema>;
export type StationDeparture = z.infer<typeof StationDepartureSchema>;
export type StationDetail = z.infer<typeof StationDetailSchema>;
