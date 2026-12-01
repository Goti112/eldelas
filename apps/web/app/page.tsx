import type { StationList } from '@eldelas/shared/api';
import { JourneyForm } from '@/components/JourneyForm';
import { SavedTrips } from '@/components/SavedTrips';
import { api } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const data = await api<StationList>('/stations', 3600);
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">¿Qué tren cojo hoy?</h1>
      <p className="mb-6 text-muted">
        Te decimos qué tren de Rodalies te deja a tiempo de verdad, según lo que ha pasado con cada
        tren los últimos días.
      </p>
      <SavedTrips />
      <JourneyForm stations={data?.stations ?? []} />
    </>
  );
}
