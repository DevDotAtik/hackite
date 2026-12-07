'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
}

export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({ value, size = 192, className = '' }) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!value) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: {
        dark: '#030404',
        light: '#E6F0E8',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!active) return;
        setDataUrl(url);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'QR render error');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (error) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex items-center justify-center rounded-[4px] border border-[#FF5A5A]/40 bg-[#080A09] p-3 text-center text-[11px] font-mono text-[#FF5A5A] ${className}`}
      >
        {error}
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex items-center justify-center rounded-[4px] border border-[#1F2A23] bg-[#080A09] text-[11px] font-mono text-[#84958B] ${className}`}
      >
        Generating QR...
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="AirLink Pairing QR Code"
      className={`rounded-[4px] border border-[#1F2A23] bg-[#E6F0E8] ${className}`}
    />
  );
};
