import type { ReactNode } from "react";
import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";
import { VerifyButton } from "./Notes";
import { Entry, Panel, Switch } from "./Panel";

/** "on" works, "off" doesn't, and "idle" hasn't been tried or isn't wanted. */
type Light = "on" | "off" | "idle";
const WORDS: Record<Light, string> = { on: "На связи", off: "Не отвечает", idle: "Не спрашивали" };
const lightOf = (works: boolean | null): Light => (works === null ? "idle" : works ? "on" : "off");

const Source = ({ name, light, says, gives, children, below }: { name: string; light: Light; says?: string | null; gives: string; children: ReactNode; below?: ReactNode }) => (
  <div className={`source ${light}`}>
    <div className="setting">
      <div><b>{name}<i>{says || WORDS[light]}</i></b><small>{gives}</small></div>
      <div className="does">{children}</div>
    </div>
    {below}
  </div>
);

interface KeyProps {
  name: string;
  gives: string;
  light: Light;
  says?: string;
  saved: boolean;
  onGet: () => Promise<void>;
  onSave: (key: string) => Promise<boolean>;
  onClear: () => Promise<void>;
}

/** A site that wants a key: the key is asked for only while there is none. */
const Keyed = ({ name, gives, light, says, saved, onGet, onSave, onClear }: KeyProps) => (
  <Source name={name} gives={gives} light={light} says={says} below={!saved && <Entry secret placeholder="Вставьте ключ" button="Сохранить" busyText="Проверяем…" onSend={onSave} />}>
    {saved ? <button type="button" className="tab" onClick={() => void onClear()}>Удалить ключ</button>
      : <button type="button" className="tab" onClick={() => void onGet()}>Получить ключ</button>}
  </Source>
);

/** Where the numbers come from: whether each site answers, and what it needs from the person. */
export function Sources({ s: { csrep, leetify, steam, sitesNeedingCheck } }: { s: AppState }) {
  const waits = (host: string) => sitesNeedingCheck.includes(host);
  const csrepLight: Light = !csrep.enabled ? "idle" : waits("csrep.gg") ? "off" : lightOf(csrep.reachable);
  return (
    <Panel title="сайты и ключи" className="sources" hint="Ключи необязательны, хранятся у вас зашифрованными" tag={`${[csrepLight, waits("csst.at") ? "off" : lightOf(leetify.fallback.working), leetify.hasKey ? lightOf(leetify.reachable) : "idle", steam.hasKey ? "on" : "idle"].filter((l) => l === "on").length}/4 на связи`}>
      <Source name="CSRep" light={csrepLight} gives="Доверие и аномалии"
        says={!csrep.enabled ? "Выключен" : waits("csrep.gg") ? "Нужна проверка" : csrep.busy ? "Игроки в очереди" : null}>
        <VerifyButton host="csrep.gg" /><Switch label="Проверять игроков на CSRep" value={csrep.enabled} onChange={(on) => void bridge.setCsrepEnabled(on)} />
      </Source>
      <Source name="csst.at" light={waits("csst.at") ? "off" : lightOf(leetify.fallback.working)} gives="Aim, preaim, TTD, Premier, FACEIT" says={waits("csst.at") ? "Нужна проверка" : null}>
        <VerifyButton host="csst.at" />
      </Source>
      <Keyed name="Leetify" gives="История матчей и больше цифр" saved={leetify.hasKey} light={leetify.hasKey ? lightOf(leetify.reachable) : "idle"}
        says={leetify.hasKey ? undefined : "Без ключа"} onGet={() => bridge.openDeveloperPage()} onSave={(key) => bridge.setApiKey(key)} onClear={() => bridge.clearApiKey()} />
      <Keyed name="Steam" gives="Кто играет вместе: метка «пати»" saved={steam.hasKey} light={steam.hasKey ? "on" : "idle"}
        says={steam.hasKey ? "Ключ сохранён" : "Без ключа"} onGet={() => bridge.openSteamDeveloper()} onSave={(key) => bridge.setSteamApiKey(key)} onClear={() => bridge.clearSteamApiKey()} />
    </Panel>
  );
}
