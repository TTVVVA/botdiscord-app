const DEFAULT_MAX_CHANNELS = 3000;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_TOKEN_TTL_SEC = 120;
const tokenCache = { value: "", expiresAt: 0 };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return optionsResponse();

    try {
      if (url.pathname === "/" || url.pathname === "/health") {
        return json({ ok: true, service: "stalker-channels-reader" });
      }

      if (url.pathname === "/channels") {
        return handleChannels(request, env);
      }
      if (url.pathname === "/channels.m3u") {
        return handleChannelsM3U(request, env);
      }
      if (url.pathname === "/channels/raw") {
        return handleRawChannels(request, env);
      }
      if (url.pathname === "/channels/raw.m3u") {
        return handleRawChannelsM3U(request, env);
      }

      return json({ ok: false, error: "not_found" }, 404);
    } catch (err) {
      return json({ ok: false, error: "worker_error", message: String(err?.message || err) }, 500);
    }
  }
};

async function handleChannels(request, env) {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  const input = await readInputRequest(request);
  if (!input.url) return json({ ok: false, error: "missing_url" }, 400);

  const parsed = safeUrl(input.url);
  if (!parsed.ok) return json({ ok: false, error: "invalid_url", reason: parsed.error }, 400);

  if (!isHostAllowed(parsed.url, env)) {
    return json({ ok: false, error: "host_not_allowed", host: parsed.url.hostname }, 403);
  }

  const timeoutMs = parsePositiveInt(env.REQUEST_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxChannels = parsePositiveInt(env.MAX_CHANNELS, DEFAULT_MAX_CHANNELS);
  let upstreamHeaders = await buildUpstreamHeaders(input, env, { forceRefresh: false });

  let upstream = await fetchWithTimeout(parsed.url.toString(), timeoutMs, upstreamHeaders);
  if (!upstream.ok && (upstream.status === 401 || upstream.status === 403) && !hasExplicitAuth(input)) {
    upstreamHeaders = await buildUpstreamHeaders(input, env, { forceRefresh: true });
    upstream = await fetchWithTimeout(parsed.url.toString(), timeoutMs, upstreamHeaders);
  }
  if (!upstream.ok) {
    return json({ ok: false, error: "upstream_error", upstreamStatus: upstream.status, message: upstream.statusText }, 502);
  }

  const text = await upstream.text();
  if (!text.includes("#EXTM3U")) {
    return json({ ok: false, error: "invalid_playlist", message: "Resposta nao parece M3U/M3U8" }, 400);
  }

  const allChannels = parseM3U(text);
  return buildStalkerResponse(allChannels, parsed.url.toString(), maxChannels);
}

async function handleRawChannels(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const raw = await readRawPlaylistRequest(request);
  if (!raw.ok) return json({ ok: false, error: raw.error }, 400);

  const maxChannels = parsePositiveInt(env.MAX_CHANNELS, DEFAULT_MAX_CHANNELS);
  const allChannels = parseM3U(raw.playlist);
  return buildStalkerResponse(allChannels, raw.sourceUrl, maxChannels);
}

async function handleChannelsM3U(request, env) {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  const input = await readInputRequest(request);
  if (!input.url) return json({ ok: false, error: "missing_url" }, 400);

  const parsed = safeUrl(input.url);
  if (!parsed.ok) return json({ ok: false, error: "invalid_url", reason: parsed.error }, 400);

  if (!isHostAllowed(parsed.url, env)) {
    return json({ ok: false, error: "host_not_allowed", host: parsed.url.hostname }, 403);
  }

  const timeoutMs = parsePositiveInt(env.REQUEST_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxChannels = parsePositiveInt(env.MAX_CHANNELS, DEFAULT_MAX_CHANNELS);
  let upstreamHeaders = await buildUpstreamHeaders(input, env, { forceRefresh: false });

  let upstream = await fetchWithTimeout(parsed.url.toString(), timeoutMs, upstreamHeaders);
  if (!upstream.ok && (upstream.status === 401 || upstream.status === 403) && !hasExplicitAuth(input)) {
    upstreamHeaders = await buildUpstreamHeaders(input, env, { forceRefresh: true });
    upstream = await fetchWithTimeout(parsed.url.toString(), timeoutMs, upstreamHeaders);
  }
  if (!upstream.ok) {
    return json({ ok: false, error: "upstream_error", upstreamStatus: upstream.status, message: upstream.statusText }, 502);
  }

  const text = await upstream.text();
  if (!text.includes("#EXTM3U")) {
    return json({ ok: false, error: "invalid_playlist", message: "Resposta nao parece M3U/M3U8" }, 400);
  }

  const allChannels = parseM3U(text);
  const stalkerChannels = selectStalkerChannels(allChannels, maxChannels);
  return m3u(stalkerChannels);
}

async function handleRawChannelsM3U(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const raw = await readRawPlaylistRequest(request);
  if (!raw.ok) return json({ ok: false, error: raw.error }, 400);

  const maxChannels = parsePositiveInt(env.MAX_CHANNELS, DEFAULT_MAX_CHANNELS);
  const allChannels = parseM3U(raw.playlist);
  const stalkerChannels = selectStalkerChannels(allChannels, maxChannels);
  return m3u(stalkerChannels);
}

function buildStalkerResponse(allChannels, sourceUrl, maxChannels) {
  const stalkerChannels = selectStalkerChannels(allChannels, maxChannels)
    .map((ch, idx) => enrichStalkerChannel(ch, idx + 1));

  return json({
    ok: true,
    sourceUrl: sourceUrl || null,
    totalChannels: allChannels.length,
    stalkerCount: stalkerChannels.length,
    channels: stalkerChannels
  });
}

async function readInputRequest(request) {
  const headerAuth = String(request.headers.get("authorization") || "").trim();
  const headerCookie = String(request.headers.get("x-upstream-cookie") || "").trim();
  const headerUa = String(request.headers.get("x-upstream-user-agent") || "").trim();
  const headerToken = String(request.headers.get("x-upstream-token") || "").trim();

  if (request.method === "GET") {
    const u = new URL(request.url);
    return {
      url: String(u.searchParams.get("url") || "").trim(),
      token: String(u.searchParams.get("token") || headerToken).trim(),
      authorization: String(u.searchParams.get("authorization") || headerAuth).trim(),
      cookie: String(u.searchParams.get("cookie") || headerCookie).trim(),
      userAgent: String(u.searchParams.get("userAgent") || headerUa).trim()
    };
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return { url: "", token: headerToken, authorization: headerAuth, cookie: headerCookie, userAgent: headerUa };
  }

  const body = await request.json().catch(() => null);
  return {
    url: String(body?.url || "").trim(),
    token: String(body?.token || headerToken).trim(),
    authorization: String(body?.authorization || headerAuth).trim(),
    cookie: String(body?.cookie || headerCookie).trim(),
    userAgent: String(body?.userAgent || headerUa).trim()
  };
}

async function readRawPlaylistRequest(request) {
  const contentType = request.headers.get("content-type") || "";
  let playlist = "";
  let sourceUrl = "";

  if (contentType.includes("application/json")) {
    const body = await request.json().catch(() => null);
    playlist = String(body?.playlist || "").trim();
    sourceUrl = String(body?.sourceUrl || "").trim();
  } else {
    playlist = await request.text();
  }

  if (!playlist) return { ok: false, error: "missing_playlist" };
  if (!playlist.includes("#EXTM3U")) return { ok: false, error: "invalid_playlist" };
  return { ok: true, playlist, sourceUrl };
}

function selectStalkerChannels(allChannels, maxChannels) {
  return allChannels.filter((ch) => isStalkerUrl(ch.url)).slice(0, maxChannels);
}

function parseM3U(text) {
  const lines = text.split(/\r?\n/);
  const channels = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      current = parseExtInf(line);
      continue;
    }

    if (line.startsWith("#")) continue;

    if (current) {
      channels.push({
        name: current.name,
        groupTitle: current.groupTitle,
        tvgId: current.tvgId,
        tvgLogo: current.tvgLogo,
        url: line
      });
      current = null;
    }
  }

  return channels;
}

function parseExtInf(line) {
  const comma = line.indexOf(",");
  const attrsPart = comma >= 0 ? line.slice(0, comma) : line;
  const name = comma >= 0 ? line.slice(comma + 1).trim() : "Sem nome";

  return {
    name,
    groupTitle: parseQuotedAttr(attrsPart, "group-title"),
    tvgId: parseQuotedAttr(attrsPart, "tvg-id"),
    tvgLogo: parseQuotedAttr(attrsPart, "tvg-logo")
  };
}

function parseQuotedAttr(input, attrName) {
  const re = new RegExp(`${attrName}="([^"]*)"`, "i");
  const m = input.match(re);
  return m ? m[1] : "";
}

function isStalkerUrl(rawUrl) {
  const url = String(rawUrl || "");
  return url.includes("/api/play/stalker/") || /stalker/i.test(url);
}

function enrichStalkerChannel(channel, index) {
  const payload = decodeStalkerPayloadFromUrl(channel.url);
  const portalUrl = String(payload?.portalUrl || "").trim();
  const macAddress = String(payload?.macAddress || payload?.mac || "").trim();
  const cmd = String(payload?.cmd || "").trim();

  return {
    id: `stalker-${index}`,
    name: channel.name,
    groupTitle: channel.groupTitle,
    tvgId: channel.tvgId,
    tvgLogo: channel.tvgLogo,
    url: channel.url,
    stalker: {
      hasPayload: Boolean(payload),
      portalUrl,
      macAddress,
      cmd,
      streamId: extractStreamId(cmd)
    }
  };
}

function decodeStalkerPayloadFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const m = url.pathname.match(/\/api\/play\/stalker\/([^/.]+)\.(m3u8|ts|mp4)$/i);
    if (!m) return null;
    const b64u = m[1];
    const normalized = b64u.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function extractStreamId(cmd) {
  const input = String(cmd || "").replace(/^ff(?:mpeg|rt)\s+/i, "").trim();
  if (!input) return "";

  try {
    const u = new URL(input);
    const s = u.searchParams.get("stream");
    if (s) return s;
  } catch {}

  const m = input.match(/\/ch\/(\d+)_/i);
  return m ? m[1] : "";
}

async function buildUpstreamHeaders(input, env, options = {}) {
  const headers = {
    "accept": "application/x-mpegURL, application/vnd.apple.mpegurl, text/plain, */*"
  };

  const authorization = String(input?.authorization || "").trim();
  const token = String(input?.token || "").trim();
  const cookie = String(input?.cookie || "").trim();
  const userAgent = String(input?.userAgent || "").trim();

  if (authorization) headers["authorization"] = authorization;
  else if (token) headers["authorization"] = `Bearer ${token}`;
  else {
    const autoToken = await resolveAutoToken(env, Boolean(options.forceRefresh));
    if (autoToken) headers["authorization"] = `Bearer ${autoToken}`;
  }
  if (cookie) headers["cookie"] = cookie;
  if (userAgent) headers["user-agent"] = userAgent;

  return headers;
}

function hasExplicitAuth(input) {
  return Boolean(String(input?.authorization || "").trim() || String(input?.token || "").trim());
}

async function resolveAutoToken(env, forceRefresh = false) {
  const staticToken = String(env.UPSTREAM_TOKEN || "").trim();
  if (staticToken) return stripBearerPrefix(staticToken);

  const tokenUrl = String(env.UPSTREAM_TOKEN_URL || "").trim();
  if (!tokenUrl) return "";

  const now = Date.now();
  if (!forceRefresh && tokenCache.value && tokenCache.expiresAt > now) return tokenCache.value;

  const timeoutMs = parsePositiveInt(env.REQUEST_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const sourceAuth = String(env.UPSTREAM_TOKEN_SOURCE_AUTH || "").trim();
  const sourceHeaders = { "accept": "application/json, text/plain, */*" };
  if (sourceAuth) sourceHeaders["authorization"] = sourceAuth;

  const resp = await fetchWithTimeout(tokenUrl, timeoutMs, sourceHeaders);
  if (!resp.ok) return "";

  const ct = (resp.headers.get("content-type") || "").toLowerCase();
  let rawToken = "";

  if (ct.includes("application/json")) {
    const data = await resp.json().catch(() => null);
    const field = String(env.UPSTREAM_TOKEN_FIELD || "").trim();
    if (field && data && typeof data === "object") {
      rawToken = String(data[field] || "").trim();
    }
    if (!rawToken && data && typeof data === "object") {
      rawToken = String(data.token || data.access_token || data.auth_token || "").trim();
    }
  } else {
    rawToken = String(await resp.text().catch(() => "")).trim();
  }

  const normalized = stripBearerPrefix(rawToken);
  if (!normalized) return "";

  const ttlSec = parsePositiveInt(env.UPSTREAM_TOKEN_TTL_SEC, DEFAULT_TOKEN_TTL_SEC);
  tokenCache.value = normalized;
  tokenCache.expiresAt = Date.now() + (ttlSec * 1000);
  return normalized;
}

function stripBearerPrefix(value) {
  return String(value || "").replace(/^Bearer\s+/i, "").trim();
}

async function fetchWithTimeout(url, timeoutMs, headers = null) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort("timeout"), timeoutMs);
  try {
    return await fetch(url, {
      method: "GET",
      signal: ctrl.signal,
      headers: headers || {
        "accept": "application/x-mpegURL, application/vnd.apple.mpegurl, text/plain, */*"
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

function safeUrl(input) {
  try {
    const url = new URL(String(input || "").trim());
    if (!/^https?:$/i.test(url.protocol)) return { ok: false, error: "unsupported_protocol" };
    return { ok: true, url };
  } catch {
    return { ok: false, error: "invalid_url" };
  }
}

function isHostAllowed(url, env) {
  const raw = String(env.ALLOWED_HOSTS || "").trim();
  if (!raw) return true;
  const allow = raw.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const host = url.hostname.toLowerCase();
  return allow.some((h) => host === h || host.endsWith(`.${h}`));
}

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function m3u(channels) {
  const lines = ["#EXTM3U"];
  for (const ch of channels) {
    const attrs = [];
    if (ch.tvgId) attrs.push(`tvg-id=\"${escapeM3uAttr(ch.tvgId)}\"`);
    if (ch.tvgLogo) attrs.push(`tvg-logo=\"${escapeM3uAttr(ch.tvgLogo)}\"`);
    if (ch.groupTitle) attrs.push(`group-title=\"${escapeM3uAttr(ch.groupTitle)}\"`);
    lines.push(`#EXTINF:-1 ${attrs.join(" ")},${ch.name || "Sem nome"}`);
    lines.push(ch.url || "");
  }

  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: {
      "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
      ...corsHeaders()
    }
  });
}

function escapeM3uAttr(value) {
  return String(value || "").replace(/\"/g, "");
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...corsHeaders(),
      ...headers
    }
  });
}

function optionsResponse() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization"
  };
}
