/// <reference lib="webworker" />
/**
 * Runs bot decisions and coach reviews off the main thread so the table
 * stays smooth at 9-handed.
 */
import { handleRequest, type AiRequest } from "./service";

self.onmessage = (e: MessageEvent<AiRequest & { id: number }>) => {
  const { id, ...req } = e.data;
  try {
    (self as unknown as Worker).postMessage({ id, result: handleRequest(req) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
