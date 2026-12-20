'use client';

import React from 'react';
import { ToolIcon } from '@/components/ui/ToolIcon';

interface EmptyStateProps {
  icon: string;
  title: string;
  description: string;
  samples?: { label: string; value: string }[];
  onSelectSample?: (value: string) => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  samples,
  onSelectSample,
}) => {
  return (
    <div className="bg-[#11151C]/60 border border-dashed border-[#222B38] rounded-[4px] px-6 py-12 text-center bg-tactical-grid-sm">
      <div className="w-10 h-10 mx-auto mb-3.5 rounded-[4px] bg-[#0D1015] border border-[#222B38] flex items-center justify-center text-[#8C96A6]">
        <ToolIcon name={icon} className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-medium text-[#E8EDF4]">{title}</h3>
      <p className="text-xs text-[#8C96A6] mt-1 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {samples && samples.length > 0 && onSelectSample && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] mr-1">
            Presets:
          </span>
          {samples.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => onSelectSample(s.value)}
              className="px-2.5 py-1 text-[11px] font-mono bg-[#0D1015] border border-[#222B38] text-[#E8EDF4] hover:border-[#34D399]/60 hover:text-[#34D399] rounded-[3px] transition-colors cursor-pointer"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
