import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Button } from "./components/Button";
import "./ProviderSettings.css";

export async function closeProviderDialog(element: HTMLDialogElement | null) {
  if (!element?.open || element.dataset.closing) return;
  if (typeof element.animate === "function" && element.closest('[data-motion="full"]')) {
    const start = getComputedStyle(element);
    const opacity = start.opacity;
    const transform = start.transform;
    element.dataset.closing = "true";
    const keyframes = [{ opacity, transform }, { opacity: 0, transform: "scale(0.96)" }];
    await element.animate(keyframes, { duration: 120, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
  }
  if (element.open) element.close();
}

export function DeleteDialog({ copy, name, saving, error, onDismiss, onConfirm }: {
  copy: { remove: string; confirm: string; cancel: string; deleteMessage: (name: string) => string };
  name: string;
  saving: boolean;
  error: string;
  onDismiss: () => void;
  onConfirm: () => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  return (
    <dialog ref={dialog} className="provider-add-dialog provider-delete-dialog personal-settings"
      onMouseDown={startWindowDragFromDialogBackdrop}
      aria-labelledby="delete-title" aria-describedby="delete-message"
      onCancel={(event) => { event.preventDefault(); if (!saving) void closeProviderDialog(dialog.current); }}
      onClose={(event) => { if (!event.currentTarget.open) onDismiss(); }}>
      <h2 id="delete-title">{copy.remove}</h2>
      <p id="delete-message">{copy.deleteMessage(name)}</p>
      {error && <p className="personal-hint" role="alert">{error}</p>}
      <div className="personal-actions provider-form-actions">
        <Button autoFocus disabled={saving} onClick={() => void closeProviderDialog(dialog.current)}>{copy.cancel}</Button>
        <Button className="provider-confirm-delete" disabled={saving} onClick={async () => {
          if (!dialog.current?.open || dialog.current.dataset.closing) return;
          if (await onConfirm()) void closeProviderDialog(dialog.current);
        }}>{copy.confirm}</Button>
      </div>
    </dialog>
  );
}

export function startWindowDragFromDialogBackdrop(event: ReactMouseEvent<HTMLDialogElement>) {
  const overTitlebarCaption = event.clientY < 44
    && event.clientX >= 38
    && event.clientX < window.innerWidth - 132;
  if (event.target !== event.currentTarget || event.button !== 0 || !overTitlebarCaption || !isTauri()) return;
  void getCurrentWindow().startDragging().catch(console.error);
}
