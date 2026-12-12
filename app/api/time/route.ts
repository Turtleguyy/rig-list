// GET: the server's clock, so a phone whose clock is off still reads research
// times (set by the database) right. Nothing private: just the time.
import { connection } from "next/server";

export async function GET() {
  await connection(); // per request, never prerendered
  return Response.json({ now: Date.now() }, { headers: { "cache-control": "no-store" } });
}
