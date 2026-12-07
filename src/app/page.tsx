import type { Metadata } from 'next';
import { LandingPage } from '@/views/landing/LandingPage';

export const metadata: Metadata = {
  title: 'Hack.I.T.E — Intelligence Tools Explorer',
};

export default function HomePage() {
  return <LandingPage />;
}
