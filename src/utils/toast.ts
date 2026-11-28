export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

type ToastListener = (item: ToastItem) => void;

const listeners = new Set<ToastListener>();

function inferToastVariant(message: string): ToastVariant {
  if (/失败|错误|异常|禁言|拒绝|无法/.test(message)) {
    return 'error';
  }
  if (/请先|请输入|请填写|必须|至少|限投|已经报名/.test(message)) {
    return 'warning';
  }
  if (/成功|已重置|已发送|已选定|打卡|✨|🎉|🎁|✅/.test(message)) {
    return 'success';
  }
  return 'info';
}

export function subscribeToToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showAppToast(message: string, variant?: ToastVariant): void {
  const cleanMessage = String(message || '').trim();
  if (!cleanMessage) return;

  const item: ToastItem = {
    id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    message: cleanMessage,
    variant: variant || inferToastVariant(cleanMessage),
  };

  listeners.forEach((listener) => {
    try {
      listener(item);
    } catch {
      // ignore listener errors
    }
  });
}
