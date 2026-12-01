'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

export interface SavedTrip {
  from: string;
  to: string;
  arriveBy: string;
  fromName: string;
  toName: string;
}

const KEY = 'eldelas:trips';

function load(): SavedTrip[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedTrip[];
  } catch {
    return [];
  }
}

const same = (a: SavedTrip, b: SavedTrip) =>
  a.from === b.from && a.to === b.to && a.arriveBy === b.arriveBy;
const href = (t: SavedTrip) => `/trayecto?from=${t.from}&to=${t.to}&llegada=${t.arriveBy}`;

/** The user's saved journeys, kept on this device. */
export function SavedTrips() {
  const [trips, setTrips] = useState<SavedTrip[]>([]);
  useEffect(() => setTrips(load()), []);
  if (trips.length === 0) return null;

  const remove = (trip: SavedTrip) => {
    const next = load().filter((t) => !same(t, trip));
    localStorage.setItem(KEY, JSON.stringify(next));
    setTrips(next);
  };

  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
        Mis trayectos
      </h2>
      <ul className="space-y-2">
        {trips.map((t) => (
          <li
            key={href(t)}
            className="flex items-center gap-2 rounded-2xl border border-line bg-card"
          >
            <Link href={href(t)} className="flex-1 px-4 py-3">
              <span className="font-medium">
                {t.fromName} → {t.toName}
              </span>
              <span className="block text-sm text-muted tabular">
                llegar antes de las {t.arriveBy}
              </span>
            </Link>
            <button
              onClick={() => remove(t)}
              className="px-4 py-3 text-muted hover:text-bad"
              aria-label={`Quitar ${t.fromName} → ${t.toName}`}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Saves the journey being shown. */
export function SaveTripButton({ trip }: { trip: SavedTrip }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(load().some((t) => same(t, trip))), [trip]);
  const toggle = () => {
    const rest = load().filter((t) => !same(t, trip));
    const next = saved ? rest : [...rest, trip];
    localStorage.setItem(KEY, JSON.stringify(next));
    setSaved(!saved);
  };
  return (
    <button
      onClick={toggle}
      className={`rounded-full border px-3 py-1 text-sm font-medium ${saved ? 'border-accent bg-accent text-white' : 'border-line bg-card'}`}
    >
      {saved ? '★ Guardado' : '☆ Guardar trayecto'}
    </button>
  );
}
