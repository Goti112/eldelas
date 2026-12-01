import type { LineDetail } from '@eldelas/shared/api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Card, LineBadge, LiveBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { delay, onTime, pct, tone } from '@/lib/format';

export const dynamic = 'force-dynamic';

type Params = Promise<{ line: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { line } = await params;
  return { title: `Puntualidad de la ${decodeURIComponent(line).toUpperCase()}` };
}

export default async function LinePage({ params }: { params: Params }) {
  const { line } = await params;
  const data = await api<LineDetail>(`/lines/${encodeURIComponent(line)}`, 60);
  if (!data) notFound();
  const share = onTime(data.history);

  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <LineBadge line={data.line} color={data.color} />
        <h1 className="text-xl font-bold">{data.name}</h1>
      </div>
      <Card className="mb-6">
        <p className="text-sm text-muted">Llegan a tiempo a su destino</p>
        <p className={`font-mono text-4xl font-bold tabular ${tone(share)}`}>{pct(share)}</p>
        <p className="text-sm text-muted tabular">
          Últimos {data.windowDays} días · {data.history.days} trenes con datos ·{' '}
          {data.history.canceled} cancelados
        </p>
      </Card>

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
        Trenes de hoy
      </h2>
      <ul className="mb-8 divide-y divide-line rounded-2xl border border-line bg-card">
        {data.trains.map((t) => {
          const s = onTime(t.history);
          return (
            <li key={t.trainNumber} className="px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono font-semibold tabular">
                  {t.departure} → {t.arrival}
                </p>
                <span className={`text-sm font-semibold tabular ${tone(s)}`}>
                  {t.history.days ? `${pct(s)} a tiempo` : 'sin historial'}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                <span>
                  {t.origin} → {t.destination} · tren {t.trainNumber}
                  {t.history.avgDelayS !== null && ` · medio ${delay(t.history.avgDelayS)}`}
                </span>
                <LiveBadge live={t.live} />
              </div>
            </li>
          );
        })}
      </ul>

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Estaciones</h2>
      <ol
        className="space-y-1 border-l-4 pl-4"
        style={{ borderColor: data.color ? `#${data.color}` : '#555' }}
      >
        {data.stations.map((s) => (
          <li key={s.id}>
            <Link className="hover:underline" href={`/estaciones/${s.id}`}>
              {s.name}
            </Link>
          </li>
        ))}
      </ol>
    </>
  );
}
