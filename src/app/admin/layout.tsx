import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  // Replaces the site's icons as a whole: its manifest there makes a home screen shortcut open the public home page.
  icons: {
    icon: [
      { url: '/favicon/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: { url: '/favicon/apple-touch-icon.png' },
  },
  // The site's preview card names the home page too.
  openGraph: null,
  twitter: null,
  manifest: '/favicon/admin.webmanifest',
  other: { 'apple-mobile-web-app-title': 'Чаты Handlyr' },
};

// "cover" gives the bottom inset for the iPhone's home bar.
export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
