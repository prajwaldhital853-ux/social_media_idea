import type { Metadata, Viewport } from 'next'
import './globals.css'
import { AppProvider } from '@/lib/AppContext'
import ViewportSync from '@/components/ViewportSync'
import WelcomeCard from '@/components/WelcomeCard'
import BootSplash from '@/components/BootSplash'
import { SITE_URL } from '@/lib/og'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Exposing',
  description: 'See it. Share it. Exposing. Photos, clips and stories from your corner of the world.',
  icons: {
    icon: [{ url: '/exposing-icon.png', sizes: '512x512', type: 'image/png' }],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  // The installed Home Screen app, which is the only shape iOS offers web push
  // to. Without these lines an add-to-Home-Screen stays a bookmark with a
  // browser around it, and the permission bubble is never drawn.
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'Exposing' },
  openGraph: {
    siteName: 'Exposing',
    type: 'website',
    url: SITE_URL,
    title: 'Exposing',
    description: 'Photos, clips and stories from your corner of the world.',
    images: [{ url: `${SITE_URL}/exposing-icon.png` }],
  },
  twitter: { card: 'summary_large_image', title: 'Exposing', description: 'See it. Share it. Exposing.', images: ['/exposing-icon.png'] },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
}

/**
 * Who is speaking, on every page at once.
 *
 * A search engine and an answer model both have to decide what a site *is* before they will
 * quote it, and the page titles alone do not say: they name a person's post. This block
 * settles the publisher, the country the service runs in and the address a complaint goes to
 * in the one form both of them parse. The per-page cards in lib/og.ts stay in charge of
 * everything below it, which is why nothing here repeats a single post.
 */
const IDENTITY = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Exposing',
      url: SITE_URL,
      logo: `${SITE_URL}/exposing-icon.png`,
      description: 'A photo and video sharing site for Nepal, where members post photos, clips and reels, sell in a marketplace and message each other.',
      areaServed: { '@type': 'Country', name: 'Nepal' },
      contactPoint: [{
        '@type': 'ContactPoint',
        contactType: 'customer service',
        email: 'complaints@exposing.online',
        availableLanguage: ['English', 'Nepali'],
      }],
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: SITE_URL,
      name: 'Exposing',
      inLanguage: ['en', 'ne'],
      publisher: { '@id': `${SITE_URL}/#organization` },
    },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('exposing-theme');if(t!=='dark'&&t!=='light'){t=window.matchMedia('(min-width:1024px)').matches?'dark':'light'}document.documentElement.setAttribute('data-theme',t)}catch(e){}`
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(IDENTITY) }}
        />
      </head>
      <body>
        <AppProvider>
          <ViewportSync />
          {children}
          <WelcomeCard />
          <BootSplash />
        </AppProvider>
      </body>
    </html>
  )
}
