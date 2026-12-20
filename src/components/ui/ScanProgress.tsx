'use client';

import React from 'react';

interface ScanProgressProps {
  label: string;
  sublabel?: string;
}

export const ScanProgress: React.FC<ScanProgressProps> = ({ label, sublabel }) => {
  return (
    <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-3 font-mono text-xs">
        <div className="flex items-center gap-2 text-[#E8EDF4] min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#34D399] animate-status-dot shrink-0" />
          <span className="truncate">{label}</span>
        </div>
        <span className="text-[10px] tracking-widest text-[#34D399] shrink-0 uppercase">
          RUNNING
        </span>
      </div>
      <div className="relative h-1 w-full bg-[#07080B] overflow-hidden rounded-[1px] border border-[#222B38]/60">
        <div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#34D399] to-[#45D6FF] animate-scan-sweep" />
      </div>
      {sublabel && (
        <p className="text-[11px] font-mono text-[#8C96A6] truncate">{sublabel}</p>
      )}
    </div>
  );
};
