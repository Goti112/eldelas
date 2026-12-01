import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'El de las 8:04', template: '%s · El de las 8:04' },
  description:
    '¿Qué tren de Rodalies cojo hoy para llegar a tiempo? Fiabilidad real de cada tren, calculada con su historial de retrasos.',
  applicationName: 'El de las 8:04',
};

export const viewport: Viewport = { themeColor: '#1f4e79', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-dvh font-sans antialiased">
        <header className="border-b border-line">
          <nav className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
            <Link href="/" className="font-mono text-lg font-bold tracking-tight">
              El de las <span className="text-accent">8:04</span>
            </Link>
            <Link href="/lineas" className="text-sm font-medium text-muted hover:text-ink">
              Líneas
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-2xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-2xl px-4 pb-10 text-xs leading-relaxed text-muted">
          Proyecto independiente, sin relación con Renfe, Adif ni Rodalies de Catalunya. Datos de
          horarios y tiempo real: Renfe Operadora, bajo licencia{' '}
          <a className="underline" href="https://creativecommons.org/licenses/by/4.0/deed.es">
            CC BY 4.0
          </a>
          . Un tren cuenta como «tarde» si llega más de 5 minutos después de su hora.
        </footer>
      </body>
    </html>
  );
}
