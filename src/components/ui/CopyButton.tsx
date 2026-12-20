'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';

interface CopyButtonProps {
  value: string;
  label?: string;
  toastLabel?: string;
  size?: 'xs' | 'sm';
  className?: string;
}

export const CopyButton: React.FC<CopyButtonProps> = ({
  value,
  label,
  toastLabel = 'Copied to clipboard',
  size = 'xs',
  className = '',
}) => {
  const [copied, setCopied] = useState(false);
  const { pushToast } = useWorkbench();

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      pushToast(toastLabel, 'success');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      const el = document.createElement('textarea');
      el.value = value;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      pushToast(toastLabel, 'success');
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      disabled={!value}
      title={label ?? 'Copy'}
      className={`inline-flex items-center gap-1.5 font-mono border rounded-[3px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        copied
          ? 'border-[#34D399]/60 bg-[#34D399]/10 text-[#34D399]'
          : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] hover:border-[#2C3645]'
      } ${size === 'sm' ? 'px-2.5 py-1.5 text-[11px]' : 'px-2 py-1 text-[10px]'} ${className}`}
    >
      {copied ? <Check className="w-3 h-3 text-[#34D399]" /> : <Copy className="w-3 h-3" />}
      {label && <span>{copied ? 'COPIED' : label}</span>}
    </button>
  );
};
