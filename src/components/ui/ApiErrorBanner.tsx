'use client';

import React from 'react';
import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';

interface ApiErrorBannerProps {
  message: string;
  hint?: string;
  onRetry?: () => void;
  externalUrl?: string;
  externalLabel?: string;
}

export const ApiErrorBanner: React.FC<ApiErrorBannerProps> = ({
  message,
  hint,
  onRetry,
  externalUrl,
  externalLabel = 'Check externally',
}) => (
  <div
    role="alert"
    className="bg-[#FF5555]/10 border border-[#FF5555]/40 border-l-2 border-l-[#FF5555] rounded-[4px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
  >
    <div className="flex items-start gap-2.5 min-w-0">
      <AlertTriangle className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
      <div className="space-y-1 min-w-0">
        <div className="text-xs font-mono text-[#FF5555] break-words">{message}</div>
        {hint && <p className="text-[11px] text-[#84958B] leading-snug">{hint}</p>}
      </div>
    </div>
    <div className="flex items-center gap-2 shrink-0">
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono bg-[#080A09] border border-[#1F2A23] hover:border-[#A3FF6F]/50 text-[#E6F0E8] rounded-[3px] cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Retry</span>
        </button>
      )}
      {externalUrl && (
        <a
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono bg-[#080A09] border border-[#1F2A23] hover:border-[#45D6FF]/50 text-[#45D6FF] rounded-[3px]"
        >
          <span>{externalLabel}</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      )}
    </div>
  </div>
);
