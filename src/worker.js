const INTERACTION_TYPE_PING = 1;
const INTERACTION_TYPE_APPLICATION_COMMAND = 2;

const RESPONSE_TYPE_PONG = 1;
const RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE = 4;
const RESPONSE_TYPE_LAUNCH_ACTIVITY = 12;
const SESSION_PREFIX = "activity_session:";
const sessionMemory = new Map();
const BUILD_ID = "build-2026-05-12-FIX-FINAL";
const DEFAULT_GUILD_ID = "747515275166875688";
const LOG_PREFIX = "activity_log:";

async function pushActivityLog(env, entry) {
  if (!env.ACTIVITY_SESSIONS || typeof env.ACTIVITY_SESSIONS.put !== "function") return;
  const ts = new Date().toISOString();
  const rand = Math.random().toString(36).slice(2, 8);
  const key = `${LOG_PREFIX}${ts}:${rand}`;
  const payload = JSON.stringify({ ts, ...entry });
  await env.ACTIVITY_SESSIONS.put(key, payload, { expirationTtl: 60 * 60 * 24 });
}

function activityHtml() {
  return `<!doctype html>
<html lang="pt-PT">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Activity Stream</title>
  <style>
    :root { --bg:#0b0f14; --panel:#121922; --fg:#e9f1ff; --muted:#9fb2c8; --ok:#4cc38a; --err:#ff6a6a; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: "Segoe UI", Arial, sans-serif; background: radial-gradient(circle at 20% 10%, #1a2634, var(--bg)); color:var(--fg); }
    .wrap { max-width: 1100px; margin: 0 auto; padding: 18px; }
    .card { background: var(--panel); border: 1px solid #2a3647; border-radius: 12px; padding: 14px; }
    .badge { display:inline-block; background:#0f5132; color:#d1fae5; border:1px solid #1f8b5f; padding:4px 8px; border-radius:999px; font-size:12px; margin-bottom:10px; }
    .row { display:flex; gap:10px; flex-wrap:wrap; }
    .layout { display:grid; grid-template-columns: 1fr 420px; gap:12px; align-items:start; }
    .channels { background:#0e141c; border:1px solid #33465f; border-radius:10px; max-height:560px; overflow:auto; padding:8px; }
    .ch-item { display:block; width:100%; text-align:left; background:#142031; color:var(--fg); border:1px solid #2e4562; border-radius:8px; padding:8px; margin-bottom:6px; cursor:pointer; }
    .ch-item:hover { background:#1d2c40; }
    label { display:block; font-size:12px; color:var(--muted); margin-bottom:5px; }
    input { width:100%; background:#0e141c; color:var(--fg); border:1px solid #33465f; border-radius:8px; padding:9px; }
    .field { flex:1; min-width:260px; }
    button { background:#2f8fff; color:white; border:0; border-radius:8px; padding:10px 14px; cursor:pointer; font-weight:600; }
    .status { margin-top:10px; font-size:13px; color:var(--muted); }
    .ok { color: var(--ok); }
    .err { color: var(--err); }
    video { width:100%; margin-top:14px; border-radius:10px; background:black; min-height:240px; }
    .meta { margin-top:8px; color:var(--muted); font-size:12px; }
    .hidden { display:none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="badge">Activity UI carregada | ${BUILD_ID}</div>
      <div class="row">
        <div class="field">
          <label>guildId</label>
          <input id="guildId" placeholder="7475..." />
        </div>
        <div class="field">
          <label>voiceChannelId</label>
          <input id="voiceChannelId" placeholder="opcional" />
        </div>
      </div>
      <div class="row" style="margin-top:10px;">
        <button id="btnLoad">Carregar sessao</button>
        <button id="btnAuto">Auto refresh</button>
      </div>
      <div id="status" class="status">Pronto.</div>
      <div id="diag" class="meta">diag: idle</div>
      <div class="layout">
        <div>
          <video id="player" controls playsinline></video>
          <div id="meta" class="meta"></div>
        </div>
        <div>
          <div id="channelCount" class="meta">Canais: 0 | ${BUILD_ID}</div>
          <div id="channelsPane" class="channels">
            <div class="meta">Sem canais carregados.</div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <script src="/lib/hls.min.js"></script>
  <script type="module">
    import { DiscordSDK } from '/sdk/index.mjs';
    const clientId = '1492207969885225030';
    if (clientId) {
      const sdk = new DiscordSDK(clientId);
      sdk.ready()
        .then(() => {
          const el = document.getElementById('status');
          if (el && !el.textContent) {
            el.textContent = 'SDK Discord pronto.';
            el.className = 'status ok';
          }
        })
        .catch((error) => {
          const el = document.getElementById('status');
          if (el) {
            el.textContent = 'SDK erro: ' + (error && error.message ? error.message : error);
            el.className = 'status err';
          }
        });
    }
  </script>
  <script src="/activity/app.js?v=${BUILD_ID}"></script>
</body>
</html>`;
}

function activityAppJs() {
  return `(() => {
  const BUILD_ID = ${JSON.stringify(BUILD_ID)};
  const DEFAULT_GUILD_ID_CLIENT = ${JSON.stringify(DEFAULT_GUILD_ID)};
  const API_BASE = new URLSearchParams(location.search).get('apiBase') || location.origin;
  const guildInput = document.getElementById('guildId');
  const voiceInput = document.getElementById('voiceChannelId');
  const statusEl = document.getElementById('status');
  const diagEl = document.getElementById('diag');
  const metaEl = document.getElementById('meta');
  const player = document.getElementById('player');
  const channelCount = document.getElementById('channelCount');
  const channelsPane = document.getElementById('channelsPane');
  const params = new URLSearchParams(location.search);
  guildInput.value = params.get('guildId') || DEFAULT_GUILD_ID_CLIENT;
  voiceInput.value = params.get('voiceChannelId') || '';
  const runId = Math.random().toString(36).slice(2, 10);
  let _isLoading = false;

  const log = (type, payload) => fetch(API_BASE + '/activity/log',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({buildId:BUILD_ID,runId,type,payload})}).catch(()=>{});
  const setStatus=(m,k='')=>{statusEl.textContent=m;statusEl.className='status '+k; if(diagEl)diagEl.textContent='diag: '+m; log('status',{m,k});};

  async function destroyPlayer() {
    if (window._hlsInstance) {
      try {
        window._hlsInstance.stopLoad();
        window._hlsInstance.detachMedia();
        window._hlsInstance.destroy();
      } catch (_) {}
      window._hlsInstance = null;
    }
    
    // clone do elemento de vídeo elimina TODOS os listeners acumulados
    const old = document.getElementById('player');
    if (old) {
      try {
        old.pause();
        const fresh = old.cloneNode(false);
        old.parentNode.replaceChild(fresh, old);
        // Atualizar a referência global para o novo elemento
        // Nota: O player original foi capturado no início do script, 
        // mas precisamos que as funções usem o elemento atual no DOM.
      } catch (_) {}
    }
    await new Promise(r => setTimeout(r, 100));
  }

  const attach=async (url, retryCount = 0)=>{
    if (_isLoading) return;
    _isLoading = true;

    try {
      const proxyUrl = API_BASE + '/proxy?url=' + encodeURIComponent(url);
      const maxRetries = 3;
      
      setStatus('A preparar canal...', 'ok');
      await destroyPlayer();
      
      // Re-capturar o elemento player pois ele foi clonado/substituído
      const currentPlayer = document.getElementById('player');
      
      const retryText = retryCount > 0 ? '(tentativa ' + (retryCount + 1) + ')' : '';
      setStatus('A ligar ao canal... ' + retryText, 'ok');
      
      if (window.Hls && Hls.isSupported()) {
        const hls = new Hls({ 
           enableWorker: true,
           lowLatencyMode: true,
           backBufferLength: 10,
           maxBufferLength: 8,
           maxMaxBufferLength: 16,
           liveSyncDurationCount: 2,
           liveMaxLatencyDurationCount: 4,
           manifestLoadingTimeOut: 10000,
           fragLoadingTimeOut: 15000,
           progressive: true,
           testBandwidth: true,
           abrEwmaFastLive: 3.0,
           abrEwmaSlowLive: 9.0
         });
        
        window._hlsInstance = hls;
        hls.loadSource(proxyUrl);
        hls.attachMedia(currentPlayer);
        
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          _isLoading = false; // Desbloqueia quando o manifesto estiver pronto
          setStatus('Canal pronto. A reproduzir...', 'ok');
          currentPlayer.play().catch((e)=>{
            console.warn('Autoplay bloqueado ou erro no play:', e);
            setStatus('Clica no play para iniciar.', 'ok');
          });
        });
        
        hls.on(Hls.Events.ERROR, (_e, d) => {
          if (d.fatal) {
            _isLoading = false; // Desbloqueia em caso de erro fatal
            log('hls_fatal_error', { type: d.type, details: d.details, retryCount });
            
            if (d.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || d.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT) {
               setStatus('Erro ao carregar lista de vídeo. O link pode estar offline.', 'err');
            }

            switch (d.type) {
              case Hls.ErrorTypes.NETWORK_ERROR:
                if (d.details === Hls.ErrorDetails.FRAG_LOAD_ERROR) {
                  console.warn('Fragmento falhado, a aguardar 500ms antes de retomar...');
                  setTimeout(() => {
                    if (window._hlsInstance === hls) hls.startLoad(); // Só se ainda for a instância ativa
                  }, 500);
                  return;
                }
                if (retryCount < maxRetries) {
                  setStatus('Conexao instavel. A recuperar (' + (retryCount + 1) + '/' + maxRetries + ')...', 'err');
                  setTimeout(() => {
                    // Nota: _isLoading será resetado no início do próximo attach
                    attach(url, retryCount + 1);
                  }, 2000);
                } else {
                  setStatus('Erro de rede persistente. Tenta outro canal.', 'err');
                }
                break;
              case Hls.ErrorTypes.MEDIA_ERROR:
                setStatus('Gargalo detetado. A sincronizar stream...', 'err');
                hls.recoverMediaError();
                break;
              default:
                setStatus('Reiniciando player por erro interno...', 'err');
                setTimeout(() => {
                  attach(url, retryCount + 1);
                }, 2000);
                break;
            }
          }
        });
        return;
      }
      
      if (currentPlayer.canPlayType('application/vnd.apple.mpegurl')) {
        currentPlayer.src = proxyUrl;
        _isLoading = false; // Desbloqueia para suporte nativo
        currentPlayer.play().catch(()=>{});
        return;
      }
      log('hls_not_supported', { ua: navigator.userAgent });
      _isLoading = false;
    } catch (err) {
      _isLoading = false;
      throw err;
    }
  };

  async function load(){
    try {
      const gid = (guildInput.value||'').trim() || DEFAULT_GUILD_ID_CLIENT;
      const vc=(voiceInput.value||'').trim();
      const ep = API_BASE + '/activity/session?guildId='+encodeURIComponent(gid)+(vc?'&voiceChannelId='+encodeURIComponent(vc):'');
      setStatus('A pedir sessao...');
      log('session_fetch_start',{ep, apiBase: API_BASE, pageOrigin: location.origin});
      const r=await fetch(ep, { cache: 'no-store' });
      const d=await r.json();
      log('session_fetch_ok',{status:r.status,ok:r.ok,bodyOk:!!d?.ok});
      if(!r.ok||!d.ok){setStatus('Sessao nao encontrada','err'); return;}
      const s=d.session||{}; metaEl.textContent='updatedAt: '+(s.updatedAt||'-')+' | voiceChannelId: '+(s.voiceChannelId||'-');
      if(!s.link){setStatus('Sessao sem link','err'); return;}
      setStatus('A pedir lista de canais...');
      const channelsEp = API_BASE + '/activity/channels?url='+encodeURIComponent(s.link);
      log('channels_fetch_start',{channelsEp});
      const cr=await fetch(channelsEp, { cache: 'no-store' });
      const cd=await cr.json();
      log('channels_fetch_ok',{status:cr.status,ok:cr.ok,bodyOk:!!cd?.ok,count:Array.isArray(cd?.channels)?cd.channels.length:null});
      const ch=Array.isArray(cd.channels)?cd.channels:[];
      channelCount.textContent='Canais: '+ch.length+' | '+BUILD_ID;
      channelsPane.innerHTML='';
      if(!ch.length){channelsPane.innerHTML='<div class="meta">Sem canais carregados.</div>'; attach(s.link); return;}
      ch.slice(0,200).forEach((c,i)=>{const b=document.createElement('button'); b.className='ch-item'; b.textContent=(i+1)+'. '+c.name; b.onclick=()=>{attach(c.url); setStatus('Canal alterado.','ok');}; channelsPane.appendChild(b);});
      if (!window._hlsInstance) {
        attach(ch[0].url); setStatus('Lista de canais carregada.','ok');
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      setStatus('Erro ao carregar sessao/canais','err');
      if (diagEl) diagEl.textContent = 'diag: erro -> ' + msg;
      log('load_error',{message:msg,stack:err&&err.stack?String(err.stack).slice(0,1000):null,apiBase:API_BASE,origin:location.origin});
    }
  }
  document.getElementById('btnLoad').addEventListener('click', load);
  
  let _autoInterval = null;
  document.getElementById('btnAuto').addEventListener('click', () => {
    if (_autoInterval) {
      clearInterval(_autoInterval);
      _autoInterval = null;
      btnAuto.textContent = 'Auto refresh';
      return;
    }
    _autoInterval = setInterval(load, 10000);
    btnAuto.textContent = 'Parar auto';
  });

  load();
  log('boot',{buildId:BUILD_ID});
})();`;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: withCors({
      "content-type": "application/json",
      "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
    }),
  });
}

function hexToUint8Array(hex) {
  if (!hex || hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = Number.parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

function normalizeLink(value) {
  const raw = String(value ?? "").trim();
  if (!/^https?:\/\//i.test(raw)) return "";
  return raw;
}

function withCors(headers = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,HEAD,OPTIONS",
    "access-control-allow-headers": "*",
    ...headers,
  };
}

function buildProxyUrl(rawUrl) {
  const safe = normalizeLink(rawUrl);
  if (!safe) return "";
  return `/proxy?url=${encodeURIComponent(safe)}`;
}

function rewriteM3u8Manifest(manifestText, sourceUrl) {
  return manifestText
    .split("\n")
    .map((line) => {
      let result = line;
      const trimmed = line.trim();
      
      // 1. Rewrite absolute/relative URLs on their own lines
      if (trimmed && !trimmed.startsWith("#")) {
        try {
          const absolute = new URL(trimmed, sourceUrl).toString();
          result = buildProxyUrl(absolute) || line;
        } catch {
          result = line;
        }
      } 
      // 2. Rewrite URLs inside tags (e.g., #EXT-X-KEY, #EXT-X-MEDIA, #EXT-X-MAP)
      else if (trimmed.startsWith("#")) {
        // Fix Profissional: Capturar URI="qualquer_coisa" de forma universal
        result = line.replace(/(URI\s*=\s*["'])([^"']+)(["'])/gi, (match, p1, p2, p3) => {
          try {
            const absolute = new URL(p2, sourceUrl).toString();
            return `${p1}${buildProxyUrl(absolute)}${p3}`;
          } catch {
            return match;
          }
        });
      }
      
      return result;
    })
    .join("\n");
}

function parseM3uChannels(playlistText, baseUrl) {
  const lines = String(playlistText || "").split(/\r?\n/);
  const channels = [];
  let pendingName = "";
  let pendingExtInf = "";
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      pendingExtInf = line;
      const comma = line.lastIndexOf(",");
      pendingName = comma >= 0 ? line.slice(comma + 1).trim() : "Canal";
      continue;
    }
    if (line.startsWith("#")) continue;
    try {
      const absolute = new URL(line, baseUrl).toString();
      channels.push({
        name: pendingName || `Canal ${channels.length + 1}`,
        url: absolute,
        extinf: pendingExtInf,
      });
    } catch {
      // ignore invalid channel url
    }
    pendingName = "";
    pendingExtInf = "";
  }
  return channels;
}

async function proxyExternalRequest(requestUrl, request) {
  const sourceUrl = normalizeLink(requestUrl);
  if (!sourceUrl) {
    return new Response("Missing or invalid url.", { status: 400 });
  }

  // Definição de User-Agents para compatibilidade máxima
   const UA_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
   const UA_STB = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) Mag200 sb.713 Safari/533.3";
   const UA_VLC = "VLC/3.0.18 LibVLC/3.0.18";

   const isStalker = sourceUrl.includes("/stalker/") || sourceUrl.includes("/api/play/");
   const isM3u8Request = /\.m3u8?(\?|$)/i.test(sourceUrl);
   
   const origin = new URL(sourceUrl).origin;
   const customHeaders = {
     "user-agent": isStalker ? UA_STB : UA_VLC,
     "accept": "*/*",
     "accept-language": "pt-PT,pt;q=0.9,en-US;q=0.8,en;q=0.7",
     "referer": origin + "/",
     "origin": origin,
     "connection": "keep-alive"
   };

   const rangeHeader = request.headers.get("range");
   if (rangeHeader) {
     customHeaders["range"] = rangeHeader;
   }

  if (isStalker) {
    customHeaders["X-User-Agent"] = "StalkerRemote/1.0";
    customHeaders["X-Forwarded-For"] = "1.1.1.1"; 
  }

  // Repassar Authorization se existir (útil para tokens passados pelo bot)
  const auth = request.headers.get("authorization");
  if (auth) customHeaders["authorization"] = auth;

  try {
    const upstreamResponse = await fetch(sourceUrl, {
      method: "GET",
      headers: customHeaders,
      redirect: "follow",
    });

    if (!upstreamResponse.ok) {
      console.error(`[proxy] upstream ${upstreamResponse.status} para: ${sourceUrl}`);
      return new Response(
        JSON.stringify({
          error: "upstream_error",
          status: upstreamResponse.status,
          url: sourceUrl,
        }),
        {
          status: 502,
          headers: withCors({ "content-type": "application/json" }),
        },
      );
    }

    const contentType = upstreamResponse.headers.get("content-type") || "";
    // Fix Profissional: Deteção rigorosa de M3U8 vs Binário (inclui fallback para content-type vazio)
    const isActuallyM3u8 = isM3u8Request && (
      !contentType || 
      /application\/(vnd\.apple\.mpegurl|x-mpegurl)/i.test(contentType) ||
      (contentType.includes("text") && !contentType.includes("html"))
    ) && !/video\/mp2t|video\/mpeg/i.test(contentType);

    if (isActuallyM3u8) {
      const original = await upstreamResponse.text();
      const rewritten = rewriteM3u8Manifest(original, sourceUrl);
      return new Response(rewritten, {
        status: upstreamResponse.status,
        headers: withCors({
          "content-type": "application/vnd.apple.mpegurl",
          "cache-control": "no-store", // Para live, 1s era arriscado. no-store garante o live edge.
        }),
      });
    }

    // Para segmentos (.ts, .mp4, .key), usamos o stream original diretamente para melhor performance
    const headers = withCors({
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400", // Cache agressivo para segmentos
      "content-type": contentType || "video/mp2t",
    });
    
    const contentLength = upstreamResponse.headers.get("content-length");
    if (contentLength) headers["content-length"] = contentLength;
    const contentRange = upstreamResponse.headers.get("content-range");
    if (contentRange) headers["content-range"] = contentRange;

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers,
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: "proxy_exception", message: err.message }), {
      status: 500,
      headers: withCors({ "content-type": "application/json" }),
    });
  }
}

async function proxyDiscordSdkAsset(pathname) {
  const suffix = pathname.replace(/^\/sdk\//, "");
  if (!suffix || suffix.includes("..")) {
    return new Response("Not Found", { status: 404 });
  }
  const upstreamUrl = `https://cdn.jsdelivr.net/npm/@discord/embedded-app-sdk@2.4.1/output/${suffix}`;
  const upstream = await fetch(upstreamUrl, { redirect: "follow" });
  if (!upstream.ok) {
    return new Response("Not Found", { status: 404 });
  }
  const body = await upstream.arrayBuffer();
  const contentType =
    upstream.headers.get("content-type") ||
    (suffix.endsWith(".mjs")
      ? "application/javascript; charset=utf-8"
      : "text/plain; charset=utf-8");
  return new Response(body, {
    status: upstream.status,
    headers: withCors({
      "content-type": contentType,
      "cache-control": "public, max-age=3600",
    }),
  });
}

function isAuthorized(request, env) {
  const configured =
    (env.ACTIVITY_ADMIN_TOKEN && String(env.ACTIVITY_ADMIN_TOKEN).trim()) || "";
  if (!configured) return true;

  const fromHeader =
    request.headers.get("x-admin-token") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return String(fromHeader ?? "").trim() === configured;
}

function buildSessionKey(guildId, voiceChannelId = "") {
  const gid = String(guildId ?? "").trim();
  const cid = String(voiceChannelId ?? "").trim();
  if (!gid) return "";
  return `${SESSION_PREFIX}${gid}:${cid || "default"}`;
}

async function putSession(env, session) {
  const key = buildSessionKey(session.guildId, session.voiceChannelId);
  if (!key) return false;

  const data = JSON.stringify(session);
  if (env.ACTIVITY_SESSIONS && typeof env.ACTIVITY_SESSIONS.put === "function") {
    await env.ACTIVITY_SESSIONS.put(key, data);
    return true;
  }

  sessionMemory.set(key, session);
  return true;
}

async function getSession(env, guildId, voiceChannelId = "") {
  const exactKey = buildSessionKey(guildId, voiceChannelId);
  const fallbackKey = buildSessionKey(guildId, "");
  if (!exactKey) return null;

  if (env.ACTIVITY_SESSIONS && typeof env.ACTIVITY_SESSIONS.get === "function") {
    const exact = await env.ACTIVITY_SESSIONS.get(exactKey, "json");
    if (exact) return exact;
    if (fallbackKey !== exactKey) {
      return await env.ACTIVITY_SESSIONS.get(fallbackKey, "json");
    }
    return null;
  }

  return sessionMemory.get(exactKey) || sessionMemory.get(fallbackKey) || null;
}

async function getLatestSessionForGuild(env, guildId) {
  const gid = String(guildId ?? "").trim();
  if (!gid) return null;

  if (env.ACTIVITY_SESSIONS && typeof env.ACTIVITY_SESSIONS.list === "function") {
    const prefix = `${SESSION_PREFIX}${gid}:`;
    const listed = await env.ACTIVITY_SESSIONS.list({ prefix, limit: 100 });
    const keys = listed?.keys || [];
    let latest = null;
    for (const entry of keys) {
      const keyName = entry?.name;
      if (!keyName) continue;
      const session = await env.ACTIVITY_SESSIONS.get(keyName, "json");
      if (!session) continue;
      if (!latest) {
        latest = session;
        continue;
      }
      const tA = Date.parse(session.updatedAt || 0) || 0;
      const tB = Date.parse(latest.updatedAt || 0) || 0;
      if (tA > tB) latest = session;
    }
    return latest;
  }

  let latest = null;
  const prefix = `${SESSION_PREFIX}${gid}:`;
  for (const [key, session] of sessionMemory.entries()) {
    if (!key.startsWith(prefix)) continue;
    if (!latest) {
      latest = session;
      continue;
    }
    const tA = Date.parse(session.updatedAt || 0) || 0;
    const tB = Date.parse(latest.updatedAt || 0) || 0;
    if (tA > tB) latest = session;
  }
  return latest;
}

async function getLatestSession(env) {
  if (env.ACTIVITY_SESSIONS && typeof env.ACTIVITY_SESSIONS.list === "function") {
    const listed = await env.ACTIVITY_SESSIONS.list({ prefix: SESSION_PREFIX, limit: 50 });
    const keys = listed?.keys || [];
    let latest = null;
    for (const entry of keys) {
      const keyName = entry?.name;
      if (!keyName) continue;
      const session = await env.ACTIVITY_SESSIONS.get(keyName, "json");
      if (!session) continue;
      if (!latest) {
        latest = session;
        continue;
      }
      const tA = Date.parse(session.updatedAt || 0) || 0;
      const tB = Date.parse(latest.updatedAt || 0) || 0;
      if (tA > tB) latest = session;
    }
    return latest;
  }

  let latest = null;
  for (const session of sessionMemory.values()) {
    if (!latest) {
      latest = session;
      continue;
    }
    const tA = Date.parse(session.updatedAt || 0) || 0;
    const tB = Date.parse(latest.updatedAt || 0) || 0;
    if (tA > tB) latest = session;
  }
  return latest;
}

async function verifyDiscordRequest(request, publicKey) {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");

  if (!signature || !timestamp || !publicKey) {
    return { isValid: false, bodyText: "" };
  }

  const bodyText = await request.text();
  const encoder = new TextEncoder();
  const message = encoder.encode(timestamp + bodyText);
  const signatureBytes = hexToUint8Array(signature);
  const publicKeyBytes = hexToUint8Array(publicKey);

  if (!signatureBytes || !publicKeyBytes) {
    return { isValid: false, bodyText };
  }

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    publicKeyBytes,
    { name: "Ed25519" },
    false,
    ["verify"],
  );

  const isValid = await crypto.subtle.verify(
    "Ed25519",
    cryptoKey,
    signatureBytes,
    message,
  );

  return { isValid, bodyText };
}

function handleCommand(interaction) {
  const command = interaction?.data?.name;
  const username =
    interaction?.member?.user?.username ??
    interaction?.user?.username ??
    "amigo";
  const options = interaction?.data?.options ?? [];
  const getOptionValue = (name) =>
    options.find((opt) => opt?.name === name)?.value;

  switch (command) {
    case "transmitir": {
      const link = getOptionValue("link");
      if (typeof link !== "string" || !/^https?:\/\//i.test(link.trim())) {
        return json({
          type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
          data: { content: "Envia um link http/https valido no campo link." },
        });
      }

      return json({ type: RESPONSE_TYPE_LAUNCH_ACTIVITY });
    }
    case "entrar":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Ok, ${username}. Vou entrar na sala de voz.` },
      });
    case "tocar": {
      const musica = getOptionValue("musica");
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          content: musica
            ? `Pedido recebido, ${username}. Vou tocar: **${musica}**`
            : `Pedido recebido, ${username}. Diz-me qual musica queres tocar.`,
        },
      });
    }
    case "proxima":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Ok, ${username}. Vou para a proxima musica.` },
      });
    case "pausar":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Ok, ${username}. Musica pausada.` },
      });
    case "retomar":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Ok, ${username}. A retomar a musica.` },
      });
    case "parar":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Ok, ${username}. Musica parada e fila limpa.` },
      });
    case "sair":
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: `Feito, ${username}. Vou sair da sala de voz.` },
      });
    case "volume": {
      const nivel = getOptionValue("nivel");
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          content:
            typeof nivel === "number"
              ? `Perfeito, ${username}. Volume definido para **${nivel}%**.`
              : `Diz-me um valor de volume entre 0 e 100.`,
        },
      });
    }
    case "assistente": {
      const pergunta = getOptionValue("pergunta");
      return json({
        type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          content: pergunta
            ? `Pedido recebido, ${username}. Usa o bot gateway para a resposta inteligente.`
            : `Diz uma pergunta para a assistente.`,
        },
      });
    }
    default:
      return json(
        {
          type: RESPONSE_TYPE_CHANNEL_MESSAGE_WITH_SOURCE,
          data: { content: "Comando nao reconhecido." },
        },
        400,
      );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const isGetLike = request.method === "GET" || request.method === "HEAD";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: withCors() });
    }

    if (isGetLike && pathname === "/lib/hls.min.js") {
      const upstream = await fetch(
        "https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js",
        { redirect: "follow" },
      );
      const body = await upstream.arrayBuffer();
      return new Response(body, {
        status: upstream.status,
        headers: withCors({
          "content-type":
            upstream.headers.get("content-type") || "application/javascript; charset=utf-8",
          "cache-control": "public, max-age=86400, immutable",
        }),
      });
    }

    if (isGetLike && pathname === "/proxy") {
      return proxyExternalRequest(url.searchParams.get("url"), request);
    }

    if (isGetLike && pathname === "/activity/app.js") {
      await pushActivityLog(env, { type: "server_hit", route: "/activity/app.js", method: request.method });
      return new Response(request.method === "HEAD" ? null : activityAppJs(), {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      });
    }

    if (isGetLike && pathname === "/activity/channels") {
      await pushActivityLog(env, { type: "server_hit", route: "/activity/channels", method: request.method });
      const source = normalizeLink(url.searchParams.get("url"));
      if (!source) {
        return json({ ok: false, message: "url e obrigatorio." }, 400);
      }
      if (!/\.m3u8?(\?|$)/i.test(source)) {
        return json({ ok: true, channels: [] });
      }
      const upstream = await fetch(source, { redirect: "follow" });
      if (!upstream.ok) {
        return json({ ok: false, message: "falha ao obter playlist." }, 502);
      }
      const text = await upstream.text();
      const allChannels = parseM3uChannels(text, source);
      const premiumOnly = String(url.searchParams.get("premiumOnly") ?? "false").toLowerCase() !== "false";
      let channels = allChannels;
      if (premiumOnly) {
        const premium = allChannels.filter(
          (ch) =>
            /\bpremium\b/i.test(ch.name || "") ||
            /\bgroup-title\s*=\s*"[^"]*premium/i.test(ch.extinf || ""),
        );
        if (premium.length) channels = premium;
      }
      channels = channels.slice(0, 200);
      channels = channels.map(({ name, url }) => ({ name, url }));
      await pushActivityLog(env, {
        type: "activity_channels",
        source,
        totalFound: allChannels.length,
        returned: channels.length,
        premiumOnly,
      });
      return json({ ok: true, channels });
    }

    if (request.method === "POST" && pathname === "/activity/log") {
      let payload = null;
      try {
        payload = await request.json();
      } catch {
        return json({ ok: false, message: "JSON invalido." }, 400);
      }
      await pushActivityLog(env, {
        type: "client_log",
        buildId: payload?.buildId || null,
        runId: payload?.runId || null,
        eventType: payload?.type || null,
        payload: payload?.payload || null,
      });
      return json({ ok: true });
    }

    if (isGetLike && pathname === "/activity/logs") {
      if (!env.ACTIVITY_SESSIONS || typeof env.ACTIVITY_SESSIONS.list !== "function") {
        return json({ ok: true, buildId: BUILD_ID, count: 0, logs: [] });
      }
      const listed = await env.ACTIVITY_SESSIONS.list({ prefix: LOG_PREFIX, limit: 200 });
      const keys = (listed?.keys || []).map((k) => k.name).sort();
      const recent = keys.slice(-120);
      const logs = [];
      for (const key of recent) {
        const entry = await env.ACTIVITY_SESSIONS.get(key, "json");
        if (entry) logs.push(entry);
      }
      return json({
        ok: true,
        buildId: BUILD_ID,
        count: keys.length,
        logs,
      });
    }

    if (isGetLike && pathname.startsWith("/sdk/")) {
      await pushActivityLog(env, { type: "server_hit", route: "/sdk/*", method: request.method, path: pathname });
      return proxyDiscordSdkAsset(pathname);
    }

    if (isGetLike && (pathname === "/" || pathname === "/activity")) {
      await pushActivityLog(env, { type: "server_hit", route: pathname, method: request.method });
      return new Response(request.method === "HEAD" ? null : activityHtml(), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      });
    }

    if (request.method === "PUT" && pathname === "/activity/session") {
      if (!isAuthorized(request, env)) {
        return json({ ok: false, message: "Unauthorized" }, 401);
      }

      let payload;
      try {
        payload = await request.json();
      } catch {
        return json({ ok: false, message: "JSON invalido." }, 400);
      }

      const guildId = String(payload?.guildId ?? "").trim();
      const voiceChannelId = String(payload?.voiceChannelId ?? "").trim();
      const textChannelId = String(payload?.textChannelId ?? "").trim();
      const userId = String(payload?.userId ?? "").trim();
      const link = normalizeLink(payload?.link);

      if (!guildId || !link) {
        return json({ ok: false, message: "guildId e link sao obrigatorios." }, 400);
      }

      const session = {
        guildId,
        voiceChannelId: voiceChannelId || null,
        textChannelId: textChannelId || null,
        userId: userId || null,
        link,
        updatedAt: new Date().toISOString(),
      };

      await putSession(env, session);
      return json({ ok: true, session });
    }

    if (isGetLike && pathname === "/activity/session/latest") {
      await pushActivityLog(env, { type: "server_hit", route: "/activity/session/latest", method: request.method });
      const session = await getLatestSession(env);
      if (!session) {
        return json({ ok: false, message: "Sessao nao encontrada." }, 404);
      }
      return json({ ok: true, session });
    }

    if (isGetLike && pathname === "/activity/session") {
      await pushActivityLog(env, { type: "server_hit", route: "/activity/session", method: request.method });
      const guildId = String(url.searchParams.get("guildId") ?? "").trim();
      const voiceChannelId = String(url.searchParams.get("voiceChannelId") ?? "").trim();
      if (!guildId) {
        await pushActivityLog(env, {
          type: "activity_session_result",
          ok: false,
          reason: "missing_guildId",
        });
        return json({ ok: false, message: "guildId e obrigatorio." }, 400);
      }

      let session = await getSession(env, guildId, voiceChannelId);
      if (!session && !voiceChannelId) {
        session = await getLatestSessionForGuild(env, guildId);
      }
      if (!session) {
        await pushActivityLog(env, {
          type: "activity_session_result",
          ok: false,
          reason: "session_not_found",
          guildId,
          voiceChannelId: voiceChannelId || null,
        });
        return json({ ok: false, message: "Sessao nao encontrada." }, 404);
      }

      await pushActivityLog(env, {
        type: "activity_session_result",
        ok: true,
        guildId,
        voiceChannelId: voiceChannelId || null,
        hasLink: !!session.link,
      });

      return json({ ok: true, session });
    }

    if (isGetLike) {
      return new Response(request.method === "HEAD" ? null : activityHtml(), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const { isValid, bodyText } = await verifyDiscordRequest(
      request,
      env.DISCORD_PUBLIC_KEY,
    );

    if (!isValid) {
      return new Response("Invalid request signature", { status: 401 });
    }

    const interaction = JSON.parse(bodyText);

    if (interaction.type === INTERACTION_TYPE_PING) {
      return json({ type: RESPONSE_TYPE_PONG });
    }

    if (interaction.type === INTERACTION_TYPE_APPLICATION_COMMAND) {
      return handleCommand(interaction);
    }

    return json({ error: "Unsupported interaction type" }, 400);
  },
};
