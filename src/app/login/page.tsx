import type { Metadata } from 'next';
import { RedirectIfSignedIn } from '@/routes/guards';
import { LoginPage } from '@/views/auth/LoginPage';

export const metadata: Metadata = {
  title: 'Sign in · HackITE',
};

export default function LoginRoute() {
  return (
    <RedirectIfSignedIn>
      <LoginPage />
    </RedirectIfSignedIn>
  );
}
