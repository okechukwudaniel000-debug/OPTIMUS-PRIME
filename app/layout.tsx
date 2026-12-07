import type { Metadata } from 'next';
import { Chakra_Petch, Orbitron, Share_Tech_Mono } from 'next/font/google';
import './globals.css';

const orbitron = Orbitron({
  subsets: ['latin'],
  weight: ['700', '800', '900'],
  variable: '--font-orbitron',
  display: 'swap',
});

const chakraPetch = Chakra_Petch({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-chakra-petch',
  display: 'swap',
});

const shareTechMono = Share_Tech_Mono({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-share-tech-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'OPTIMUS PRIME — STAGE 01 AUTOBOT HANGAR',
  description:
    'Interactive 3D mechanical transformation showcase featuring Optimus Prime (OP-01) built from a unified 97-joint chassis inside a 52m Autobot Hangar.',
  openGraph: {
    title: 'OPTIMUS PRIME — STAGE 01 AUTOBOT HANGAR',
    description:
      'Interactive 3D mechanical transformation showcase featuring Optimus Prime (OP-01) built from a unified 97-joint chassis inside a 52m Autobot Hangar.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OPTIMUS PRIME — STAGE 01 AUTOBOT HANGAR',
    description:
      'Interactive 3D mechanical transformation showcase featuring Optimus Prime (OP-01) built from a unified 97-joint chassis inside a 52m Autobot Hangar.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${orbitron.variable} ${chakraPetch.variable} ${shareTechMono.variable}`}
    >
      <body className="callouts-hidden" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
