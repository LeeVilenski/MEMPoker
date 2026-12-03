"use client";

import { useState } from "react";
import { DEFAULT_SETTINGS, type Session, type Settings } from "@/game/session";

function Choice<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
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
    </div>
  );
}

export function Setup({ saved, onStart, onResume }: { saved: Session | null; onStart: (s: Settings) => void; onResume: () => void }) {
  const [s, setS] = useState<Settings>(saved?.settings ?? DEFAULT_SETTINGS);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }));

  return (
    <main className="wrap setup">
      <h1>MEMPoker</h1>
      <p className="muted">
        No-Limit Hold&apos;em trainer. The bots can&apos;t see your cards: they read your range from how you bet, and they can be bluffed.
        After every hand a coach reviews your decisions.
      </p>

      {saved && saved.hand && (
        <button className="resume" onClick={onResume}>
          Resume: {saved.settings.players}-handed, hand {saved.hand.config.handNumber}
        </button>
      )}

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
        {saved ? "Start new session" : "Start"}
      </button>
      <p className="muted tiny">Blinds 5/10. Busted bots rebuy automatically; you can rebuy if you bust.</p>
    </main>
  );
}
