// The pieces the window's panels are made of: each panel is a little window of an old desktop, its name in the title bar.

import { useState, type ReactNode } from "react";

export const Panel = ({ title, tag, hint, className = "", children }: { title: string; tag?: ReactNode; hint?: string; className?: string; children: ReactNode }) => (
  <section className={`win ${className}`}><h2 title={hint}>{title}{tag != null && <span>{tag}</span>}</h2><div className="in">{children}</div></section>
);

/** One setting: what it is on the left, what to do with it on the right. */
export const Setting = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <div className="setting"><div><b>{label}</b>{hint && <small>{hint}</small>}</div><div className="does">{children}</div></div>
);

/** Two or more answers side by side, the chosen one filled. */
export function Choice<T extends string | boolean>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={text} type="button" aria-pressed={v === value} onClick={() => v !== value && onChange(v)}>{text}</button>)}
    </div>
  );
}

export const Switch = (p: { label: string; value: boolean; onChange: (on: boolean) => void }) => <Choice {...p} options={[[true, "вкл"], [false, "выкл"]]} />;

/** A line of text to send with Enter or the button; cleared once `onSend` took it. */
export function Entry({ placeholder, button, busyText, secret, onSend }: { placeholder: string; button: string; busyText: string; secret?: boolean; onSend: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [seen, setSeen] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      if (await onSend(text)) setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="entry">
      <input type={secret && !seen ? "password" : "text"} autoComplete="off" spellCheck={false} placeholder={placeholder} aria-label={placeholder} value={text}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void send()} />
      {secret && text && <button type="button" className="tab" onClick={() => setSeen(!seen)}>{seen ? "Скрыть" : "Показать"}</button>}
      <button type="button" className="tab" disabled={!text.trim() || busy} onClick={() => void send()}>{busy ? busyText : button}</button>
    </div>
  );
}
