/**
 * src/components/ModalShell.tsx
 *
 * Shared centered-modal backdrop + panel used by EntryEditModal and
 * SeasonsCompletedPrompt. `panelClassName` carries the panel-specific
 * sizing/spacing classes each caller needs.
 */
import { useLayoutEffect, useRef } from "react";

interface ModalShellProps {
  labelledBy: string;
  panelClassName: string;
  /** Closes the modal. Wired to a click on the backdrop (not the panel). */
  onClose: () => void;
  /**
   * Whether a backdrop click may dismiss. Callers set this false while a
   * mutation is in flight, so a stray click can't unmount the modal between
   * a save starting and its follow-up step rendering.
   */
  dismissible?: boolean;
  children: React.ReactNode;
}

const getTabStops = (dialog: HTMLElement) =>
  Array.from(
    dialog.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex]"
    )
  ).filter((element) => {
    if (
      element.tabIndex < 0 ||
      element.matches(":disabled, input[type=hidden]") ||
      element.closest("[inert], [hidden]") ||
      getComputedStyle(element).visibility !== "visible"
    ) {
      return false;
    }
    for (
      let ancestor: HTMLElement | null = element;
      ancestor && ancestor !== dialog;
      ancestor = ancestor.parentElement
    ) {
      if (getComputedStyle(ancestor).display === "none") return false;
    }
    return true;
  });

export const ModalShell = ({
  labelledBy,
  panelClassName,
  onClose,
  dismissible = true,
  children,
}: ModalShellProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Where the press started. A `click` is dispatched on the nearest common
  // ancestor of its mousedown and mouseup targets, so a drag that begins
  // inside the panel — selecting text in the review box — and releases over
  // the backdrop reports the backdrop as `event.target`. Checking the click
  // target alone would treat that as a dismiss and throw away the edit.
  const pressStartedOn = useRef<EventTarget | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    (getTabStops(dialog)[0] ?? dialog).focus();

    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;

      const tabStops = getTabStops(dialog);
      const active = document.activeElement;
      const first = tabStops[0];
      const last = tabStops.at(-1);
      const edge = event.shiftKey ? first : last;
      const wrapTo = event.shiftKey ? last : first;

      if (!active || !dialog.contains(active) || active === dialog || !edge) {
        event.preventDefault();
        (wrapTo ?? dialog).focus();
      } else if (active === edge) {
        event.preventDefault();
        wrapTo?.focus();
      } else if (!tabStops.some((element) => element === active)) {
        const direction = event.shiftKey
          ? Node.DOCUMENT_POSITION_PRECEDING
          : Node.DOCUMENT_POSITION_FOLLOWING;
        const ordered = event.shiftKey ? tabStops.reverse() : tabStops;
        const next = ordered.find(
          (element) => active.compareDocumentPosition(element) & direction
        );
        event.preventDefault();
        (next ?? wrapTo)?.focus();
      }
    };

    document.addEventListener("keydown", trapTab);
    return () => document.removeEventListener("keydown", trapTab);
  }, []);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      tabIndex={-1}
      // Deliberately no backdrop-blur. A backdrop-filter on a full-viewport
      // fixed element makes the compositor re-blur everything behind it on
      // every frame the overlay repaints — and behind this sits the profile
      // grid: a dozen cover images, each card its own compositing layer. That
      // turned scrolling inside the panel into a slideshow. A flat scrim costs
      // nothing and reads the same.
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        pressStartedOn.current = event.target;
      }}
      onClick={(event) => {
        if (!dismissible) return;
        if (
          event.target === event.currentTarget &&
          pressStartedOn.current === event.currentTarget
        ) {
          onClose();
        }
      }}
    >
      <div
        // overscroll-contain stops a scroll that reaches the panel's end from
        // chaining into the page behind it.
        className={`overscroll-contain rounded-xl border border-zinc-800 bg-neutral-900 shadow-2xl ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};
