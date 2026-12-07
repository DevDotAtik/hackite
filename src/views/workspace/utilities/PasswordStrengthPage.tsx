'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Globe, ShieldAlert } from 'lucide-react';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { analyzePassword } from '@/lib/security/analyzers';
import { generateDicewarePassphrase, sha1Hex } from '@/lib/security/toolkit';
import { checkPwnedPassword } from '@/lib/api/publicSources';

export const PasswordStrengthPage: React.FC = () => {
  const [pw, setPw] = useState('');
  const [reveal, setReveal] = useState(false);
  const [checkingHibp, setCheckingHibp] = useState(false);
  const [hibpRes, setHibpRes] = useState<{ pwned: boolean; count: number; prefix: string } | null>(null);
  const [hibpErr, setHibpErr] = useState('');
  const res = analyzePassword(pw);

  useEffect(() => {
    setHibpRes(null);
    setHibpErr('');
  }, [pw]);

  const barColors = ['bg-[#1F2A23]', 'bg-[#FF5555]', 'bg-[#F5C451]', 'bg-[#45D6FF]', 'bg-[#A3FF6F]'];

  const generateRandom = () => {
    const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_+=';
    const buf = new Uint32Array(20);
    crypto.getRandomValues(buf);
    setPw(Array.from(buf, (n) => alphabet[n % alphabet.length]).join(''));
    setReveal(true);
  };

  const runHibpCheck = async () => {
    if (!pw) return;
    setCheckingHibp(true);
    setHibpErr('');
    try {
      const sha1 = await sha1Hex(pw);
      const out = await checkPwnedPassword(sha1);
      setHibpRes(out);
    } catch (e) {
      setHibpErr(e instanceof Error ? e.message : 'HIBP k-anonymity lookup failed.');
    } finally {
      setCheckingHibp(false);
    }
  };

  return (
    <ToolShell
      toolId="password-strength"
      onReset={() => { setPw(''); setHibpRes(null); setHibpErr(''); }}
      rightSlot={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { setPw(generateDicewarePassphrase(5)); setReveal(true); }}
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#A3FF6F] hover:border-[#A3FF6F]/50 cursor-pointer"
          >
            5-Word Passphrase
          </button>
          <button
            type="button"
            onClick={generateRandom}
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
          >
            20-Char Random
          </button>
          {pw && <CopyButton value={pw} label="Copy" size="sm" />}
        </div>
      }
    >
      <div className="space-y-5 max-w-3xl">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
          <div className="relative">
            <input
              type={reveal ? 'text' : 'password'}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Enter passphrase to audit offline (never logged or saved)..."
              autoComplete="off"
              className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] pl-3.5 pr-11 py-3 text-sm font-mono text-[#E6F0E8]"
            />
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              aria-label={reveal ? 'Hide passphrase' : 'Show passphrase'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
            >
              {reveal ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((step) => (
              <div
                key={step}
                className={`h-1.5 rounded-[1px] transition-colors ${
                  res.score >= step ? barColors[res.score] : 'bg-[#030404] border border-[#1F2A23]'
                }`}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span className="text-[#84958B]">
              Entropy runs locally in memory — never written to URL, storage, or activity log.
            </span>
            <span className="font-semibold text-[#E6F0E8]">{res.label}</span>
          </div>
        </div>

        {/* Opt-in real free HIBP k-anonymity check */}
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-mono font-semibold text-[#E6F0E8] flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 text-[#A3FF6F]" />
                <span>Have I Been Pwned — Live k-Anonymity Check</span>
              </div>
              <p className="text-[11px] text-[#84958B] mt-0.5">
                Hashes locally with SHA-1 and sends <strong>only the first 5 hex chars</strong> (with <code className="text-[#E6F0E8]">Add-Padding: true</code>). Your password never leaves this tab.
              </p>
            </div>
            <button
              type="button"
              disabled={!pw || checkingHibp}
              onClick={() => void runHibpCheck()}
              className="px-3.5 py-2 text-xs font-mono font-semibold bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-40 text-[#030404] rounded-[3px] cursor-pointer shrink-0"
            >
              {checkingHibp ? 'Checking...' : 'Check Breach Corpus'}
            </button>
          </div>

          {hibpErr && <div className="text-xs font-mono text-[#FF5555]">[HIBP] {hibpErr}</div>}

          {hibpRes && (
            <div
              className={`p-3 rounded-[3px] border font-mono text-xs flex items-start gap-2.5 ${
                hibpRes.pwned
                  ? 'bg-[#FF5555]/10 border-[#FF5555]/45 text-[#FF5555]'
                  : 'bg-[#A3FF6F]/10 border-[#A3FF6F]/45 text-[#A3FF6F]'
              }`}
            >
              {hibpRes.pwned ? (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                {hibpRes.pwned ? (
                  <>
                    <strong>COMPROMISED!</strong> Seen{' '}
                    <span className="underline tabular-nums">{hibpRes.count.toLocaleString()}</span> times in real public data breaches. Do not reuse.
                  </>
                ) : (
                  <>
                    <strong>NOT FOUND</strong> in HIBP&apos;s 900M+ breached password corpus.
                  </>
                )}
                <div className="text-[10px] text-[#84958B] mt-0.5">
                  Only SHA-1 prefix <code>{hibpRes.prefix}</code> was sent to api.pwnedpasswords.com.
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
          {[
            ['Length', `${res.length} chars`],
            ['Charset Pool', `${res.poolSize} symbols`],
            ['Est. Entropy', `${res.entropyBits} bits`],
            ['Offline GPU (10B/s)', res.offlineCrack],
          ].map(([k, v]) => (
            <div key={k} className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-3.5">
              <div className="text-[10px] uppercase text-[#84958B]">{k}</div>
              <div className="text-sm font-bold text-[#A3FF6F] mt-1 tabular-nums">{v}</div>
            </div>
          ))}
        </div>

        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
            {[
              ['Lowercase (a-z)', res.hasLower],
              ['Uppercase (A-Z)', res.hasUpper],
              ['Digits (0-9)', res.hasDigit],
              ['Symbols (!@#)', res.hasSymbol],
            ].map(([label, ok]) => (
              <div
                key={label as string}
                className={`px-2.5 py-2 rounded-[3px] border flex items-center gap-1.5 ${
                  ok ? 'border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F]' : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                }`}
              >
                <span>{ok ? '✓' : '○'}</span>
                <span className="truncate">{label as string}</span>
              </div>
            ))}
          </div>

          {res.notes.length > 0 && (
            <div className="pt-2 border-t border-[#1F2A23] space-y-1.5 text-xs text-[#84958B]">
              {res.notes.map((n, i) => (
                <div key={i}>• {n}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ToolShell>
  );
};
