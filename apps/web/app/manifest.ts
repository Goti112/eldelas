import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'El de las 8:04',
    short_name: '8:04',
    description: '¿Qué tren de Rodalies cojo hoy para llegar a tiempo?',
    start_url: '/',
    display: 'standalone',
    background_color: '#f6f3ec',
    theme_color: '#1f4e79',
    lang: 'es',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
