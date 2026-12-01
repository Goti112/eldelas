import type { LineList } from '@eldelas/shared/api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LineBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { onTime, pct, tone } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Puntualidad por línea',
  description: 'Qué porcentaje de trenes de cada línea de Rodalies llega a tiempo a su destino.',
};

export default async function LinesPage() {
  const data = await api<LineList>('/lines', 600);
  const lines = data?.lines ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Puntualidad por línea</h1>
      <p className="mb-6 text-muted">
        Trenes que llegaron a su última parada con menos de 5 minutos de retraso, últimos{' '}
        {data?.windowDays ?? 30} días.
      </p>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {lines.map((l) => {
          const share = onTime(l.history);
          return (
            <li key={l.line}>
              <Link href={`/lineas/${l.line}`} className="flex items-center gap-3 px-4 py-3">
                <LineBadge line={l.line} color={l.color} />
                <span className="flex-1 text-sm">
                  {l.name}
                  <span className="block text-xs text-muted">
                    {l.trainsToday} trenes hoy · {l.history.days} viajes con datos
                  </span>
                </span>
                <span className={`font-semibold tabular ${tone(share)}`}>{pct(share)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
