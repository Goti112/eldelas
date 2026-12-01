import type { Journey, StationList } from '@eldelas/shared/api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { JourneyForm } from '@/components/JourneyForm';
import { SaveTripButton } from '@/components/SavedTrips';
import { Card, LineBadge, LiveBadge, ReliabilityLine } from '@/components/ui';
import { api } from '@/lib/api';
import { MIN_DAYS, days, pct, tone } from '@/lib/format';

export const dynamic = 'force-dynamic';

type Search = Promise<{ from?: string; to?: string; llegada?: string }>;

export const metadata: Metadata = { title: 'Mi trayecto' };

export default async function JourneyPage({ searchParams }: { searchParams: Search }) {
  const { from, to, llegada } = await searchParams;
  const stations = (await api<StationList>('/stations', 3600))?.stations ?? [];
  const valid = from && to && llegada && /^\d{2}:\d{2}$/.test(llegada);

  if (!valid || from === to) {
    return (
      <>
        <h1 className="mb-4 text-2xl font-bold">Mi trayecto</h1>
        {from && from === to && (
          <p className="mb-4 text-bad">El origen y el destino son la misma estación.</p>
        )}
        <JourneyForm stations={stations} from={from} to={to} arriveBy={llegada} />
      </>
    );
  }

  const params = new URLSearchParams({ from, to, arriveBy: llegada });
  const journey = await api<Journey>(`/journeys?${params}`, 30);
  if (!journey) {
    return <p>No encontramos esas estaciones.</p>;
  }

  const pick = journey.recommendation;
  const picked = journey.options.find((o) => o.trainNumber === pick?.trainNumber);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {journey.from.name} → {journey.to.name}
          </h1>
          <p className="text-muted tabular">Llegar antes de las {journey.arriveBy} · hoy</p>
        </div>
        <SaveTripButton
          trip={{
            from,
            to,
            arriveBy: llegada,
            fromName: journey.from.name,
            toName: journey.to.name,
          }}
        />
      </div>

      {journey.options.length === 0 ? (
        <Card>
          <p className="font-medium">No hay trenes directos que lleguen a esa hora.</p>
          <p className="mt-1 text-sm text-muted">
            Prueba con una hora más tarde. Por ahora solo calculamos trayectos sin transbordo.
          </p>
        </Card>
      ) : picked && pick ? (
        <Card className="mb-6 border-accent bg-accent text-white">
          <p className="text-sm uppercase tracking-wide opacity-80">
            {pick.reason === 'reliable' ? 'Te recomendamos' : 'Ninguno es muy fiable. El mejor es'}
          </p>
          <p className="my-1 font-mono text-4xl font-bold tabular">el de las {picked.departure}</p>
          <p className="tabular">
            Llega a las {picked.arrival}. Ha llegado a tiempo para tu hora {pct(pick.onTimeShare)}{' '}
            de los días ({days(picked.history.days)} de datos).
          </p>
          {picked.live && (
            <p className="mt-2">
              <LiveBadge live={picked.live} />
            </p>
          )}
        </Card>
      ) : (
        <Card className="mb-6">
          <p className="font-medium">Aún no hay suficiente historial para recomendar un tren.</p>
          <p className="mt-1 text-sm text-muted">
            Necesitamos al menos {MIN_DAYS} días de datos de cada tren. Mientras tanto, aquí tienes
            los horarios y cómo van hoy.
          </p>
        </Card>
      )}

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
        Trenes que te sirven
      </h2>
      <ul className="space-y-2">
        {journey.options
          .slice()
          .reverse()
          .map((o) => (
            <li key={o.trainNumber}>
              <Card className={o.trainNumber === pick?.trainNumber ? 'ring-2 ring-accent' : ''}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-lg font-semibold tabular">
                    {o.departure} → {o.arrival}
                    <span className="ml-2 font-sans text-sm font-normal text-muted">
                      {o.minutes} min
                    </span>
                  </p>
                  <LineBadge line={o.line} color={o.color} />
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm tabular">
                    A tiempo para tu hora:{' '}
                    <span className={`font-semibold ${tone(o.onTimeShare)}`}>
                      {pct(o.onTimeShare)}
                    </span>
                  </p>
                  <LiveBadge live={o.live} />
                </div>
                <ReliabilityLine r={o.history} />
                <p className="mt-1 text-xs text-muted">Tren {o.trainNumber}</p>
              </Card>
            </li>
          ))}
      </ul>
      <p className="mt-6 text-sm text-muted">
        Estadísticas de los últimos {journey.windowDays} días, retraso en tu estación de destino.{' '}
        <Link className="underline" href={`/estaciones/${from}`}>
          Ver salidas de {journey.from.name}
        </Link>
      </p>
    </>
  );
}
