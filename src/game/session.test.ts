import { describe, expect, it } from "vitest";
import { createSession, DEFAULT_SETTINGS, parseSessionSave, serializeSessionSave } from "./session";

describe("portable session saves", () => {
  it("round-trips the complete in-progress session", () => {
    const session = createSession({ ...DEFAULT_SETTINGS, mode: "cash" });
    const restored = parseSessionSave(serializeSessionSave(session));

    expect(restored.version).toBe(session.version);
    expect(restored.settings).toEqual(session.settings);
    expect(restored.match).toEqual(session.match);
    expect(restored.hand).toEqual(session.hand);
    expect(restored.seats).toEqual(session.seats);
    expect(restored.thoughts).toEqual(session.thoughts);
    expect(restored.reviews).toEqual(session.reviews);
  });

  it("rejects unrelated or unsupported files", () => {
    expect(() => parseSessionSave(JSON.stringify({ app: "Other", session: {} }))).toThrow("recognised MEMPoker");
    expect(() => parseSessionSave(JSON.stringify({ app: "MEMPoker", saveVersion: 99, session: {} }))).toThrow("recognised MEMPoker");
  });
});
