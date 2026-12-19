// The pieces the window's tabs are made of.

import { useState, type ReactNode } from "react";

/** A tab that isn't the lobby: its name over its sections. */
export const Sheet = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="sheet">
    <section className="frame"><div className="in"><h1 className="corners">{title}</h1><div className="rule" /><div className="sections">{children}</div></div></section>
  </main>
);

export const Section = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => (
  <section><h2>{title}</h2>{note && <p className="say">{note}</p>}{children}</section>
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
