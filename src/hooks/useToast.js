// One toast for a screen that reports both good news and failed actions.
// setToast shows the green tick, showError the red mark; the newest one wins.
//
//   const { toastProps, setToast, showError } = useToast();
//   // In render:
//   <Toast {...toastProps} />
//
// A screen that only reports errors can use useErrorToast instead.
import { useState, useCallback } from 'react';

export function useToast() {
  const [toast, setState] = useState(null);
  const setToast = useCallback((message) => setState(message ? { message, variant: 'success' } : null), []);
  const showError = useCallback((message) => setState({ message: message || 'Something went wrong.', variant: 'error' }), []);
  const onClose = useCallback(() => setState(null), []);
  return { toastProps: { message: toast?.message, variant: toast?.variant, open: !!toast, onClose }, setToast, showError };
}
