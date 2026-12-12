// What a failed Claude call tells the card. No secrets here, so tests can import it.
import Anthropic from "@anthropic-ai/sdk";
import { TIMED_OUT } from "../research-status";

/**
 * What a failed call tells the card. Our own time limit comes first: the SDK
 * reports an aborted request as APIUserAbortError, which is also an APIError.
 */
export function describeApiError(err: unknown, aborted: boolean): string {
  if (aborted || err instanceof Anthropic.APIUserAbortError) return TIMED_OUT;
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError) return "The AI service rejected the server's key.";
  if (err instanceof Anthropic.BadRequestError) return `The AI service rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `The AI service failed (${err.status ?? "network"}).`;
  return err instanceof Error ? err.message : String(err);
}
