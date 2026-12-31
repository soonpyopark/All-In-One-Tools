import { useState } from 'react';

export function useToast() {
  const [message, setMessage] = useState(null);

  function toast(next) {
    setMessage(next);
    window.setTimeout(() => setMessage(null), 3200);
  }

  const node = message ? <div className="toast">{message}</div> : null;
  return { toast, node };
}
