/**
 * src/hooks/useRestoreFocus.ts
 *
 * Restores focus after a dialog flow leaves the DOM.
 */
import { useEffect } from "react";

export const useRestoreFocus = (opener: HTMLElement | null) => {
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    },
    [opener]
  );
};
