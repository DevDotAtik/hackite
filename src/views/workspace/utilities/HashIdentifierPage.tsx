'use client';

import React, { useState } from 'react';
import { ToolShell } from '@/components/tool/ToolShell';
import { EmptyState } from '@/components/ui/EmptyState';
import { identifyHashExtended } from '@/lib/security/toolkit';

export const HashIdentifierPage: React.FC = () => {
  const [raw, setRaw] = useState('5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8');
  const candidates = identifyHashExtended(raw);

  return (
    <ToolShell toolId="hash-identifier" onReset={() => setRaw('')}>
      <div className="space-y-5">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-[10px] font-mono text-[#84958B]">
            <span>HASH STRING INPUT</span>
            <span className="tabular-nums">Length: {raw.trim().length} chars</span>
          </div>
          <input
            type="text"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="Paste hash (MD5, NTLM, SHA-1/256/512, bcrypt, Argon2, yescrypt, Django, phpass, Kerberos, NetNTLMv2...)"
            className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
          />
          <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
            {[
              ['SHA-256', '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8'],
              ['MD5 / NTLM', '5d41402abc4b2a76b9719d911017c592'],
              ['bcrypt', '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewY5lW2Q1iN2mQ2u'],
              ['WordPress phpass', '$P$B123456789012345678901234567890'],
              ['Django PBKDF2', 'pbkdf2_sha256$600000$saltsalt$hashvalue='],
              ['yescrypt', '$y$j9T$abc123$xyz789'],
            ].map(([label, val]) => (
              <button
                key={label}
                type="button"
                onClick={() => setRaw(val)}
                className="px-2 py-1 bg-[#080A09] border border-[#1F2A23] text-[#84958B] hover:text-[#A3FF6F] rounded-[2px] cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!raw.trim() ? (
          <EmptyState
            icon="KeyRound"
            title="Identify 25+ unknown hash formats offline"
            description="Detects raw digests, salted Unix shadow formats, bcrypt/Argon2/yescrypt/scrypt, WordPress, Django, PostgreSQL, Kerberos, and NetNTLMv2 with Hashcat/John modes."
          />
        ) : candidates.length === 0 ? (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-6 text-center font-mono text-xs text-[#84958B]">
            No known standard hash signature matched ({raw.trim().length} characters).
          </div>
        ) : (
          <div className="space-y-2.5">
            {candidates.map((c) => (
              <div
                key={c.name}
                className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-mono font-semibold text-[#E6F0E8]">{c.name}</span>
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded-[2px] border ${
                        c.confidence === 'HIGH'
                          ? 'text-[#A3FF6F] border-[#A3FF6F]/40 bg-[#A3FF6F]/10'
                          : c.confidence === 'MEDIUM'
                          ? 'text-[#F5C451] border-[#F5C451]/40 bg-[#F5C451]/10'
                          : 'text-[#84958B] border-[#1F2A23]'
                      }`}
                    >
                      {c.confidence}
                    </span>
                    <span className="text-[10px] font-mono text-[#84958B]">{c.bits}</span>
                  </div>
                  <p className="text-xs text-[#84958B] mt-1">{c.notes}</p>
                </div>
                <div className="flex items-center gap-2 font-mono text-[10px] shrink-0">
                  <span className="px-2 py-1 bg-[#080A09] border border-[#1F2A23] rounded-[2px] text-[#45D6FF]">
                    hashcat -m {c.hashcatMode}
                  </span>
                  <span className="px-2 py-1 bg-[#080A09] border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">
                    john: {c.johnFormat}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
