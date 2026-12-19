import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";
import { Entry, Section, Setting, Sheet } from "./Panel";

interface KeyProps {
  title: string;
  about: string;
  link: string;
  onLink: () => Promise<void>;
  saved: boolean;
  state: string;
  onSave: (key: string) => Promise<boolean>;
  onClear: () => Promise<void>;
}

const Key = ({ title, about, link, onLink, saved, state, onSave, onClear }: KeyProps) => (
  <Section title={title} note={<>{about} Получить: <button type="button" className="link" onClick={() => void onLink()}>{link}</button></>}>
    <Setting label={state} hint={saved ? "Хранится на этом компьютере, зашифрован средствами Windows." : undefined}>
      {saved && <button type="button" className="tab" onClick={() => void onClear()}>Удалить</button>}
    </Setting>
    {!saved && <Entry secret placeholder="Вставьте ключ" button="Сохранить" busyText="Проверяем…" onSend={onSave} />}
  </Section>
);

/** The "Ключи" tab. Both keys are optional. */
export function KeysView({ s: { leetify, steam } }: { s: AppState }) {
  return (
    <Sheet title="ключи">
      <Key title="Leetify" saved={leetify.hasKey} link="leetify.com/app/developer" onLink={() => bridge.openDeveloperPage()}
        about="Необязательно. Добавляет историю матчей и больше цифр. Без ключа они берутся с csst.at."
        state={leetify.hasKey ? (leetify.reachable === false ? "Сохранён, но Leetify не отвечает" : "Сохранён") : leetify.needsKey ? "Не задан, а без него Leetify не отвечает" : "Не задан"}
        onSave={(key) => bridge.setApiKey(key)} onClear={() => bridge.clearApiKey()} />
      <Key title="Steam Web API" saved={steam.hasKey} link="steamcommunity.com/dev/apikey" onLink={() => bridge.openSteamDeveloper()}
        about="Необязательно. Показывает, кто в лобби играет вместе: у них будет метка «пати»."
        state={steam.hasKey ? "Сохранён" : "Не задан"} onSave={(key) => bridge.setSteamApiKey(key)} onClear={() => bridge.clearSteamApiKey()} />
    </Sheet>
  );
}
