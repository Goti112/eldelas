const API_URL = process.env.API_URL ?? 'http://localhost:3001';

/** GET from apps/api. Null on 404; throws on anything else that is not OK. */
export async function api<T>(path: string, revalidate = 60): Promise<T | null> {
  const res = await fetch(`${API_URL}${path}`, { next: { revalidate } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} on ${path}`);
  return (await res.json()) as T;
}
