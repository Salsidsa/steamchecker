import { useState } from "react";
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Loader2, Trash2 } from "lucide-react";
import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";

export function KeysView({ s }: { s: AppState }) {
  return (
    <>
      <ApiKeySection
        title="Ключ API Leetify"
        description="Необязательно. Даёт рейтинги Leetify, историю матчей и оценку репутации. Без ключа Leetify сейчас не отвечает — тогда статистика берётся с csst.at. Ключ бесплатный."
        linkLabel="leetify.com/app/developer"
        onOpenLink={() => bridge.openDeveloperPage()}
        hasKey={s.leetify.hasKey}
        statusLabel={
          !s.leetify.hasKey
            ? s.leetify.needsKey ? "Не задан · Leetify требует ключ" : "Не задан (лимиты)"
            : s.leetify.reachable === false
              ? "Сохранён · недоступен"
              : "Сохранён · работает"
        }
        statusTone={!s.leetify.hasKey ? (s.leetify.needsKey ? "bad" : "neutral") : s.leetify.reachable === false ? "bad" : "ok"}
        placeholder="Вставьте ключ API Leetify"
        savingLabel="Проверяем…"
        onSave={(k) => bridge.setApiKey(k)}
        onClear={() => bridge.clearApiKey()}
      />

      <ApiKeySection
        title="Ключ Steam Web API"
        description="Необязательно. Нужен, чтобы находить группы друзей Steam в лобби и видеть, кто играет пати."
        linkLabel="steamcommunity.com/dev/apikey"
        onOpenLink={() => bridge.openSteamDeveloper()}
        hasKey={s.steam.hasKey}
        statusLabel={s.steam.hasKey ? "Сохранён · работает" : "Необязательно · не задан"}
        statusTone={s.steam.hasKey ? "ok" : "neutral"}
        placeholder="Вставьте ключ Steam Web API"
        savingLabel="Сохраняем…"
        onSave={(k) => bridge.setSteamApiKey(k)}
        onClear={() => bridge.clearSteamApiKey()}
      />

      <ApiKeySection
        title="Ключ CSRep API"
        description="Нужен для данных csrep.gg, если сайт не пропускает программу через проверку Cloudflare (так бывает с мобильного интернета и VPN). Получить: войдите на csrep.gg через Steam → Docs / API → API Request Form."
        linkLabel="csrep.gg/docs/api-request"
        onOpenLink={() => bridge.openCsrepApiPage()}
        hasKey={s.csrep.hasApiKey}
        statusLabel={
          !s.csrep.hasApiKey
            ? "Не задан"
            : s.csrep.reachable === false
              ? "Сохранён · ошибка"
              : s.csrep.reachable === true
                ? "Сохранён · работает"
                : "Сохранён"
        }
        statusTone={!s.csrep.hasApiKey ? "neutral" : s.csrep.reachable === false ? "bad" : "ok"}
        placeholder="Вставьте ключ CSRep API"
        savingLabel="Сохраняем…"
        onSave={(k) => bridge.setCsrepApiKey(k)}
        onClear={() => bridge.clearCsrepApiKey()}
      />

      <ApiKeySection
        title="CSRep.GG через FlareSolverr (необязательно)"
        description="Обычно не нужно: csrep.gg открывается во встроенном Chromium. Укажите адрес своего FlareSolverr, только если хотите ходить на csrep.gg через него."
        linkLabel="csrep.gg"
        onOpenLink={() => bridge.openCsrepPlayer("76561198149190660")}
        hasKey={s.csrep.hasProxy}
        statusLabel={
          !s.csrep.hasProxy
            ? "Не используется"
            : s.csrep.reachable === false
              ? "Сохранён · недоступен"
              : s.csrep.proxyUrl
                ? `Сохранён · ${s.csrep.proxyUrl}`
                : "Сохранён · работает"
        }
        statusTone={!s.csrep.hasProxy ? "neutral" : s.csrep.reachable === false ? "bad" : "ok"}
        placeholder="http://localhost:8191"
        savingLabel="Сохраняем…"
        onSave={(url) => bridge.setFlaresolverrUrl(url)}
        onClear={() => bridge.clearFlaresolverrUrl()}
      />

      <ApiKeySection
        title="Ключ FACEIT Data API"
        description="Необязательно. Берёт уровень и Elo FACEIT напрямую у FACEIT, если их нет ни у Leetify, ни на csst.at."
        linkLabel="developers.faceit.com"
        onOpenLink={() => bridge.openFaceitDeveloper()}
        hasKey={s.faceit.hasKey}
        statusLabel={
          !s.faceit.hasKey
            ? "Необязательно · не задан"
            : s.faceit.reachable === false
              ? "Сохранён · недоступен"
              : "Сохранён · работает"
        }
        statusTone={!s.faceit.hasKey ? "neutral" : s.faceit.reachable === false ? "bad" : "ok"}
        placeholder="Вставьте server-side ключ FACEIT"
        savingLabel="Сохраняем…"
        onSave={(k) => bridge.setFaceitApiKey(k)}
        onClear={() => bridge.clearFaceitApiKey()}
      />
    </>
  );
}

interface ApiKeySectionProps {
  title: string;
  description: string;
  linkLabel: string;
  onOpenLink: () => Promise<void>;
  hasKey: boolean;
  statusLabel: string;
  statusTone: "ok" | "bad" | "neutral";
  placeholder: string;
  savingLabel: string;
  onSave: (key: string) => Promise<boolean>;
  onClear: () => Promise<void>;
}

function ApiKeySection({
  title,
  description,
  linkLabel,
  onOpenLink,
  hasKey,
  statusLabel,
  statusTone,
  placeholder,
  savingLabel,
  onSave,
  onClear,
}: ApiKeySectionProps) {
  const [value, setValue] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSave = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    try {
      if (await onSave(value)) setValue("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <KeyRound size={15} />
            <span>{title}</span>
          </h2>
          <p className="panel-desc">
            {description}{" "}
            <button type="button" className="link-btn" onClick={() => void onOpenLink()}>
              <span>{linkLabel}</span>
              <ExternalLink size={12} />
            </button>
          </p>
        </div>

        <span className={`key-status-badge ${statusTone === "neutral" ? "" : statusTone}`}>
          {statusTone === "ok" && <Check size={12} />}
          <span>{statusLabel}</span>
        </span>
      </div>

      {hasKey ? (
        <div className="row" style={{ justifyContent: "space-between", paddingTop: 4 }}>
          <span className="small muted">Хранится в локальных настройках, зашифрован средствами Windows.</span>
          <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => void onClear()}>
            <Trash2 size={13} />
            <span>Удалить</span>
          </button>
        </div>
      ) : (
        <div className="row" style={{ marginTop: 8 }}>
          <div className="input-wrap">
            <input
              className="input"
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleSave()}
            />
            <button
              type="button"
              className="icon-btn input-eye"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? "Скрыть" : "Показать"}
              aria-label={showKey ? "Скрыть" : "Показать"}
            >
              {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!value.trim() || busy}
            onClick={() => void handleSave()}
          >
            {busy ? <Loader2 size={14} /> : <Check size={14} />}
            <span>{busy ? savingLabel : "Сохранить"}</span>
          </button>
        </div>
      )}
    </section>
  );
}
