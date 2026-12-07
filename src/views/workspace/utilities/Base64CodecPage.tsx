'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { decodeBase64, encodeBase64 } from '@/lib/security/analyzers';
import { CodecId, runCodec } from '@/lib/security/toolkit';

const CODECS: { id: CodecId; label: string }[] = [
  { id: 'base64', label: 'Base64' },
  { id: 'base64url', label: 'Base64URL' },
  { id: 'url', label: 'URL %' },
  { id: 'hex', label: 'Hex' },
  { id: 'html', label: 'HTML Entities' },
  { id: 'binary', label: 'Binary' },
  { id: 'rot13', label: 'ROT13' },
  { id: 'defang', label: 'Defang/Refang' },
];

export const Base64CodecPage: React.FC = () => {
  const { consumePivot, pushToast } = useWorkbench();
  const [codec, setCodec] = useState<CodecId>('base64');
  const [mode, setMode] = useState<'encode' | 'decode'>('encode');
  const [input, setInput] = useState('operator:hackite-workbench');

  // Featured-card and cross-tool targets should populate the actual text input.
  useEffect(() => {
    const target = consumePivot('base64-codec');
    if (target) setInput(target);
  }, [consumePivot]);

  let output = '';
  let error = '';
  let hexPreview = '';
  let outBytes = 0;

  if (input) {
    try {
      if (codec === 'base64' || codec === 'base64url') {
        if (mode === 'encode') {
          output = encodeBase64(input, codec === 'base64url');
          outBytes = output.length;
        } else {
          const res = decodeBase64(input);
          output = res.output;
          outBytes = res.byteLength;
          hexPreview = res.hexPreview;
        }
      } else {
        output = runCodec(codec, mode, input);
        outBytes = new TextEncoder().encode(output).length;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : 'Invalid encoded input for this codec.';
    }
  }

  const inBytes = new TextEncoder().encode(input).length;

  const swap = () => {
    if (!output || error) return;
    setInput(output);
    setMode((m) => (m === 'encode' ? 'decode' : 'encode'));
    pushToast('Swapped output → input', 'info');
  };

  return (
    <ToolShell toolId="base64-codec" onReset={() => setInput('')}>
      <div className="space-y-4">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-3 space-y-3">
          <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
            {CODECS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCodec(c.id)}
                className={`px-2.5 py-1 rounded-[2px] border cursor-pointer transition-colors ${
                  codec === c.id
                    ? 'bg-[#121815] border-[#A3FF6F]/55 text-[#A3FF6F]'
                    : 'bg-[#030404] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1F2A23]/60">
            <div className="inline-flex bg-[#030404] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs">
              <button
                type="button"
                onClick={() => setMode('encode')}
                className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${
                  mode === 'encode' ? 'bg-[#A3FF6F] text-[#030404] font-semibold' : 'text-[#84958B]'
                }`}
              >
                {codec === 'defang' ? 'Defang →' : codec === 'rot13' ? 'Transform →' : 'Encode →'}
              </button>
              <button
                type="button"
                onClick={() => setMode('decode')}
                className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${
                  mode === 'decode' ? 'bg-[#45D6FF] text-[#030404] font-semibold' : 'text-[#84958B]'
                }`}
              >
                {codec === 'defang' ? '← Refang' : codec === 'rot13' ? '← Reverse' : '← Decode'}
              </button>
            </div>

            <button
              type="button"
              onClick={swap}
              disabled={!output || Boolean(error)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#030404] text-[#E6F0E8] disabled:opacity-40 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Swap</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between font-mono text-[10px] text-[#84958B]">
              <span>INPUT ({codec.toUpperCase()})</span>
              <span className="tabular-nums">{inBytes} B</span>
            </div>
            <textarea
              rows={9}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Enter text or encoded payload..."
              className="flex-1 w-full bg-[#030404] p-3.5 text-xs sm:text-[13px] font-mono text-[#E6F0E8] focus:outline-none resize-y"
            />
          </div>

          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between font-mono text-[10px] text-[#84958B]">
              <span>OUTPUT</span>
              <div className="flex items-center gap-2">
                <span className="tabular-nums">{outBytes} B</span>
                <CopyButton value={output} label="Copy" />
              </div>
            </div>
            {error ? (
              <div className="flex-1 bg-[#030404] p-4 font-mono text-xs text-[#FF5555]">
                [CODEC ERROR] {error}
              </div>
            ) : (
              <pre className="flex-1 bg-[#030404] p-3.5 text-xs sm:text-[13px] font-mono text-[#A3FF6F] whitespace-pre-wrap break-all min-h-[210px] overflow-y-auto select-all">
                {output || <span className="text-[#84958B]/55">Output updates live...</span>}
              </pre>
            )}
          </div>
        </div>

        {hexPreview && !error && (
          <div className="bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-3.5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] mb-1">
              Raw Decoded Bytes (Hex · first 48 B)
            </div>
            <div className="font-mono text-[11px] text-[#45D6FF] break-all">{hexPreview}</div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
