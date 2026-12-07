'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, ShieldAlert } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { SAMPLE_JWT } from '@/data/samples';
import { decodeJwt } from '@/lib/security/analyzers';
import { verifyJwtHmac } from '@/lib/security/toolkit';

export const JwtInspectorPage: React.FC = () => {
  const { consumePivot } = useWorkbench();
  const [token, setToken] = useState(SAMPLE_JWT);
  const [secret, setSecret] = useState('');
  const [verifyRes, setVerifyRes] = useState<{ status: 'valid' | 'invalid' | 'unsupported'; message: string } | null>(null);

  useEffect(() => {
    const pv = consumePivot('jwt-inspector');
    if (pv) setToken(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!secret || !token.trim()) {
      setVerifyRes(null);
      return;
    }
    let cancelled = false;
    void verifyJwtHmac(token, secret).then((r) => {
      if (!cancelled) setVerifyRes(r);
    });
    return () => {
      cancelled = true;
    };
  }, [token, secret]);

  const decoded = token.trim() ? decodeJwt(token) : null;

  return (
    <ToolShell
      toolId="jwt-inspector"
      onReset={() => { setToken(''); setSecret(''); setVerifyRes(null); }}
      rightSlot={
        <button
          type="button"
          onClick={() => setToken(SAMPLE_JWT)}
          className="px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#45D6FF] cursor-pointer"
        >
          Sample JWT
        </button>
      }
    >
      <div className="space-y-5">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
            Encoded JWT (decoded &amp; verified 100% locally — never leaves browser)
          </label>
          <textarea
            rows={4}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="eyJhbGciOi..."
            className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] p-3 text-xs font-mono text-[#E6F0E8] break-all"
          />
        </div>

        {decoded && !decoded.valid && (
          <div className="bg-[#FF5555]/10 border border-[#FF5555]/40 rounded-[4px] p-4 font-mono text-xs text-[#FF5555]">
            {decoded.error}
          </div>
        )}

        {decoded && decoded.valid && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#030404] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex items-center justify-between font-mono text-[10px]">
                  <span className="text-[#45D6FF]">HEADER (ALGORITHM &amp; TYPE)</span>
                  <CopyButton value={JSON.stringify(decoded.header, null, 2)} label="Copy" />
                </div>
                <pre className="p-4 font-mono text-xs text-[#E6F0E8] overflow-x-auto leading-relaxed">
                  {JSON.stringify(decoded.header, null, 2)}
                </pre>
              </div>

              <div className="bg-[#030404] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex items-center justify-between font-mono text-[10px]">
                  <span className="text-[#A3FF6F]">PAYLOAD (CLAIMS)</span>
                  <CopyButton value={JSON.stringify(decoded.payload, null, 2)} label="Copy" />
                </div>
                <pre className="p-4 font-mono text-xs text-[#E6F0E8] overflow-x-auto leading-relaxed">
                  {JSON.stringify(decoded.payload, null, 2)}
                </pre>
              </div>
            </div>

            {/* Real HMAC Signature Verifier */}
            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                <KeyRound className="w-3.5 h-3.5 text-[#45D6FF]" />
                <span>Verify HMAC Signature Offline (HS256 / HS384 / HS512)</span>
              </div>
              <input
                type="text"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="Enter test HMAC secret to verify token signature via Web Crypto..."
                className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#45D6FF]/60 rounded-[3px] px-3 py-2 text-xs font-mono text-[#E6F0E8]"
              />
              {verifyRes && (
                <div
                  className={`px-3 py-2 rounded-[3px] border font-mono text-xs ${
                    verifyRes.status === 'valid'
                      ? 'bg-[#A3FF6F]/10 border-[#A3FF6F]/45 text-[#A3FF6F]'
                      : verifyRes.status === 'invalid'
                      ? 'bg-[#FF5555]/10 border-[#FF5555]/45 text-[#FF5555]'
                      : 'bg-[#F5C451]/10 border-[#F5C451]/45 text-[#F5C451]'
                  }`}
                >
                  {verifyRes.status === 'valid' ? '✓ ' : verifyRes.status === 'invalid' ? '✗ ' : '! '}
                  {verifyRes.message}
                </div>
              )}
            </div>

            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                Security Observations
              </div>
              {decoded.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2.5 text-xs py-1">
                  {w.level === 'alert' ? (
                    <ShieldAlert className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
                  ) : w.level === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 text-[#F5C451] shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#A3FF6F] shrink-0 mt-0.5" />
                  )}
                  <span className="text-[#E6F0E8]">{w.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
