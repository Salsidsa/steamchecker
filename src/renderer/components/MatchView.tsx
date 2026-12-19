import { useMemo, useState, type ReactNode } from "react";
import type { AppState } from "../../shared/types";
import { EmptyLobby, Lobby, usePicked } from "../board/Board";
import { boardOf, idOf, type Board } from "../board/model";
import { bridge } from "../bridge";
import { Entry } from "./Panel";
import { PlayerNumbers } from "./PlayerNumbers";

const AddPlayer = () => (
  <Entry placeholder="Проверить игрока: SteamID или ссылка на профиль" button="Проверить" busyText="Проверяем…" onSend={(text) => bridge.addPlayer(text)} />
);

/** The "Лобби" tab: the list and the dossier, checking a player by hand, and every number of the picked one. */
export function MatchView({ s }: { s: AppState }) {
  const b = useMemo(() => boardOf(s), [s]);
  const below = <>{s.game.hint && <p className="say">{s.game.hint}</p>}{s.game.source === "steam" && <AddPlayer />}</>;
  return b.players.length ? <Players s={s} b={b} below={below} /> : <EmptyLobby text={b.empty}>{below}</EmptyLobby>;
}

function Players({ s, b, below }: { s: AppState; b: Board; below: ReactNode }) {
  const picked = usePicked(b.players), { p } = picked;
  const [open, setOpen] = useState(false);
  const row = s.lobby.rows.find((r) => idOf(r) === p.id);
  return (
    <>
      <Lobby b={b} picked={picked} below={below} actions={row && (
        <>
          <button type="button" className="tab wide" onClick={() => setOpen(true)}>Все цифры</button>
          {p.manual && <button type="button" className="tab wide" onClick={() => void bridge.removePlayer(p.id)}>Убрать из списка</button>}
        </>
      )} />
      {open && row && <PlayerNumbers r={row} onClose={() => setOpen(false)} />}
    </>
  );
}
