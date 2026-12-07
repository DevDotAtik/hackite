'use client';

import React from 'react';

interface BrandMarkProps {
  compact?: boolean;
  size?: 'sm' | 'md' | 'lg';
  dotted?: boolean;
  showSubtitle?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  compact = false,
  size = 'md',
  dotted = false,
  showSubtitle = false,
  className = '',
}) => {
  const iconSize = size === 'sm' ? 'w-6 h-6' : size === 'lg' ? 'w-8 h-8' : 'w-7 h-7';
  const textSize = size === 'sm' ? 'text-[13px]' : size === 'lg' ? 'text-base' : 'text-[14px]';

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <div
        className={`${iconSize} relative flex items-center justify-center rounded-[3px] bg-[#0C100E] border border-[#1F2A23] shrink-0`}
      >
        <svg viewBox="0 0 28 28" className="w-[78%] h-[78%]" fill="none" aria-hidden="true">
          {/* Corner reticle ticks */}
          <path
            d="M8.5 3H3v5.5M19.5 3H25v5.5M3 19.5V25h5.5M25 19.5V25h-5.5"
            stroke="#A3FF6F"
            strokeWidth="1.8"
            strokeLinecap="square"
          />
          {/* Inner tactical diamond */}
          <polygon
            points="14,6.5 21.5,14 14,21.5 6.5,14"
            stroke="#E6F0E8"
            strokeWidth="1.35"
            strokeOpacity="0.9"
          />
          {/* Crosshair hairlines */}
          <path
            d="M14 9.5v1.6M14 16.9v1.6M9.5 14h1.6M16.9 14h1.6"
            stroke="#45D6FF"
            strokeWidth="1.2"
          />
          {/* Phosphor center node */}
          <rect x="12.5" y="12.5" width="3" height="3" fill="#A3FF6F" />
        </svg>
      </div>

      {!compact && (
        <div className="flex flex-col leading-none">
          <span
            className={`${textSize} font-bold tracking-[0.16em] text-[#E6F0E8] font-mono`}
          >
            {dotted ? (
              <>
                Hack.<span className="text-[#A3FF6F]">I.T.E</span>
              </>
            ) : (
              <>
                Hack<span className="text-[#A3FF6F]">ITE</span>
              </>
            )}
          </span>
          {(size !== 'sm' || showSubtitle) && (
            <span className="text-[9px] font-mono tracking-[0.16em] text-[#84958B] mt-1 uppercase">
              Intelligence Tools Explorer
            </span>
          )}
        </div>
      )}
    </div>
  );
};
