"use client";

import { useState } from "react";
import { DEFAULT_SETTINGS, type Session, type Settings } from "@/game/session";
import { formatMoney } from "@/tournament/field";
import { paidPlaces, payouts, SPEEDS, type Speed } from "@/tournament/structure";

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

export function Setup({ saved, onStart, onResume }: { saved: Session | null; onStart: (s: Settings) => void; onResume: () => void }) {
  const [s, setS] = useState<Settings>({ ...DEFAULT_SETTINGS, ...saved?.settings });
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }));
  const resumable = saved && saved.hand && !(saved.tournament?.finished);
  const t = s.mode === "tournament";
  const pay = t ? payouts(s.field, s.buyIn) : [];

  return (
    <main className="wrap setup">
      <h1>MEMPoker</h1>
      <p className="muted">
        No-Limit Hold&apos;em trainer. The bots can&apos;t see your cards: they read your range from how you bet, and they can be bluffed. After every hand a
        coach reviews your decisions.
      </p>

      {resumable && (
        <button className="resume" onClick={onResume}>
          Resume:{" "}
          {saved.tournament
            ? `${saved.tournament.config.field}-player tournament, ${saved.tournament.remaining} left`
            : `${saved.settings.players}-handed cash, hand ${saved.hand!.config.handNumber}`}
        </button>
      )}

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
            <div className="setting-label">Field size</div>
            <div className="chips-row">
              {[6, 9, 18, 45, 180, 1000].map((n) => (
                <button key={n} className={`chip-btn ${s.field === n ? "on" : ""}`} onClick={() => set("field", n)}>
                  {n === 6 ? "6 (home)" : n === 9 ? "9 (SNG)" : n.toLocaleString()}
                </button>
              ))}
              <input
                className="num-input"
                type="number"
                min={2}
                max={2000}
                value={s.field}
                onChange={(e) => set("field", Math.max(2, Math.min(2000, Math.round(Number(e.target.value) || 2))))}
                aria-label="Custom field size"
              />
            </div>
            <div className="muted tiny setting-hint">
              {s.field <= s.tableSize ? "Single table: just you and the bots." : `${Math.ceil(s.field / s.tableSize)} tables. You play yours; the others are simulated hand by hand.`}{" "}
              {paidPlaces(s.field)} paid · 1st {formatMoney(pay[0] ?? 0)}
              {pay.length > 1 ? ` · min-cash ${formatMoney(pay[pay.length - 1])}` : ""}
            </div>
          </div>
          <Choice
            label="Table size"
            value={s.tableSize}
            options={[
              { value: 6, label: "6-max" },
              { value: 9, label: "9-max" },
            ]}
            onChange={(v) => set("tableSize", v)}
          />
          <Choice
            label="Starting stack"
            value={s.tStackBB}
            options={[50, 100, 200].map((n) => ({ value: n, label: `${(n * 200).toLocaleString()} (${n} BB)` }))}
            onChange={(v) => set("tStackBB", v)}
          />
          <Choice
            label="Structure"
            value={s.structure}
            options={(Object.keys(SPEEDS) as Speed[]).map((k) => ({ value: k, label: SPEEDS[k].label }))}
            onChange={(v) => set("structure", v)}
            hint={SPEEDS[s.structure].description}
          />
          <div className="setting">
            <div className="setting-label">Buy-in</div>
            <div className="chips-row">
              {[10, 100, 1000, 10000].map((n) => (
                <button key={n} className={`chip-btn ${s.buyIn === n ? "on" : ""}`} onClick={() => set("buyIn", n)}>
                  {formatMoney(n)}
                </button>
              ))}
              <span className="money-input">
                £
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
            <div className="muted tiny setting-hint">Prize pool {formatMoney(s.field * s.buyIn)}. The buy-in only changes the prize money, not how anyone plays.</div>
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
        label="Bot speed"
        value={s.speed}
        options={[
          { value: "normal", label: "Normal" },
          { value: "fast", label: "Fast" },
        ]}
        onChange={(v) => set("speed", v)}
      />

      <button className="start" onClick={() => onStart(s)}>
        {t ? "Start tournament" : resumable ? "Start new cash game" : "Start cash game"}
      </button>
      <p className="muted tiny">
        {t ? "Blinds start at 100/200 with a 200 big-blind ante." : "Blinds 5/10. Busted bots rebuy automatically; you can rebuy if you bust."}
      </p>
    </main>
  );
}
