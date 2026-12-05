"use client";

import { useState } from "react";
import type { Session } from "@/game/session";
import { useAuth } from "./AuthProvider";

export function CloudSaveButton({ session }: { session: Session }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const user = auth?.user;
  if (!auth || !user) return null;

  const save = async () => {
    setBusy(true);
    setMessage("");
    const handNumber = session.hand?.config.handNumber ?? session.match.handNumber;
    const tournamentName = session.tournament?.config.name ?? null;
    const name = tournamentName || (session.settings.mode === "tournament" ? "Tournament game" : `${session.settings.players}-player cash game`);
    const { error } = await auth.supabase.from("saved_games").insert({
      user_id: user.id,
      name,
      mode: session.settings.mode,
      hand_number: handNumber,
      tournament_name: tournamentName,
      payload: session,
    });
    setMessage(error ? error.message : "Saved to your account.");
    setBusy(false);
  };

  return <span className="cloud-save-action"><button type="button" className="small cloud-save-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save to cloud"}</button>{message && <span className="cloud-save-message" role="status">{message}</span>}</span>;
}
