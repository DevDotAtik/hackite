import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { WorkbenchProvider } from '@/context/WorkbenchContext';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Hack.I.T.E — Intelligence Tools Explorer',
  description:
    'Hack.I.T.E (Intelligence Tools Explorer) — reconnaissance, security testing, network intelligence, and cybersecurity research workbench.',
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='4' fill='%23030303'/%3E%3Cpath d='M10 4H4v6M22 4h6v6M4 22v6h6M28 22v6h-6' stroke='%23A3FF6F' stroke-width='2' fill='none'/%3E%3Cpolygon points='16,8 23,16 16,24 9,16' stroke='%23E6F0E8' stroke-width='1.5' fill='none'/%3E%3Ccircle cx='16' cy='16' r='2.5' fill='%23A3FF6F'/%3E%3C/svg%3E",
  },
};

export const viewport: Viewport = {
  themeColor: '#030404',
  colorScheme: 'dark',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-[#030404] text-[#E6F0E8] antialiased selection:bg-[#A3FF6F]/25 selection:text-[#A3FF6F]">
        <WorkbenchProvider>
          {children}
          <ToastContainer />
        </WorkbenchProvider>
      </body>
    </html>
  );
}
