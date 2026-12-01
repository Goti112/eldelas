import type { StationDetail } from '@eldelas/shared/api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LineBadge, LiveBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { delay, onTime, pct } from '@/lib/format';

export const dynamic = 'force-dynamic';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const data = await api<StationDetail>(`/stations/${encodeURIComponent(id)}`, 30);
  return { title: data ? `Salidas de ${data.name}` : 'Estación' };
}

export default async function StationPage({ params }: { params: Params }) {
  const { id } = await params;
  const data = await api<StationDetail>(`/stations/${encodeURIComponent(id)}`, 30);
  if (!data) notFound();

  return (
    <>
      <h1 className="text-2xl font-bold">{data.name}</h1>
      <div className="mt-2 mb-6 flex flex-wrap gap-1">
        {data.lines.map((l) => (
          <Link key={l.line} href={`/lineas/${l.line}`}>
            <LineBadge line={l.line} color={l.color} />
          </Link>
        ))}
      </div>

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
        Próximas salidas
      </h2>
      {data.departures.length === 0 ? (
        <p className="text-muted">No quedan salidas hoy.</p>
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
          {data.departures.map((d) => {
            const s = onTime(d.history);
            return (
              <li key={d.trainNumber} className="flex items-center gap-3 px-4 py-3">
                <span className="w-14 font-mono text-lg font-semibold tabular">{d.time}</span>
                <span className="flex-1">
                  <span className="flex items-center gap-2">
                    <LineBadge line={d.line} color={d.color} />
                    <span className="text-sm">{d.destination}</span>
                  </span>
                  <span className="block text-xs text-muted tabular">
                    {d.history.days
                      ? `${pct(s)} a tiempo aquí · medio ${delay(d.history.avgDelayS)}`
                      : 'sin historial'}
                  </span>
                </span>
                <LiveBadge live={d.live} />
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-6 text-sm text-muted">
        Retraso de cada tren en esta estación, últimos {data.windowDays} días.
      </p>
    </>
  );
}
