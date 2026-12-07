'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  ShieldAlert,
  User,
  UserPlus,
} from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ACTIVE_TOOLS, getToolById } from '@/config/tools';
import {
  DEMO_CREDENTIALS,
  createGuestSession,
  provisionProfile,
  verifyCredentials,
} from '@/lib/auth/session';
import { analyzePassword } from '@/lib/security/analyzers';

type Mode = 'signin' | 'provision';
type Phase = 'idle' | 'verifying' | 'granted' | 'denied';
type LineTone = 'cmd' | 'ok' | 'info' | 'err' | 'muted';
type StepStatus = 'OK' | 'FAIL' | 'SKIP';

interface LogLine {
  id: number;
  text: string;
  tone: LineTone;
}

const IDLE_LINES: Omit<LogLine, 'id'>[] = [
  { text: '$ hackite auth --status', tone: 'cmd' },
  { text: '[+] Uplink secure — local sandbox, nothing leaves this device', tone: 'ok' },
  { text: '[+] Operator registry mounted', tone: 'ok' },
  { text: '[*] Awaiting credentials...', tone: 'info' },
];

const STATUS_LABEL: Record<Phase, { text: string; className: string; dot: string }> = {
  idle: { text: 'AWAITING CREDENTIALS', className: 'text-[#84958B]', dot: 'bg-[#84958B]' },
  verifying: { text: 'VERIFYING IDENTITY', className: 'text-[#45D6FF]', dot: 'bg-[#45D6FF] animate-pulse' },
  granted: { text: 'ACCESS GRANTED', className: 'text-[#A3FF6F]', dot: 'bg-[#A3FF6F]' },
  denied: { text: 'ACCESS DENIED', className: 'text-[#FF5555]', dot: 'bg-[#FF5555]' },
};

const TONE_CLASS: Record<LineTone, string> = {
  cmd: 'text-[#E6F0E8]',
  ok: 'text-[#4ADE80]',
  info: 'text-[#45D6FF]',
  err: 'text-[#FF5555]',
  muted: 'text-[#84958B]',
};

const STRENGTH_BAR = ['bg-[#121815]', 'bg-[#FF5555]', 'bg-[#F5C451]', 'bg-[#45D6FF]', 'bg-[#A3FF6F]'];

const INPUT_CLASS =
  'w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/70 rounded-[3px] py-2.5 text-sm font-mono text-[#E6F0E8] placeholder:text-[#84958B]/55 transition-colors disabled:opacity-60 disabled:cursor-not-allowed';

const SIGIL_TICKS = Array.from({ length: 72 }, (_, i) => {
  const angle = (i / 72) * Math.PI * 2;
  const major = i % 6 === 0;
  const inner = major ? 145 : 150;
  return {
    major,
    x1: 160 + Math.cos(angle) * inner,
    y1: 160 + Math.sin(angle) * inner,
    x2: 160 + Math.cos(angle) * 157,
    y2: 160 + Math.sin(angle) * 157,
  };
});

function stepLine(n: number, label: string, status: StepStatus): Omit<LogLine, 'id'> {
  const dots = '.'.repeat(Math.max(3, 34 - label.length));
  return {
    text: `[0${n}] ${label} ${dots} ${status}`,
    tone: status === 'OK' ? 'ok' : status === 'FAIL' ? 'err' : 'muted',
  };
}

// Rotating cipher-lock sigil that reflects the current authentication phase.
const AccessSigil: React.FC<{ phase: Phase }> = ({ phase }) => {
  const denied = phase === 'denied';
  const accent = denied ? '#FF5555' : '#A3FF6F';
  const spin = phase === 'verifying' ? '2.6s' : phase === 'granted' ? '16s' : '38s';
  const Icon = phase === 'granted' ? LockOpen : denied ? ShieldAlert : Lock;

  const badge =
    phase === 'granted'
      ? 'border-[#A3FF6F] bg-[#A3FF6F]/10 text-[#A3FF6F]'
      : denied
      ? 'border-[#FF5555] bg-[#FF5555]/10 text-[#FF5555]'
      : phase === 'verifying'
      ? 'border-[#A3FF6F]/60 bg-[#030404] text-[#A3FF6F]'
      : 'border-[#2A362E] bg-[#080A09] text-[#A3FF6F]';

  return (
    <div className="relative w-[240px] h-[240px] xl:w-[280px] xl:h-[280px]">
      <svg viewBox="0 0 320 320" className="w-full h-full" fill="none" aria-hidden="true">
        {SIGIL_TICKS.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? accent : '#2A362E'}
            strokeWidth={t.major ? 1.5 : 1}
            strokeOpacity={t.major ? 0.85 : 0.9}
          />
        ))}
        <circle cx="160" cy="160" r="138" stroke="#1F2A23" strokeWidth="1" />

        <g className="animate-spin origin-center" style={{ animationDuration: spin }}>
          <circle cx="160" cy="160" r="127" stroke={accent} strokeOpacity="0.5" strokeWidth="1.2" strokeDasharray="2 11" />
          <circle cx="160" cy="160" r="127" stroke={accent} strokeWidth="3" strokeDasharray="30 768" />
          <circle cx="160" cy="160" r="127" stroke="#45D6FF" strokeWidth="2" strokeDasharray="10 788" strokeDashoffset="-395" />
        </g>

        <g className="animate-spin origin-center" style={{ animationDuration: spin, animationDirection: 'reverse' }}>
          <circle cx="160" cy="160" r="108" stroke="#45D6FF" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="150 528" />
          <circle cx="160" cy="160" r="108" stroke="#45D6FF" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="2 9" strokeDashoffset="-200" />
        </g>

        <circle cx="160" cy="160" r="86" stroke="#1F2A23" strokeWidth="1" />
        <path
          d="M98 114V98h16M206 98h16v16M222 206v16h-16M114 222H98v-16"
          stroke={accent}
          strokeOpacity="0.75"
          strokeWidth="1.5"
        />
        <circle
          cx="160"
          cy="160"
          r="46"
          fill="#030404"
          stroke={accent}
          strokeOpacity={phase === 'idle' ? 0.5 : 1}
          strokeWidth="1.2"
          style={{ transition: 'stroke-opacity 240ms ease' }}
        />
      </svg>

      {/* Radar sweep — speeds up while the identity is being verified */}
      <div
        className="absolute inset-[27%] rounded-full animate-spin pointer-events-none"
        style={{
          animationDuration: phase === 'verifying' ? '1.4s' : '6s',
          background:
            'conic-gradient(from 0deg, rgba(163,255,111,0) 0deg, rgba(163,255,111,0) 250deg, rgba(163,255,111,0.24) 360deg)',
          opacity: phase === 'verifying' ? 1 : 0.5,
        }}
      />

      {phase === 'granted' && (
        <div className="absolute inset-[26%] rounded-full border border-[#A3FF6F] animate-ping pointer-events-none" />
      )}

      <div className="absolute inset-0 flex items-center justify-center">
        <div className={`w-[68px] h-[68px] rounded-[5px] border flex items-center justify-center transition-colors duration-300 ${badge}`}>
          <Icon className="w-7 h-7" />
        </div>
      </div>
    </div>
  );
};

const AuthLog: React.FC<{ lines: LogLine[]; className?: string }> = ({ lines, className = '' }) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div ref={ref} className={`overflow-y-auto scrollbar-thin font-mono text-xs leading-relaxed ${className}`}>
      {lines.map((line) => (
        <div key={line.id} className={`whitespace-pre-wrap break-words ${TONE_CLASS[line.tone]}`}>
          {line.text}
        </div>
      ))}
      <div className="flex items-center text-[#E6F0E8]">
        <span className="text-[#A3FF6F]">operator@hackite</span>
        <span className="text-[#84958B]">:~$&nbsp;</span>
        <span className="inline-block w-2 h-3.5 bg-[#A3FF6F] animate-cursor" />
      </div>
    </div>
  );
};

const Field: React.FC<{ label: string; hint?: React.ReactNode; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div>
    <div className="flex items-center justify-between gap-3 mb-1.5">
      <span className="font-mono text-xs uppercase tracking-[0.12em] text-[#84958B]">{label}</span>
      {hint}
    </div>
    {children}
  </div>
);

export const LoginPage: React.FC = () => {
  const { goHome, establishSession, accessIntent, settings } = useWorkbench();

  const [mode, setMode] = useState<Mode>('signin');
  const [handle, setHandle] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [lines, setLines] = useState<LogLine[]>(() => IDLE_LINES.map((l, i) => ({ ...l, id: i })));
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);

  const handleRef = useRef<HTMLInputElement | null>(null);
  const passRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLInputElement | null>(null);
  const submitRef = useRef<HTMLButtonElement | null>(null);
  const timers = useRef<number[]>([]);
  const alive = useRef(true);
  const failedAttempts = useRef(0);
  const lineId = useRef(IDLE_LINES.length);
  const [shaking, setShaking] = useState(false);

  const busy = phase === 'verifying' || phase === 'granted';
  const tick = settings.fastSimulations ? 110 : 250;
  const settle = settings.fastSimulations ? 380 : 650;
  const strength = useMemo(() => analyzePassword(passphrase), [passphrase]);

  const continueLabel = accessIntent
    ? accessIntent.openSearch
      ? 'Command search'
      : accessIntent.toolId === 'overview'
      ? null
      : getToolById(accessIntent.toolId).name
    : null;

  useEffect(() => {
    alive.current = true;
    const pending = timers.current;
    return () => {
      alive.current = false;
      pending.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(() => {
    handleRef.current?.focus();
  }, [mode]);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const push = (line: Omit<LogLine, 'id'>) => {
    if (!alive.current) return;
    setLines((prev) => [...prev.slice(-40), { ...line, id: lineId.current++ }]);
  };

  const shake = () => setShaking(true);

  const fail = (message: string, logText: string, countAttempt: boolean, focusRef: React.RefObject<HTMLInputElement | null>) => {
    setPhase('denied');
    if (countAttempt) {
      failedAttempts.current += 1;
      const n = failedAttempts.current;
      setError(`${message} (${n} failed attempt${n === 1 ? '' : 's'})`);
    } else {
      setError(message);
    }
    push({ text: logText, tone: 'err' });
    shake();
    setPassphrase('');
    later(() => {
      setPhase('idle');
      focusRef.current?.focus();
    }, 900);
  };

  const trackCaps = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsOn(e.getModifierState('CapsLock'));
    }
  };

  const submitSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = handle.trim();
    if (!clean) {
      setError('Enter your operator handle.');
      handleRef.current?.focus();
      return;
    }
    if (!passphrase) {
      setError('Enter your passphrase.');
      passRef.current?.focus();
      return;
    }

    setError('');
    setAttempted(true);
    setPhase('verifying');
    setLines([{ text: `$ hackite auth --handle ${clean}`, tone: 'cmd', id: lineId.current++ }]);

    const ok = await verifyCredentials(clean, passphrase);
    if (!alive.current) return;

    later(() => push(stepLine(1, 'Resolving operator profile', 'OK')), tick);
    later(() => push(stepLine(2, 'Verifying passphrase digest', ok ? 'OK' : 'FAIL')), tick * 2);
    later(() => push(stepLine(3, 'Checking clearance & scope', ok ? 'OK' : 'SKIP')), tick * 3);

    if (ok) {
      later(() => {
        setPhase('granted');
        push({ text: `[+] ACCESS GRANTED — session established as "${clean}"`, tone: 'ok' });
      }, tick * 4);
      later(
        () =>
          establishSession(
            {
              handle: clean,
              role: 'Security Operator',
              clearance: 'LEVEL 3 · RECON / PENTEST',
              method: 'passphrase',
              issuedAt: new Date().toISOString(),
            },
            remember
          ),
        tick * 4 + settle
      );
    } else {
      later(
        () =>
          fail(
            'Access denied. Unknown handle or invalid passphrase.',
            '[!] ACCESS DENIED — unknown handle or invalid passphrase',
            true,
            passRef
          ),
        tick * 4
      );
    }
  };

  const submitProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = handle.trim();

    setError('');
    setAttempted(true);
    setPhase('verifying');
    setLines([{ text: `$ hackite operator add --handle ${clean || '?'}`, tone: 'cmd', id: lineId.current++ }]);

    const result = await provisionProfile(clean, passphrase, confirm);
    if (!alive.current) return;

    if (!result.ok) {
      const target =
        result.field === 'handle' ? handleRef : result.field === 'confirm' ? confirmRef : passRef;
      fail(result.error, `[!] PROVISIONING FAILED — ${result.error}`, false, target);
      return;
    }

    later(() => push(stepLine(1, 'Validating handle format', 'OK')), tick);
    later(() => push(stepLine(2, 'Generating 128-bit salt', 'OK')), tick * 2);
    later(() => push(stepLine(3, 'Deriving passphrase digest', 'OK')), tick * 3);
    later(() => {
      setPhase('granted');
      push({ text: `[+] PROFILE PROVISIONED — signing in as "${clean}"`, tone: 'ok' });
    }, tick * 4);
    later(
      () =>
        establishSession(
          {
            handle: clean,
            role: 'Security Operator',
            clearance: 'LEVEL 3 · RECON / PENTEST',
            method: 'passphrase',
            issuedAt: new Date().toISOString(),
          },
          remember
        ),
      tick * 4 + settle
    );
  };

  const switchMode = (next: Mode) => {
    if (busy || next === mode) return;
    setMode(next);
    setError('');
    setPhase('idle');
    setCapsOn(false);
    setPassphrase('');
    setConfirm('');
    setLines(IDLE_LINES.map((l) => ({ ...l, id: lineId.current++ })));
  };

  const useDemo = () => {
    if (busy) return;
    setHandle(DEMO_CREDENTIALS.handle);
    setPassphrase(DEMO_CREDENTIALS.passphrase);
    setError('');
    submitRef.current?.focus();
  };

  const continueAsGuest = () => {
    if (busy) return;
    establishSession(createGuestSession(), false);
  };

  const status = STATUS_LABEL[phase];
  const tabClass = (active: boolean) =>
    `inline-flex items-center justify-center gap-2 px-3 py-2 rounded-[2px] border cursor-pointer transition-colors disabled:cursor-not-allowed ${
      active
        ? 'bg-[#121815] border-[#1F2A23] text-[#A3FF6F]'
        : 'border-transparent text-[#84958B] hover:text-[#E6F0E8]'
    }`;

  return (
    <div className="min-h-screen bg-[#030404] text-[#E6F0E8] relative overflow-x-hidden">
      <div
        className="fixed inset-0 bg-tactical-grid opacity-20 pointer-events-none"
        style={{
          maskImage: 'radial-gradient(ellipse at 28% 45%, black 0%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(ellipse at 28% 45%, black 0%, transparent 72%)',
        }}
      />

      <div className="relative z-10 min-h-screen flex flex-col">
        <header className="h-14 px-4 sm:px-6 lg:px-10 flex items-center justify-between border-b border-[#1F2A23] bg-[#030404]/90 backdrop-blur-md">
          <button
            type="button"
            onClick={() => goHome()}
            aria-label="Back to Hack.I.T.E overview"
            className="cursor-pointer"
          >
            <BrandMark size="sm" />
          </button>
          <div className="flex items-center gap-3 font-mono text-xs">
            <span className="hidden sm:inline text-[#84958B] tracking-[0.14em]">AUTH GATEWAY</span>
            <span className="inline-flex items-center gap-2 border border-[#1F2A23] bg-[#080A09] px-2.5 py-1 rounded-[3px] text-[#A3FF6F]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F] animate-status-dot" />
              SECURE CHANNEL
            </span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 sm:px-6 lg:px-10 py-8 lg:py-10">
          <div className="w-full max-w-[1100px] grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-stretch">
            {/* Access-control telemetry (desktop) */}
            <aside className="hidden lg:flex lg:col-span-7 flex-col gap-4 py-1" aria-hidden="true">
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="text-[#84958B]">
                  ACCESS CONTROL <span className="text-[#2A362E]">//</span>{' '}
                  <span className="text-[#E6F0E8]">TERMINAL 02</span>
                </span>
                <span className="text-[#84958B]">NODE FRA-04</span>
              </div>

              <div className="relative flex-1 min-h-[280px] flex flex-col items-center justify-center rounded-[4px] border border-[#1F2A23] bg-[#080A09]/70 bg-tactical-dots overflow-hidden">
                <div
                  className="absolute left-0 right-0 h-px animate-vertical-scan pointer-events-none"
                  style={{ background: 'linear-gradient(90deg, transparent, rgba(163,255,111,0.45), transparent)' }}
                />
                <AccessSigil phase={phase} />
                <div
                  className={`relative mt-4 inline-flex items-center gap-2 font-mono text-xs font-semibold tracking-[0.16em] transition-colors duration-300 ${status.className}`}
                >
                  {phase !== 'idle' && <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />}
                  {status.text}
                </div>
              </div>

              <div
                className={`h-[168px] bg-[#030404] border border-[#1F2A23] rounded-[4px] px-4 py-3 ${
                  settings.terminalScanlines ? 'terminal-scanlines' : ''
                }`}
              >
                <AuthLog lines={lines} className="h-full" />
              </div>

              <div className="grid grid-cols-3 gap-px bg-[#1F2A23] border border-[#1F2A23]">
                {[
                  ['UPLINK', 'TLS 1.3 · Local'],
                  ['REGISTRY', `${ACTIVE_TOOLS.length} free tools`],
                  ['DATA SOURCE', 'Public · Local'],
                ].map(([k, v]) => (
                  <div key={k} className="bg-[#080A09] px-4 py-3">
                    <div className="font-mono text-xs tracking-[0.14em] text-[#84958B]">{k}</div>
                    <div className="text-sm text-[#E6F0E8] mt-0.5">{v}</div>
                  </div>
                ))}
              </div>
            </aside>

            {/* Sign-in card */}
            <section className="lg:col-span-5 flex items-center">
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, ease: 'easeOut' }}
                onAnimationEnd={(e) => {
                  if (e.animationName.includes('shake')) setShaking(false);
                }}
                className={`w-full bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-6 sm:p-7 corner-brackets shadow-[0_30px_80px_rgba(0,0,0,0.7)]${
                  shaking ? ' animate-shake' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <BrandMark size="sm" />
                  <span className="font-mono text-xs text-[#84958B]">v2.4-MVP</span>
                </div>

                <p className="mt-6 font-mono text-xs font-semibold tracking-[0.16em] text-[#A3FF6F]">
                  OPERATOR ACCESS
                </p>
                <h1 className="mt-2 text-[28px] sm:text-[32px] font-bold tracking-[-0.03em] leading-[1.1] text-[#E6F0E8]">
                  {mode === 'signin' ? 'Identify yourself.' : 'Request a callsign.'}
                </h1>
                <p className="mt-2.5 text-sm text-[#84958B] leading-relaxed">
                  {mode === 'signin'
                    ? 'Sign in to open your security workspace.'
                    : 'Create an operator profile stored on this device only.'}
                </p>

                {continueLabel && (
                  <div className="mt-4 flex items-center gap-2 px-3 py-2 bg-[#45D6FF]/10 border border-[#45D6FF]/30 rounded-[3px] text-xs font-mono text-[#84958B]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#45D6FF] shrink-0" />
                    <span className="truncate">
                      Sign in to continue to <span className="text-[#E6F0E8]">{continueLabel}</span>
                    </span>
                  </div>
                )}

                <div
                  role="tablist"
                  aria-label="Access mode"
                  className="mt-5 grid grid-cols-2 gap-0.5 bg-[#030404] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    disabled={busy}
                    onClick={() => switchMode('signin')}
                    className={tabClass(mode === 'signin')}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Sign in</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'provision'}
                    disabled={busy}
                    onClick={() => switchMode('provision')}
                    className={tabClass(mode === 'provision')}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>New profile</span>
                  </button>
                </div>

                <form
                  onSubmit={mode === 'signin' ? submitSignIn : submitProvision}
                  noValidate
                  className="mt-5 space-y-4"
                >
                  <Field label="Handle">
                    <div className="relative">
                      <User className="w-4 h-4 text-[#84958B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={handleRef}
                        type="text"
                        value={handle}
                        onChange={(e) => setHandle(e.target.value)}
                        disabled={busy}
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="operator"
                        aria-label="Operator handle"
                        className={`${INPUT_CLASS} pl-10 pr-3`}
                      />
                    </div>
                  </Field>

                  <Field
                    label="Passphrase"
                    hint={
                      mode === 'provision' && passphrase ? (
                        <span className={`font-mono ${strength.score >= 3 ? 'text-[#A3FF6F]' : 'text-[#F5C451]'}`}>
                          {strength.label} · {strength.entropyBits} bits
                        </span>
                      ) : undefined
                    }
                  >
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#84958B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={passRef}
                        type={showPass ? 'text' : 'password'}
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        disabled={busy}
                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                        onKeyDown={trackCaps}
                        onKeyUp={trackCaps}
                        onBlur={() => setCapsOn(false)}
                        placeholder={mode === 'signin' ? '••••••••' : 'At least 8 characters'}
                        aria-label="Passphrase"
                        className={`${INPUT_CLASS} pl-10 pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {mode === 'provision' && (
                      <div className="grid grid-cols-4 gap-1 mt-2" aria-hidden="true">
                        {[1, 2, 3, 4].map((step) => (
                          <span
                            key={step}
                            className={`h-1 rounded-[1px] transition-colors ${
                              strength.score >= step ? STRENGTH_BAR[strength.score] : 'bg-[#121815]'
                            }`}
                          />
                        ))}
                      </div>
                    )}

                    {capsOn && (
                      <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#F5C451]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Caps Lock is on
                      </p>
                    )}
                  </Field>

                  {mode === 'provision' && (
                    <Field label="Confirm passphrase">
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#84958B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          ref={confirmRef}
                          type={showPass ? 'text' : 'password'}
                          value={confirm}
                          onChange={(e) => setConfirm(e.target.value)}
                          disabled={busy}
                          autoComplete="new-password"
                          placeholder="Repeat passphrase"
                          aria-label="Confirm passphrase"
                          className={`${INPUT_CLASS} pl-10 pr-3`}
                        />
                      </div>
                    </Field>
                  )}

                  {mode === 'signin' && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={remember}
                      disabled={busy}
                      onClick={() => setRemember((v) => !v)}
                      className="inline-flex items-center gap-2.5 text-sm text-[#84958B] hover:text-[#E6F0E8] cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <span
                        className={`w-4 h-4 rounded-[2px] border flex items-center justify-center transition-colors ${
                          remember
                            ? 'bg-[#A3FF6F] border-[#A3FF6F] text-[#030404]'
                            : 'border-[#2A362E] bg-[#030404]'
                        }`}
                      >
                        {remember && <Check className="w-3 h-3" strokeWidth={3} />}
                      </span>
                      Keep session on this device
                    </button>
                  )}

                  <button
                    ref={submitRef}
                    type="submit"
                    disabled={busy}
                    className="w-full inline-flex items-center justify-center gap-2 h-11 bg-[#A3FF6F] hover:bg-[#b8ff8f] active:bg-[#8fe85a] disabled:opacity-75 text-[#030404] font-mono text-sm font-semibold rounded-[3px] transition-colors cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : mode === 'signin' ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <UserPlus className="w-4 h-4" />
                    )}
                    <span>
                      {phase === 'granted'
                        ? 'Access granted'
                        : phase === 'verifying'
                        ? 'Verifying…'
                        : mode === 'signin'
                        ? 'Authenticate'
                        : 'Provision profile'}
                    </span>
                    {!busy && <ArrowRight className="w-4 h-4" />}
                  </button>

                  {error && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 px-3 py-2.5 bg-[#FF5555]/10 border border-[#FF5555]/35 border-l-2 border-l-[#FF5555] rounded-[2px] text-sm text-[#FF5555] leading-snug"
                    >
                      <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  {mode === 'signin' ? (
                    <>
                      <div className="flex items-center justify-between gap-3 px-3 py-2.5 border border-dashed border-[#2A362E] rounded-[3px]">
                        <div className="min-w-0 font-mono text-xs text-[#84958B]">
                          Demo profile{' '}
                          <span className="text-[#E6F0E8]">{DEMO_CREDENTIALS.handle}</span>
                          <span className="text-[#2A362E]"> / </span>
                          <span className="text-[#E6F0E8]">{DEMO_CREDENTIALS.passphrase}</span>
                        </div>
                        <button
                          type="button"
                          onClick={useDemo}
                          disabled={busy}
                          className="shrink-0 px-2.5 py-1.5 text-xs font-mono border border-[#1F2A23] bg-[#030404] text-[#45D6FF] hover:border-[#45D6FF]/50 rounded-[2px] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Use demo
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={continueAsGuest}
                        disabled={busy}
                        className="w-full text-center text-sm text-[#84958B] hover:text-[#A3FF6F] cursor-pointer transition-colors disabled:opacity-50"
                      >
                        No profile?{' '}
                        <span className="underline decoration-[#2A362E] underline-offset-4">Continue as guest</span>
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-[#84958B] leading-relaxed">
                      Stored locally as a salted SHA-256 digest. Nothing is uploaded, and a forgotten
                      passphrase cannot be recovered.
                    </p>
                  )}
                </form>

                {/* Compact verification log for screens where the telemetry panel is hidden */}
                {attempted && (
                  <div
                    className={`mt-4 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 lg:hidden ${
                      settings.terminalScanlines ? 'terminal-scanlines' : ''
                    }`}
                  >
                    <AuthLog lines={lines} className="max-h-[128px]" />
                  </div>
                )}

                <div className="mt-6 pt-4 border-t border-[#1F2A23] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => goHome()}
                    className="inline-flex items-center gap-1.5 text-sm text-[#84958B] hover:text-[#E6F0E8] cursor-pointer transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back to overview
                  </button>
                  <span className="hidden sm:inline font-mono text-xs text-[#84958B]">LOCAL-ONLY AUTH</span>
                </div>
              </motion.div>
            </section>
          </div>
        </main>

        <footer className="px-4 sm:px-6 lg:px-10 py-3 border-t border-[#1F2A23] flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#84958B]">
          <span>LOCAL-ONLY AUTH · CREDENTIALS NEVER LEAVE THIS DEVICE</span>
          <span>BUILD 2.4-MVP</span>
        </footer>
      </div>
    </div>
  );
};
