import type { MetadataRoute } from 'next';

/**
 * The file that turns "a tab in Safari" into "an app on the Home Screen".
 *
 * On an iPhone, web push is only offered to an app that has been installed this
 * way: a tab in the browser is never asked. iOS reads this manifest at
 * installation, so the installed Exposing stands alone without Safari's chrome
 * and its worker is allowed to ask for and hold the notification right.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Exposing',
    short_name: 'Exposing',
    description: 'See it. Share it. Exposing. Photos, clips and stories from your corner of the world.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#101114',
    theme_color: '#101114',
    icons: [
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/exposing-icon.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
