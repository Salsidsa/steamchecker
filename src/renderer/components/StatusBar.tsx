import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";
import leetifyBadge from "../../../assets/Leetify-Badge-White-Small.png";

/** "on" works, "off" doesn't, and "idle" hasn't been tried or isn't wanted. */
type Light = "on" | "off" | "idle";

/** The window's bottom line: the game and the sites, and the badge Leetify asks for. */
export function StatusBar({ s }: { s: AppState }) {
  const site = (works: boolean | null): Light => (works === null ? "idle" : works ? "on" : "off");
  const csrepCheck = s.sitesNeedingCheck.includes("csrep.gg");
  const lights: [name: string, light: Light, says: string][] = [
    ["CS2", s.game.running ? "on" : "idle", s.game.running ? "запущена" : "не запущена"],
    ["csst.at", site(s.leetify.fallback.working), s.leetify.fallback.reason ?? ""],
    ["CSRep", !s.csrep.enabled ? "idle" : csrepCheck ? "off" : site(s.csrep.reachable), !s.csrep.enabled ? "выключен" : csrepCheck ? "нужна проверка" : s.csrep.busy ? "игроки в очереди" : ""],
    ["Leetify", s.leetify.needsKey ? "idle" : site(s.leetify.reachable), s.leetify.needsKey ? "без ключа" : ""],
  ];
  const WORDS: Record<Light, string> = { on: "на связи", off: "не отвечает", idle: "ещё не спрашивали" };
  return (
    <>
      <div className="lights">{lights.map(([name, light, says]) => <span key={name} className={light} title={`${name}: ${says || WORDS[light]}`}>{name}{says && light !== "on" && ` ${says.length < 24 ? says : ""}`}</span>)}</div>
      <button type="button" className="badge" onClick={() => void bridge.openLeetify()} title="Data Provided by Leetify"><img src={leetifyBadge} alt="Data Provided by Leetify" /></button>
    </>
  );
}
