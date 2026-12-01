import Link from 'next/link';

export default function NotFound() {
  return (
    <>
      <h1 className="mb-2 text-2xl font-bold">No lo encontramos</h1>
      <Link href="/" className="underline">
        Volver al inicio
      </Link>
    </>
  );
}
