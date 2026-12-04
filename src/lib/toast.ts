export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export type ShowToastFn = (message: string, options?: ToastOptions) => void;
