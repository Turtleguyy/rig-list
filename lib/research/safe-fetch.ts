import "server-only";
// Fetches a page or image whose URL came from the AI's research. Those URLs
// are untrusted, so: http(s) only, no private/loopback/link-local addresses,
// a few redirects at most, a timeout, and a size cap on the body.
//
// The address check runs inside the connection's own DNS lookup, so the
// address checked is the address connected to. (Checking with a separate
// lookup first and then letting fetch resolve again can be beaten by DNS
// that answers differently the second time.) Every redirect hop connects,
// and so is checked, again.
import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { isBlockedAddress } from "./net";

export type SafeFetchOptions = { maxBytes: number; timeoutMs: number; accept: string };
export type Resolved = { address: string; family: number };
/** For tests: how hosts resolve, and which addresses are refused. */
export type SafeFetchDeps = {
  resolve?: (host: string) => Promise<Resolved[]>;
  isBlocked?: (address: string) => boolean;
};

const MAX_REDIRECTS = 3;
const USER_AGENT = "Mozilla/5.0 (compatible; RigListBot/1.0)";

const systemResolve = (host: string) => dnsLookup(host, { all: true, verbatim: true });

/** A DNS lookup for sockets that refuses the connection if any answer is blocked. */
export function guardedLookup(
  resolve: (host: string) => Promise<Resolved[]>,
  isBlocked: (address: string) => boolean,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addrs) => {
        if (!addrs.length) return callback(new Error(`no address for ${hostname}`), "", 0);
        if (addrs.some((a) => isBlocked(a.address))) return callback(new Error(`blocked host ${hostname}`), "", 0);
        if (options.all) return (callback as unknown as (e: null, a: Resolved[]) => void)(null, addrs);
        callback(null, addrs[0].address, addrs[0].family);
      },
      (err: NodeJS.ErrnoException) => callback(err, "", 0),
    );
  };
}

function checkUrl(url: URL, isBlocked: (address: string) => boolean) {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`blocked protocol ${url.protocol}`);
  if (url.username || url.password) throw new Error("blocked credentials in URL");
  // A literal address never goes through DNS, so the lookup can't check it.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isBlocked(host)) throw new Error(`blocked host ${host}`);
}

function get(url: URL, accept: string, lookup: LookupFunction, signal: AbortSignal): Promise<http.IncomingMessage> {
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: "GET",
        lookup,
        signal,
        agent: false, // a fresh, checked connection every time
        headers: { "user-agent": USER_AGENT, accept, "accept-encoding": "identity" },
      },
      resolve,
    );
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetch(
  raw: string,
  opts: SafeFetchOptions,
  deps: SafeFetchDeps = {},
): Promise<{ url: string; contentType: string; body: Buffer }> {
  const isBlocked = deps.isBlocked ?? isBlockedAddress;
  const lookup = guardedLookup(deps.resolve ?? systemResolve, isBlocked);
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let url = new URL(raw);
  for (let hop = 0; ; hop++) {
    checkUrl(url, isBlocked);
    const res = await get(url, opts.accept, lookup, signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      const next = res.headers.location;
      res.destroy();
      if (!next || hop >= MAX_REDIRECTS) throw new Error("too many redirects");
      url = new URL(next, url);
      continue;
    }
    if (status < 200 || status >= 300) {
      res.destroy();
      throw new Error(`HTTP ${status}`);
    }
    if (Number(res.headers["content-length"] ?? 0) > opts.maxBytes) {
      res.destroy();
      throw new Error("too large");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += (chunk as Buffer).byteLength;
      if (size > opts.maxBytes) {
        res.destroy();
        throw new Error("too large");
      }
      chunks.push(chunk as Buffer);
    }
    return { url: url.toString(), contentType: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) };
  }
}
