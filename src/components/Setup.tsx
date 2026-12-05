"use client";

import { useRef, useState } from "react";
import { DEFAULT_SETTINGS, parseSessionSave, type Session, type Settings } from "@/game/session";
import { formatMoney } from "@/tournament/field";
import { PRESETS, type Currency } from "@/tournament/presets";
import { paidPlaces, payouts, SPEEDS, type Speed } from "@/tournament/structure";
import { AccountPanel } from "./AccountPanel";
import { CloudSaveList } from "./CloudSaveList";

function Choice<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  hint?: string;
}) {
  return (
    <div className="setting">
      <div className="setting-label">{label}</div>
      <div className="chips-row">
        {options.map((o) => (
          <button key={String(o.value)} className={`chip-btn ${o.value === value ? "on" : ""}`} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      {hint && <div className="muted tiny setting-hint">{hint}</div>}
    </div>
  );
}

function Differences() {
  return (
    <details className="explainer">
      <summary>
        <b>Cash games vs tournaments: what changes?</b>
      </summary>
      <table className="diff-table">
        <thead>
          <tr>
            <th></th>
            <th>Cash (home game)</th>
            <th>Tournament</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Blinds</td>
            <td>Fixed</td>
            <td>Rise every level, plus antes</td>
          </tr>
          <tr>
            <td>Busting</td>
            <td>Rebuy and carry on</td>
            <td>You&apos;re out</td>
          </tr>
          <tr>
            <td>Chips</td>
            <td>Chips = money</td>
            <td>Chips ≠ money. Losing chips costs more prize equity than winning the same amount gains (ICM)</td>
          </tr>
          <tr>
            <td>Stack depth</td>
            <td>Usually deep (100 BB+)</td>
            <td>Gets shorter as blinds rise; push/fold under ~12 BB</td>
          </tr>
          <tr>
            <td>Calling all-in</td>
            <td>Need pot odds</td>
            <td>Need more than pot odds, especially near the bubble and at the final table</td>
          </tr>
          <tr>
            <td>Aggression</td>
            <td>Balanced</td>
            <td>Big stacks can bully the bubble; medium stacks should tighten up</td>
          </tr>
        </tbody>
      </table>
    </details>
  );
}

export function Setup({ saved, onStart, onResume, onLoadSave }: { saved: Session | null; onStart: (s: Settings) => void; onResume: () => void; onLoadSave: (s: Session) => void }) {
  const [s, setS] = useState<Settings>({ ...DEFAULT_SETTINGS, ...saved?.settings });
  const [importError, setImportError] = useState("");
  const saveInput = useRef<HTMLInputElement>(null);
  const importSave = async (file?: File) => {
    if (!file) return;
    try {
      const restored = parseSessionSave(await file.text());
      setImportError("");
      onLoadSave(restored);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Couldn't read that save file.");
    }
  };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }));
  const resumable = saved && saved.hand && !(saved.tournament?.finished);
  const t = s.mode === "tournament";
  const pay = t ? payouts(s.field, s.buyIn, s.paid || undefined) : [];
  /** A change that makes this no longer the real event: drop the event's name and paid places. */
  const custom = (patch: Partial<Settings>) => setS((x) => ({ ...x, ...patch, eventName: "", paid: 0 }));

  return (
    <main className="wrap setup">
      <h1>MEMPoker</h1>
      <p className="muted">
        No-Limit Hold&apos;em trainer. The bots can&apos;t see your cards: they read your range from how you bet, and they can be bluffed. After every hand a
        coach reviews your decisions.
      </p>

      <AccountPanel />
      <CloudSaveList onLoadSave={onLoadSave} />

      {resumable && (
        <button className="resume" onClick={onResume}>
          Resume:{" "}
          {saved.tournament
            ? `${saved.tournament.config.name ?? `${saved.tournament.config.field}-player tournament`}, ${saved.tournament.remaining.toLocaleString()} left`
            : `${saved.settings.players}-handed cash, hand ${saved.hand!.config.handNumber}`}
        </button>
      )}

      <div className="save-game-tools">
        <button type="button" className="small ghost" onClick={() => saveInput.current?.click()}>
          Load saved game
        </button>
        <input
          ref={saveInput}
          type="file"
          accept="application/json,.json"
          className="visually-hidden"
          aria-label="Choose a MEMPoker save file"
          onChange={(event) => {
            void importSave(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        {importError && <p className="save-error" role="alert">{importError}</p>}
        <p className="muted tiny">Load a MEMPoker save file to continue exactly where you left off.</p>
      </div>

      <div className="mode-tabs">
        <button className={`mode ${!t ? "on" : ""}`} onClick={() => set("mode", "cash")}>
          <b>Cash game</b>
          <span>Home game with your mates: fixed blinds, rebuys</span>
        </button>
        <button className={`mode ${t ? "on" : ""}`} onClick={() => set("mode", "tournament")}>
          <b>Tournament</b>
          <span>Rising blinds, no rebuys, play for the money</span>
        </button>
      </div>

      <Differences />

      {!t ? (
        <>
          <Choice
            label="Players at the table"
            value={s.players}
            options={[2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ value: n, label: String(n) }))}
            onChange={(v) => set("players", v)}
          />
          <Choice
            label="Starting stack"
            value={s.stackBB}
            options={[50, 100, 200].map((n) => ({ value: n, label: `${n} BB` }))}
            onChange={(v) => set("stackBB", v)}
          />
        </>
      ) : (
        <>
          <div className="setting">
            <div className="setting-label">Real events</div>
            <div className="presets-list">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className={`preset ${s.eventName === p.name && s.field === p.field ? "on" : ""}`}
                  onClick={() =>
                    setS((x) => ({
                      ...x,
                      eventName: p.name,
                      field: p.field,
                      buyIn: p.buyIn,
                      currency: p.currency,
                      tableSize: p.tableSize,
                      tStackBB: p.stackBB,
                      handsPerLevel: p.handsPerLevel,
                      paid: p.paid ?? 0,
                      mix: p.mix,
                      structure: "deep",
                    }))
                  }
                >
                  <b>
                    {p.year} {p.name}
                  </b>
                  <span>
                    {p.field.toLocaleString()} players · {formatMoney(p.buyIn, p.currency)} · {p.tableSize}-max · {p.stackBB} BB
                  </span>
                </button>
              ))}
            </div>
            {s.eventName && (
              <div className="muted tiny setting-hint">{PRESETS.find((p) => p.name === s.eventName)?.note} You can still change any setting below.</div>
            )}
          </div>

          <div className="setting">
            <div className="setting-label">Field size</div>
            <div className="chips-row">
              {[6, 9, 18, 45, 180, 1000].map((n) => (
                <button key={n} className={`chip-btn ${s.field === n ? "on" : ""}`} onClick={() => custom({ field: n })}>
                  {n === 6 ? "6 (home)" : n === 9 ? "9 (SNG)" : n.toLocaleString()}
                </button>
              ))}
              <input
                className="num-input"
                type="number"
                min={2}
                max={10000}
                value={s.field}
                onChange={(e) => custom({ field: Math.max(2, Math.min(10000, Math.round(Number(e.target.value) || 2))) })}
                aria-label="Custom field size"
              />
            </div>
            <div className="muted tiny setting-hint">
              {s.field <= s.tableSize ? "Single table: just you and the bots." : `${Math.ceil(s.field / s.tableSize).toLocaleString()} tables. You play yours; the others are simulated hand by hand.`}{" "}
              {(s.paid || paidPlaces(s.field)).toLocaleString()} paid · 1st {formatMoney(pay[0] ?? 0, s.currency)}
              {pay.length > 1 ? ` · min-cash ${formatMoney(pay[pay.length - 1], s.currency)}` : ""}
              {s.field > 3000 ? " · Big fields take a moment between hands while the other tables play." : ""}
            </div>
          </div>
          <Choice
            label="Table size"
            value={s.tableSize}
            options={[6, 8, 9].map((n) => ({ value: n, label: `${n}-max` }))}
            onChange={(v) => set("tableSize", v)}
          />
          <Choice
            label="Starting stack"
            value={s.tStackBB}
            options={[...new Set([50, 100, 150, 200, 300, s.tStackBB])].sort((a, b) => a - b).map((n) => ({ value: n, label: `${(n * 200).toLocaleString()} (${n} BB)` }))}
            onChange={(v) => set("tStackBB", v)}
          />
          <Choice
            label="Structure"
            value={s.handsPerLevel ? ("custom" as const) : s.structure}
            options={[
              ...(Object.keys(SPEEDS) as Speed[]).map((k) => ({ value: k as Speed | "custom", label: SPEEDS[k].label })),
              ...(s.handsPerLevel ? [{ value: "custom" as const, label: `Event (${s.handsPerLevel} hands/level)` }] : []),
            ]}
            onChange={(v) => v !== "custom" && setS((x) => ({ ...x, structure: v, handsPerLevel: 0 }))}
            hint={s.handsPerLevel ? `Blinds up every ${s.handsPerLevel} hands, scaled from the real event's level length.` : SPEEDS[s.structure].description}
          />
          <Choice
            label="Currency"
            value={s.currency}
            options={(["£", "$", "€"] as Currency[]).map((c) => ({ value: c, label: c }))}
            onChange={(v) => set("currency", v)}
          />
          <div className="setting">
            <div className="setting-label">Buy-in</div>
            <div className="chips-row">
              {[10, 100, 1000, 10000].map((n) => (
                <button key={n} className={`chip-btn ${s.buyIn === n ? "on" : ""}`} onClick={() => set("buyIn", n)}>
                  {formatMoney(n, s.currency)}
                </button>
              ))}
              <span className="money-input">
                {s.currency}
                <input
                  className="num-input"
                  type="number"
                  min={1}
                  max={1000000}
                  value={s.buyIn}
                  onChange={(e) => set("buyIn", Math.max(1, Math.min(1000000, Math.round(Number(e.target.value) || 1))))}
                  aria-label="Custom buy-in"
                />
              </span>
            </div>
            <div className="muted tiny setting-hint">
              Prize pool {formatMoney(s.field * s.buyIn, s.currency)}. The buy-in only changes the prize money, not how anyone plays.
            </div>
          </div>
        </>
      )}

      <Choice
        label="Opponents"
        value={s.mix}
        options={[
          { value: "mixed", label: "Mixed styles" },
          { value: "solid", label: "All solid regs" },
        ]}
        onChange={(v) => set("mix", v)}
      />
      <Choice
        label="Show opponent styles"
        value={s.showStyles}
        options={[
          { value: false, label: "Hidden (work them out)" },
          { value: true, label: "Shown" },
        ]}
        onChange={(v) => set("showStyles", v)}
      />
      <Choice
        label="HUD stats on seats (VPIP/PFR)"
        value={s.hud}
        options={[
          { value: true, label: "On" },
          { value: false, label: "Off" },
        ]}
        onChange={(v) => set("hud", v)}
      />
      <Choice
        label="Hand helper on your turn"
        value={s.helper}
        options={[
          { value: "strength", label: "Hand strength" },
          { value: "suggest", label: "Strength + suggestion" },
          { value: "off", label: "Off" },
        ]}
        onChange={(v) => set("helper", v)}
      />
      <div className="muted tiny setting-hint">
        Hand strength shows how your hand stacks up against what they likely have, and the price to call. Add the suggestion to see the
        coach&apos;s play and why. You can switch it on the table at any time.
      </div>
      <Choice
        label="Bot speed"
        value={s.speed}
        options={[
          { value: "normal", label: "Normal" },
          { value: "fast", label: "Fast" },
        ]}
        onChange={(v) => set("speed", v)}
      />

      <button className="start" onClick={() => onStart(s)}>
        {t ? (s.eventName ? `Start the ${s.eventName}` : "Start tournament") : resumable ? "Start new cash game" : "Start cash game"}
      </button>
      <p className="muted tiny">
        {t ? "Blinds start at 100/200 with a 200 big-blind ante." : "Blinds 5/10. Busted bots rebuy automatically; you can rebuy if you bust."}
      </p>
    </main>
  );
}
