"use client";
/**
 * Promise-based client for the AI worker, with a main-thread fallback if
 * workers aren't available.
 */
import type { HandAssist } from "@/ai/assist";
import type { HandReview } from "@/ai/coach";
import type { ThinkingDecision } from "@/ai/rangeBot";
import type { AiRequest } from "@/ai/service";
import type { TournamentState } from "@/tournament/field";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (worker || workerFailed || typeof Worker === "undefined") return worker;
  try {
    worker = new Worker(new URL("../ai/worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.result);
    };
    worker.onerror = () => {
      workerFailed = true;
      worker = null;
      for (const [, p] of pending) p.reject(new Error("AI worker crashed"));
      pending.clear();
    };
  } catch {
    workerFailed = true;
    worker = null;
  }
  return worker;
}

async function run(req: AiRequest): Promise<unknown> {
  const w = getWorker();
  if (w) {
    try {
      return await new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, ...req });
      });
    } catch {
      // fall through to main thread
    }
  }
  const { handleRequest } = await import("@/ai/service");
  return handleRequest(req);
}

export const ai = {
  decide: (req: Extract<AiRequest, { type: "decide" }>) => run(req) as Promise<ThinkingDecision>,
  review: (req: Extract<AiRequest, { type: "review" }>) => run(req) as Promise<HandReview>,
  round: (req: Extract<AiRequest, { type: "round" }>) => run(req) as Promise<TournamentState>,
  assist: (req: Extract<AiRequest, { type: "assist" }>) => run(req) as Promise<HandAssist>,
};
