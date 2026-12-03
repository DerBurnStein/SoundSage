import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SoundSage — a listening almanac',
    short_name: 'SoundSage',
    description:
      'A personal listening almanac for Spotify: your plays, patterns and favourites, kept day by day.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f0e8d6',
    theme_color: '#c1272d',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
}
