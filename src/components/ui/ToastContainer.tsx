'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useWorkbench();

  const iconFor = (tone: string) => {
    switch (tone) {
      case 'success':
        return <CheckCircle2 className="w-4 h-4 text-[#A3FF6F] shrink-0" />;
      case 'warn':
        return <AlertTriangle className="w-4 h-4 text-[#F5C451] shrink-0" />;
      case 'error':
        return <XCircle className="w-4 h-4 text-[#FF5555] shrink-0" />;
      default:
        return <Info className="w-4 h-4 text-[#45D6FF] shrink-0" />;
    }
  };

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-xs pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-auto flex items-start gap-2.5 bg-[#0C100E] border border-[#1F2A23] shadow-[0_12px_32px_rgba(0,0,0,0.65)] rounded-[4px] px-3 py-2.5"
          >
            <div className="mt-0.5">{iconFor(toast.tone)}</div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[#E6F0E8] font-mono leading-snug">
                {toast.message}
              </p>
              {toast.detail && (
                <p className="text-[11px] text-[#84958B] mt-0.5 truncate">{toast.detail}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="text-[#84958B] hover:text-[#E6F0E8] p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
