import type { Station } from '@eldelas/shared/api';

interface Props {
  stations: Station[];
  from?: string;
  to?: string;
  arriveBy?: string;
}

/** Plain GET form: works without JavaScript and every result has its own URL. */
export function JourneyForm({ stations, from, to, arriveBy = '09:00' }: Props) {
  const options = stations
    .filter((s) => s.lines.length > 0)
    .map((s) => (
      <option key={s.id} value={s.id}>
        {s.name}
      </option>
    ));
  const field = 'mt-1 block w-full rounded-xl border border-line bg-card px-3 py-3 text-base';
  return (
    <form action="/trayecto" className="space-y-3">
      <label className="block text-sm font-medium">
        Desde
        <select name="from" defaultValue={from ?? ''} required className={field}>
          <option value="" disabled>
            Estación de origen
          </option>
          {options}
        </select>
      </label>
      <label className="block text-sm font-medium">
        Hasta
        <select name="to" defaultValue={to ?? ''} required className={field}>
          <option value="" disabled>
            Estación de destino
          </option>
          {options}
        </select>
      </label>
      <label className="block text-sm font-medium">
        Tengo que llegar antes de las
        <input
          type="time"
          name="llegada"
          defaultValue={arriveBy}
          required
          className={`${field} tabular`}
        />
      </label>
      <button className="w-full rounded-xl bg-accent px-4 py-3 font-semibold text-white">
        ¿Qué tren cojo?
      </button>
    </form>
  );
}
