import type { Metadata, Viewport } from 'next';
import { readTheme } from '@/lib/admin/themeStore';
import './admin.css';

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
export async function generateViewport(): Promise<Viewport> {
  const theme = await readTheme();
  // The strip around the phone's clock, the same as the page's header.
  const [light, dark] = ['#ffffff', '#17212D'];
  return {
    themeColor: theme === 'auto'
      ? [{ media: '(prefers-color-scheme: light)', color: light }, { media: '(prefers-color-scheme: dark)', color: dark }]
      : theme === 'dark' ? dark : light,
    width: 'device-width', initialScale: 1, viewportFit: 'cover',
  };
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div data-theme={await readTheme()} className="contents">{children}</div>;
}
