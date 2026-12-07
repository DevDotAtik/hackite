'use client';

import React, { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { HashAlgorithm, computeHash } from '@/lib/security/analyzers';
import { computeBytesHash, computeHmac } from '@/lib/security/toolkit';

const ALGORITHMS: { id: HashAlgorithm; bits: string; note: string }[] = [
  { id: 'SHA-256', bits: '256-bit', note: 'Recommended standard' },
  { id: 'SHA-512', bits: '512-bit', note: 'High-strength SHA-2' },
  { id: 'SHA-384', bits: '384-bit', note: 'Truncated SHA-512' },
  { id: 'SHA-1', bits: '160-bit', note: 'Legacy / Git commits' },
  { id: 'MD5', bits: '128-bit', note: 'Legacy checksum' },
  { id: 'CRC32', bits: '32-bit', note: 'Fast error check' },
];

export const HashGeneratorPage: React.FC = () => {
  const { consumePivot, logActivity, pushToast } = useWorkbench();
  const [sourceTab, setSourceTab] = useState<'text' | 'file' | 'hmac'>('text');
  const [input, setInput] = useState('hackite-workbench');
  const [hmacSecret, setHmacSecret] = useState('');
  const [hmac256, setHmac256] = useState('');
  const [hmac512, setHmac512] = useState('');
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [fileHashing, setFileHashing] = useState(false);
  const [uppercase, setUppercase] = useState(false);
  const [compareHash, setCompareHash] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [digests, setDigests] = useState<Record<HashAlgorithm, string>>({
    'SHA-256': '',
    'SHA-512': '',
    'SHA-384': '',
    'SHA-1': '',
    MD5: '',
    CRC32: '',
  });

  // Featured-card and cross-tool targets should populate the actual text input.
  useEffect(() => {
    const target = consumePivot('hash-generator');
    if (target) setInput(target);
  }, [consumePivot]);

  useEffect(() => {
    if (sourceTab !== 'text') return;
    let cancelled = false;
    const run = async () => {
      if (!input) {
        setDigests({ 'SHA-256': '', 'SHA-512': '', 'SHA-384': '', 'SHA-1': '', MD5: '', CRC32: '' });
        return;
      }
      const next: Record<HashAlgorithm, string> = {
        'SHA-256': '',
        'SHA-512': '',
        'SHA-384': '',
        'SHA-1': '',
        MD5: '',
        CRC32: '',
      };
      for (const alg of ALGORITHMS) {
        try {
          next[alg.id] = await computeHash(input, alg.id);
        } catch {
          next[alg.id] = 'Requires HTTPS / WebCrypto';
        }
      }
      if (!cancelled) setDigests(next);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [input, sourceTab]);

  useEffect(() => {
    if (sourceTab !== 'hmac' || !input || !hmacSecret) {
      setHmac256('');
      setHmac512('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [a, b] = await Promise.all([
          computeHmac(input, hmacSecret, 'SHA-256'),
          computeHmac(input, hmacSecret, 'SHA-512'),
        ]);
        if (!cancelled) {
          setHmac256(a);
          setHmac512(b);
        }
      } catch {
        if (!cancelled) {
          setHmac256('Web Crypto unavailable');
          setHmac512('Web Crypto unavailable');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [input, hmacSecret, sourceTab]);

  const hashFile = async (file: File) => {
    if (file.size > 50 * 1024 * 1024) {
      pushToast('File exceeds 50 MB in-browser safety cap', 'warn');
      return;
    }
    setFileHashing(true);
    setFileMeta({ name: file.name, size: file.size });
    const t0 = performance.now();
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const next: Record<HashAlgorithm, string> = {
        'SHA-256': '',
        'SHA-512': '',
        'SHA-384': '',
        'SHA-1': '',
        MD5: '',
        CRC32: '',
      };
      for (const alg of ALGORITHMS) {
        next[alg.id] = await computeBytesHash(buf, alg.id);
      }
      setDigests(next);
      logActivity({
        toolId: 'hash-generator',
        target: file.name,
        result: `SHA-256 + 5 computed offline (${(file.size / 1024).toFixed(1)} KB)`,
        status: 'info',
        durationMs: Math.round(performance.now() - t0),
      });
      pushToast(`Hashed ${file.name} locally`, 'success');
    } finally {
      setFileHashing(false);
    }
  };

  const normalizedCompare = compareHash.trim().toLowerCase();
  const matchedAlg = normalizedCompare
    ? ALGORITHMS.find((a) => digests[a.id] && digests[a.id].toLowerCase() === normalizedCompare)
    : undefined;

  return (
    <ToolShell
      toolId="hash-generator"
      onReset={() => {
        setInput('');
        setFileMeta(null);
        setCompareHash('');
        setHmacSecret('');
        setDigests({ 'SHA-256': '', 'SHA-512': '', 'SHA-384': '', 'SHA-1': '', MD5: '', CRC32: '' });
      }}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex bg-[#080A09] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs">
            {(
              [
                ['text', 'Text Input'],
                ['file', 'File Checksum (Offline)'],
                ['hmac', 'HMAC-SHA'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSourceTab(k)}
                className={`px-3 py-1.5 rounded-[2px] cursor-pointer ${
                  sourceTab === k ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]' : 'text-[#84958B] border border-transparent'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setUppercase((v) => !v)}
            className={`px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
              uppercase ? 'bg-[#121815] border-[#45D6FF]/50 text-[#45D6FF]' : 'bg-[#080A09] border-[#1F2A23] text-[#84958B]'
            }`}
          >
            {uppercase ? 'UPPERCASE' : 'lowercase'}
          </button>
        </div>

        {sourceTab === 'file' ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void hashFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="bg-[#0C100E] border-2 border-dashed border-[#1F2A23] hover:border-[#A3FF6F]/55 rounded-[4px] p-8 text-center cursor-pointer transition-colors space-y-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void hashFile(f);
              }}
            />
            <FileUp className="w-6 h-6 mx-auto text-[#A3FF6F]" />
            <div className="text-sm font-mono text-[#E6F0E8]">
              {fileHashing
                ? `Hashing ${fileMeta?.name}...`
                : fileMeta
                ? `${fileMeta.name} (${fileMeta.size.toLocaleString()} bytes) — drop another to replace`
                : 'Drop any file here or click to browse (max 50 MB)'}
            </div>
            <p className="text-xs text-[#84958B]">
              100% offline in browser RAM — your file is never uploaded anywhere.
            </p>
          </div>
        ) : (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
            <textarea
              rows={4}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Enter UTF-8 plaintext payload..."
              className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] p-3 text-sm font-mono text-[#E6F0E8]"
            />
            {sourceTab === 'hmac' && (
              <input
                type="text"
                value={hmacSecret}
                onChange={(e) => setHmacSecret(e.target.value)}
                placeholder="HMAC secret key (e.g. webhook-signing-secret)"
                className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#45D6FF]/60 rounded-[3px] px-3 py-2 text-xs font-mono text-[#45D6FF]"
              />
            )}
          </div>
        )}

        {sourceTab === 'hmac' ? (
          hmac256 ? (
            <div className="space-y-2.5">
              {[
                ['HMAC-SHA256', uppercase ? hmac256.toUpperCase() : hmac256],
                ['HMAC-SHA512', uppercase ? hmac512.toUpperCase() : hmac512],
              ].map(([name, val]) => (
                <div key={name} className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-mono text-[#45D6FF] font-semibold">{name}</div>
                    <div className="font-mono text-xs text-[#E6F0E8] break-all mt-1 select-all">{val}</div>
                  </div>
                  <CopyButton value={val} label="Copy" size="sm" />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="Fingerprint"
              title="Enter both message and secret key"
              description="Computes real Web Crypto HMAC-SHA256 and HMAC-SHA512 signatures offline."
            />
          )
        ) : digests['SHA-256'] ? (
          <div className="space-y-2.5">
            {ALGORITHMS.map((alg) => {
              const raw = digests[alg.id] ?? '';
              const formatted = uppercase ? raw.toUpperCase() : raw;
              const isMatch = matchedAlg?.id === alg.id;
              return (
                <div
                  key={alg.id}
                  className={`bg-[#0C100E] border rounded-[4px] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isMatch ? 'border-[#A3FF6F] bg-[#A3FF6F]/5' : 'border-[#1F2A23]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 font-mono text-[10px]">
                      <span className="font-semibold text-[#A3FF6F]">{alg.id}</span>
                      <span className="text-[#84958B]">{alg.bits}</span>
                      <span className="text-[#1F2A23]">·</span>
                      <span className="text-[#84958B]">{alg.note}</span>
                      {isMatch && (
                        <span className="px-1.5 py-0.5 rounded-[2px] bg-[#A3FF6F]/15 text-[#A3FF6F] border border-[#A3FF6F]/40">
                          VERIFIED MATCH
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-xs text-[#E6F0E8] break-all select-all">{formatted}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                    {alg.id === 'SHA-256' && sourceTab === 'file' && (
                      <a
                        href={`https://www.virustotal.com/gui/file/${raw}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1.5 text-[10px] font-mono bg-[#080A09] border border-[#1F2A23] text-[#45D6FF] hover:border-[#45D6FF]/50 rounded-[3px]"
                      >
                        VT Lookup ↗
                      </a>
                    )}
                    <CopyButton value={formatted} label="Copy" toastLabel={`${alg.id} copied`} size="sm" />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {sourceTab !== 'hmac' && (
          <div className="bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                Verify Expected Checksum
              </label>
              {normalizedCompare && (
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-[2px] border ${
                    matchedAlg
                      ? 'text-[#A3FF6F] border-[#A3FF6F]/40 bg-[#A3FF6F]/10'
                      : 'text-[#FF5555] border-[#FF5555]/40 bg-[#FF5555]/10'
                  }`}
                >
                  {matchedAlg ? `MATCH (${matchedAlg.id})` : 'NO MATCH'}
                </span>
              )}
            </div>
            <input
              type="text"
              value={compareHash}
              onChange={(e) => setCompareHash(e.target.value)}
              placeholder="Paste expected MD5 / SHA-1 / SHA-256 / SHA-512 hash..."
              className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-2 text-xs font-mono text-[#E6F0E8]"
            />
          </div>
        )}
      </div>
    </ToolShell>
  );
};
