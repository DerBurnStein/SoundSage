import type { MetadataRoute } from 'next';

const SITE_URL = process.env.NEXTAUTH_URL ?? 'https://soundsage.dev';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // Everything below is either personal or only meaningful to a
        // signed-in browser; none of it should be crawled.
        disallow: ['/api/', '/auth/', '/demo/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
