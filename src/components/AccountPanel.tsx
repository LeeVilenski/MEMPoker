"use client";

import { useEffect, useState } from "react";
import { useAuth } from "./AuthProvider";

export function AccountPanel() {
  const auth = useAuth();
  const [mode, setMode] = useState<"signin" | "signup" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!auth?.supabase) return;
    const { data } = auth.supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setMode("reset");
        setMessage("Choose a new password for your account.");
      }
    });
    return () => data.subscription.unsubscribe();
  }, [auth?.supabase]);

  if (!auth) return <section className="account-panel"><b>Accounts unavailable</b><p className="muted tiny">Supabase environment settings have not been configured for this deployment.</p></section>;

  const { supabase, user, ready } = auth;
  const displayName = user?.user_metadata?.username ?? user?.email ?? "Player";

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (mode === "reset") {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
        setMode("signin");
        setPassword("");
        setNewPassword("");
        setMessage("Password updated. You can now sign in with it.");
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { username: username.trim() } },
        });
        if (error) throw error;
        if (data.session && data.user) {
          const { error: profileError } = await supabase.from("profiles").upsert({ id: data.user.id, username: username.trim() });
          if (profileError) throw profileError;
        }
        setMessage(data.session ? "Account created. You're signed in." : "Account created. Check your email to confirm it, then sign in.");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        const name = String(data.user.user_metadata?.username ?? "").trim();
        if (name) {
          const { error: profileError } = await supabase.from("profiles").upsert({ id: data.user.id, username: name });
          if (profileError) throw profileError;
        }
        setMessage("Signed in. Your cloud saves are ready.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Couldn't complete that account request.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    const { error } = await supabase.auth.signOut();
    setMessage(error?.message ?? "Signed out.");
    setBusy(false);
  };

  if (!ready) return <section className="account-panel"><p className="muted">Checking account…</p></section>;

  return (
    <section className="account-panel">
      <div className="account-panel-head">
        <div><h2>Cloud account</h2><p className="muted tiny">Sign in to keep your games available on other devices.</p></div>
        {user && <span className="account-signed-in">Signed in</span>}
      </div>
      {user ? (
        <div className="account-signed">
          <div><b>{displayName}</b><p className="muted tiny">{user.email}</p></div>
          <button type="button" className="small ghost" disabled={busy} onClick={() => void signOut()}>Sign out</button>
        </div>
      ) : (
        <>
          <div className="account-mode">
            <button type="button" className={mode === "signin" ? "on" : ""} onClick={() => { setMode("signin"); setMessage(""); }}>Sign in</button>
            <button type="button" className={mode === "signup" ? "on" : ""} onClick={() => { setMode("signup"); setMessage(""); }}>Create account</button>
          </div>
          <form className="account-form" onSubmit={(event) => void submit(event)}>
            {mode === "signup" && <label>Username<input required minLength={3} maxLength={24} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Choose a display name" /></label>}
            {mode !== "reset" && <label>Email address<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>}
            {mode === "reset" ? <label>New password<input required type="password" minLength={8} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="At least 8 characters" /></label> : <label>Password<input required type="password" minLength={8} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "signup" ? "At least 8 characters" : "Your password"} /></label>}
            <button type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "signup" ? "Create account" : mode === "reset" ? "Update password" : "Sign in"}</button>
            {mode === "signin" && <button type="button" className="account-forgot" disabled={busy || !email.trim()} onClick={async () => { setBusy(true); setMessage(""); const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin }); setMessage(error?.message ?? "Password reset email sent. Follow its link, then choose a new password here."); setBusy(false); }}>Forgot password?</button>}
            {mode === "reset" && <button type="button" className="account-forgot" onClick={() => setMode("signin")}>Back to sign in</button>}
          </form>
        </>
      )}
      {message && <p className="account-message" role="status">{message}</p>}
    </section>
  );
}
