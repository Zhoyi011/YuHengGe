import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { subscribeToToasts, ToastItem } from '../utils/toast';

export default function ToastHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const timers = new Map<string, number>();

    const unsubscribe = subscribeToToasts((item) => {
      setToasts((prev) => {
        const next = prev.filter((t) => t.message !== item.message);
        return [...next.slice(-3), item];
      });

      const timer = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
        timers.delete(item.id);
      }, 3600);

      timers.set(item.id, timer);
    });

    return () => {
      unsubscribe();
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const dismiss = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <div
      aria-live="polite"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[90] w-full max-w-md px-3 pointer-events-none flex flex-col gap-2 pt-safe"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const styles =
            toast.variant === 'success'
              ? 'bg-emerald-950/95 text-emerald-50 border-emerald-700/60'
              : toast.variant === 'error'
                ? 'bg-rose-950/95 text-rose-50 border-rose-700/60'
                : toast.variant === 'warning'
                  ? 'bg-amber-950/95 text-amber-50 border-amber-700/60'
                  : 'bg-zinc-900/95 text-zinc-50 border-zinc-700/60';

          const Icon =
            toast.variant === 'success'
              ? CheckCircle2
              : toast.variant === 'error'
                ? AlertCircle
                : toast.variant === 'warning'
                  ? AlertTriangle
                  : Info;

          const iconColor =
            toast.variant === 'success'
              ? 'text-emerald-400'
              : toast.variant === 'error'
                ? 'text-rose-400'
                : toast.variant === 'warning'
                  ? 'text-amber-400'
                  : 'text-indigo-400';

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className={`pointer-events-auto rounded-2xl border backdrop-blur-md shadow-xl px-4 py-3 flex items-start gap-2.5 text-xs font-medium leading-relaxed ${styles}`}
            >
              <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconColor}`} />
              <span className="flex-1 break-words">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                className="p-0.5 rounded-lg opacity-70 hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
