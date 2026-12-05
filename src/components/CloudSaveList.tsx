"use client";

import { useEffect, useState } from "react";
import type { Session } from "@/game/session";
import { useAuth } from "./AuthProvider";

type SavedGame = { id: string; name: string; mode: string; hand_number: number; tournament_name: string | null; updated_at: string; payload: Session };

export function CloudSaveList({ onLoadSave }: { onLoadSave: (session: Session) => void }) {
  const auth = useAuth();
  const [games, setGames] = useState<SavedGame[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!auth?.user) { setGames([]); return; }
    let active = true;
    setLoading(true);
    auth.supabase.from("saved_games").select("id,name,mode,hand_number,tournament_name,updated_at,payload").order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setMessage(error.message);
        else { setGames((data ?? []) as SavedGame[]); setMessage(""); }
        setLoading(false);
      });
    return () => { active = false; };
  }, [auth?.user?.id, auth?.supabase]);

  if (!auth?.user) return null;

  const remove = async (id: string) => {
    const { error } = await auth.supabase.from("saved_games").delete().eq("id", id);
    if (error) setMessage(error.message);
    else setGames((current) => current.filter((game) => game.id !== id));
  };

  return (
    <section className="cloud-saves">
      <h2>Your cloud saves</h2>
      {loading ? <p className="muted tiny">Loading saved games…</p> : games.length === 0 ? <p className="muted tiny">No cloud saves yet. Use “Save to cloud” while playing to store a game here.</p> : (
        <div className="cloud-save-list">
          {games.map((game) => (
            <div className="cloud-save-row" key={game.id}>
              <button type="button" className="cloud-save-resume" onClick={() => onLoadSave(game.payload)}>
                <b>{game.name}</b><span className="muted tiny">{game.mode === "tournament" ? "Tournament" : "Cash game"} · hand {game.hand_number} · {new Date(game.updated_at).toLocaleString()}</span>
              </button>
              <button type="button" className="small ghost" onClick={() => void remove(game.id)} aria-label={`Delete ${game.name}`}>Delete</button>
            </div>
          ))}
        </div>
      )}
      {message && <p className="save-error" role="alert">{message}</p>}
    </section>
  );
}
