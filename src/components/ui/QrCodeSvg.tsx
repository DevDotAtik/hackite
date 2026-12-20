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
        dark: '#07080B',
        light: '#E8EDF4',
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
        className={`flex items-center justify-center rounded-[4px] border border-[#FF5A5A]/40 bg-[#0D1015] p-3 text-center text-[11px] font-mono text-[#FF5A5A] ${className}`}
      >
        {error}
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex items-center justify-center rounded-[4px] border border-[#222B38] bg-[#0D1015] text-[11px] font-mono text-[#8C96A6] ${className}`}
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
      className={`rounded-[4px] border border-[#222B38] bg-[#E8EDF4] ${className}`}
    />
  );
};
