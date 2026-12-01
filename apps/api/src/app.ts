import type { Db } from '@eldelas/db';
import { localDate } from '@eldelas/shared';
import {
  ErrorSchema,
  JourneySchema,
  LineDetailSchema,
  LineListSchema,
  StationDetailSchema,
  StationListSchema,
  type JourneyOption,
} from '@eldelas/shared/api';
import { onTimeShare, recommend, reliability } from '@eldelas/shared/stats';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  WINDOW_DAYS,
  departures,
  directTrains,
  getStation,
  history,
  lineHistory,
  lineStations,
  lineTrips,
  listLines,
  listStations,
  liveAt,
  liveTrips,
} from './queries.ts';
import { clock, parseClock, routeName, secondsOfDay } from './time.ts';

export interface AppOptions {
  db: Db;
  /** Injectable clock, for tests. */
  now?: () => Date;
  logger?: boolean;
}

const DateParam = z.iso
  .date()
  .optional()
  .describe('Service date, YYYY-MM-DD. Defaults to today in Barcelona.');
const ClockParam = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');
const JOURNEY_OPTIONS = 6;
const STATION_DEPARTURES = 30;

const cache = (seconds: number) =>
  `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=${seconds}`;

export async function buildApp({
  db,
  now = () => new Date(),
  logger = false,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'El de las 8:04 API',
        description:
          'How reliable each Rodalies de Catalunya train is, from its real delay history.',
        version: '1.0.0',
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  const today = () => localDate(now());

  app.get('/health', { schema: { hide: true } }, async () => ({ ok: true }));

  app.get(
    '/stations',
    {
      schema: {
        summary: 'All stations and the lines that stop there',
        querystring: z.object({ date: DateParam }),
        response: { 200: StationListSchema },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', cache(3600));
      return { stations: await listStations(db, req.query.date ?? today()) };
    },
  );

  app.get(
    '/stations/:id',
    {
      schema: {
        summary: 'Upcoming departures from a station, with how reliable each train is there',
        params: z.object({ id: z.string() }),
        querystring: z.object({
          date: DateParam,
          from: ClockParam.optional().describe('Show departures from this time. Defaults to now.'),
        }),
        response: { 200: StationDetailSchema, 404: ErrorSchema },
      },
    },
    async (req, reply) => {
      const date = req.query.date ?? today();
      const isToday = date === today();
      const station = await getStation(db, date, req.params.id);
      if (!station) return reply.code(404).send({ error: 'Unknown station' });

      const fromS = req.query.from
        ? parseClock(req.query.from)
        : isToday
          ? Math.max(0, secondsOfDay(now()) - 120)
          : 0;
      const rows = await departures(db, date, station.id, fromS, STATION_DEPARTURES);
      const numbers = rows.map((r) => r.train_number);
      const [hist, live] = await Promise.all([
        history(db, date, numbers, station.id),
        isToday
          ? liveTrips(
              db,
              date,
              rows.map((r) => r.trip_id),
            )
          : Promise.resolve(null),
      ]);

      reply.header('cache-control', cache(30));
      return {
        ...station,
        date,
        windowDays: WINDOW_DAYS,
        departures: rows.map((r) => ({
          trainNumber: r.train_number,
          line: r.line,
          color: r.color,
          time: clock(r.departure_s),
          destination: r.destination,
          history: reliability(hist.get(r.train_number) ?? []),
          live: live
            ? liveAt(live.get(r.trip_id), station.id, r.departure_s, secondsOfDay(now()))
            : null,
        })),
      };
    },
  );

  app.get(
    '/journeys',
    {
      schema: {
        summary: 'Which direct train to take to arrive on time',
        querystring: z.object({
          from: z.string().describe('Origin stop id'),
          to: z.string().describe('Destination stop id'),
          arriveBy: ClockParam.describe('Time you need to be at the destination, HH:MM'),
          date: DateParam,
        }),
        response: { 200: JourneySchema, 404: ErrorSchema },
      },
    },
    async (req, reply) => {
      const { from, to, arriveBy } = req.query;
      const date = req.query.date ?? today();
      const [origin, destination] = await Promise.all([
        getStation(db, date, from),
        getStation(db, date, to),
      ]);
      if (!origin || !destination) return reply.code(404).send({ error: 'Unknown station' });

      const deadlineS = parseClock(arriveBy);
      const rows = (await directTrains(db, date, from, to, deadlineS, JOURNEY_OPTIONS)).reverse();
      const [hist, live] = await Promise.all([
        history(
          db,
          date,
          rows.map((r) => r.train_number),
          to,
        ),
        date === today()
          ? liveTrips(
              db,
              date,
              rows.map((r) => r.trip_id),
            )
          : Promise.resolve(null),
      ]);

      const options: JourneyOption[] = rows.map((r) => {
        const samples = hist.get(r.train_number) ?? [];
        return {
          trainNumber: r.train_number,
          line: r.line,
          color: r.color,
          departure: clock(r.departure_s),
          arrival: clock(r.arrival_s),
          minutes: Math.round((r.arrival_s - r.departure_s) / 60),
          onTimeShare: onTimeShare(r.arrival_s, deadlineS, samples),
          history: reliability(samples),
          live: live ? liveAt(live.get(r.trip_id), to, r.departure_s, secondsOfDay(now())) : null,
        };
      });
      const pick = recommend(
        rows.map((r) => ({
          key: r.train_number,
          arrivalS: r.arrival_s,
          samples: hist.get(r.train_number) ?? [],
        })),
        deadlineS,
      );

      reply.header('cache-control', cache(30));
      return {
        from: origin,
        to: destination,
        date,
        arriveBy,
        windowDays: WINDOW_DAYS,
        options,
        recommendation: pick
          ? { trainNumber: pick.key, reason: pick.reason, onTimeShare: pick.onTimeShare }
          : null,
      };
    },
  );

  app.get(
    '/lines',
    {
      schema: {
        summary: 'Every line with its punctuality at the last stop',
        querystring: z.object({ date: DateParam }),
        response: { 200: LineListSchema },
      },
    },
    async (req, reply) => {
      const date = req.query.date ?? today();
      const [lines, hist] = await Promise.all([listLines(db, date), lineHistory(db, date)]);
      reply.header('cache-control', cache(600));
      return {
        windowDays: WINDOW_DAYS,
        lines: lines.map((l) => ({
          line: l.line,
          color: l.color,
          name: routeName(l.name ?? l.line),
          trainsToday: l.trains_today,
          history: reliability(hist.get(l.line) ?? []),
        })),
      };
    },
  );

  app.get(
    '/lines/:line',
    {
      schema: {
        summary: "A line's stations and today's trains, with how reliable each train is",
        params: z.object({ line: z.string() }),
        querystring: z.object({ date: DateParam }),
        response: { 200: LineDetailSchema, 404: ErrorSchema },
      },
    },
    async (req, reply) => {
      const date = req.query.date ?? today();
      const lines = await listLines(db, date);
      const info = lines.find((l) => l.line.toLowerCase() === req.params.line.toLowerCase());
      if (!info) return reply.code(404).send({ error: 'Unknown line' });

      const [trips, stations, lineHist] = await Promise.all([
        lineTrips(db, date, info.line),
        lineStations(db, date, info.line),
        lineHistory(db, date),
      ]);
      const [hist, live] = await Promise.all([
        history(
          db,
          date,
          trips.map((t) => t.train_number),
          null,
        ),
        date === today()
          ? liveTrips(
              db,
              date,
              trips.map((t) => t.trip_id),
            )
          : Promise.resolve(null),
      ]);

      reply.header('cache-control', cache(60));
      return {
        line: info.line,
        color: info.color,
        name: routeName(info.name ?? info.line),
        trainsToday: info.trains_today,
        history: reliability(lineHist.get(info.line) ?? []),
        windowDays: WINDOW_DAYS,
        date,
        stations,
        trains: trips.map((t) => ({
          trainNumber: t.train_number,
          origin: t.origin,
          destination: t.destination,
          departure: clock(t.departure_s),
          arrival: clock(t.arrival_s),
          history: reliability(hist.get(t.train_number) ?? []),
          live: live
            ? liveAt(live.get(t.trip_id), t.destination_id, t.departure_s, secondsOfDay(now()))
            : null,
        })),
      };
    },
  );

  return app;
}
