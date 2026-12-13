// Request guards shared by every route in server.js.
//
//  - Internal token: callers prove they hold INTERNAL_WORKER_TOKEN via
//    `Authorization: Bearer <token>` (what Supabase's stealthEndpoint() sends),
//    the `x-internal-token` header, or `body.internalToken`. Compared in
//    constant time; an unset INTERNAL_WORKER_TOKEN rejects everything.
//  - Target URL: /scrape and /fetch refuse URLs whose host is, or resolves to,
//    a loopback, private, link-local, CGNAT or cloud-metadata address, so the
//    browser cannot be pointed at the hosting network.

const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");

function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

function safeEqual(a, b) {
  // Hash both sides so the comparison is fixed-length and timingSafeEqual
  // never throws or leaks the expected token's length.
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function presentedTokens(req) {
  const headers = (req && req.headers) || {};
  const body = (req && req.body) || {};
  const out = [];
  const auth = headers.authorization;
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) out.push(m[1].trim());
  }
  if (typeof headers["x-internal-token"] === "string")
    out.push(headers["x-internal-token"]);
  if (typeof body.internalToken === "string") out.push(body.internalToken);
  return out.filter(Boolean);
}

function isAuthorized(req, expected) {
  if (!expected) return false;
  let ok = false;
  // Check every presented token (no early exit) to keep timing uniform.
  for (const token of presentedTokens(req)) {
    if (safeEqual(token, expected)) ok = true;
  }
  return ok;
}

function requireInternalToken(getExpected) {
  return (req, res, next) => {
    if (!isAuthorized(req, getExpected())) {
      return res.status(401).json({ error: "unauthorized" });
    }
    return next();
  };
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const blockList = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT (Railway's internal edge range)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. 169.254.169.254 metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
]) {
  blockList.addSubnet(addr, prefix, "ipv4");
}
for (const [addr, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["fc00::", 7], // unique local (Railway private network uses fd12::/16)
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
  ["fd00:ec2::254", 128], // AWS IMDS over IPv6 (also covered by fc00::/7)
]) {
  blockList.addSubnet(addr, prefix, "ipv6");
}

function isBlockedAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return blockList.check(ip, "ipv4");
  if (family === 6) {
    // IPv4-mapped / -compatible forms (::ffff:10.0.0.1) are checked as IPv4.
    const mapped = ip.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return blockList.check(mapped[1], "ipv4");
    return blockList.check(ip, "ipv6");
  }
  return true; // not an IP at all — refuse rather than guess
}

/**
 * Resolves `rawUrl` and returns null when it is a public http(s) URL, or a
 * short reason string when it must be refused.
 */
async function checkPublicUrl(rawUrl, { lookup = dns.lookup } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return "invalid url";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return "only http(s) urls are allowed";
  const host = url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  if (!host) return "invalid url";
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    return "internal host not allowed";
  }
  if (net.isIP(host)) {
    return isBlockedAddress(host) ? "internal address not allowed" : null;
  }
  let addrs;
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    return "host did not resolve";
  }
  if (!addrs || addrs.length === 0) return "host did not resolve";
  if (addrs.some((a) => isBlockedAddress(a.address)))
    return "internal address not allowed";
  return null;
}

module.exports = {
  isAuthorized,
  requireInternalToken,
  isBlockedAddress,
  checkPublicUrl,
};
