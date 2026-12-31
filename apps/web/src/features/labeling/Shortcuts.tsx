import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/** True while someone is typing, so single-key shortcuts must stay quiet. */
export function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !["checkbox", "radio", "button", "range", "file"].includes(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

export function Shortcuts({ open, keys, onClose }: { open: boolean; keys: ReadonlyArray<readonly [string, string]>; onClose: () => void }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) box.current?.showModal();
    else box.current?.close();
  }, [open]);
  return (
    <dialog ref={box} className="sorot-shortcuts" aria-label={t("work:adv.shortcuts")} onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("work:adv.shortcuts")}</h2>
      <dl>
        {keys.map(([key, meaning]) => (
          <div key={meaning}>
            <dt>
              <kbd>{key}</kbd>
            </dt>
            <dd>{t(`work:adv.keys.${meaning}`)}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="sorot-btn" onClick={onClose}>
        {t("common:close")}
      </button>
    </dialog>
  );
}
