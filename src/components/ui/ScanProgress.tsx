'use client';

import React from 'react';

interface ScanProgressProps {
  label: string;
  sublabel?: string;
}

export const ScanProgress: React.FC<ScanProgressProps> = ({ label, sublabel }) => {
  return (
    <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-3 font-mono text-xs">
        <div className="flex items-center gap-2 text-[#E6F0E8] min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#A3FF6F] animate-status-dot shrink-0" />
          <span className="truncate">{label}</span>
        </div>
        <span className="text-[10px] tracking-widest text-[#A3FF6F] shrink-0 uppercase">
          RUNNING
        </span>
      </div>
      <div className="relative h-1 w-full bg-[#030404] overflow-hidden rounded-[1px] border border-[#1F2A23]/60">
        <div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#A3FF6F] to-[#45D6FF] animate-scan-sweep" />
      </div>
      {sublabel && (
        <p className="text-[11px] font-mono text-[#84958B] truncate">{sublabel}</p>
      )}
    </div>
  );
};
