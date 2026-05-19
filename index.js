﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿require('dotenv').config();
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { SkillRequestSignatureVerifier, TimestampVerifier } = require('ask-sdk-express-adapter');
const {
    Client,
    GatewayIntentBits,
    Events,
    ChannelType,
    PermissionsBitField,
} = require('discord.js');
const {
    joinVoiceChannel,
    getVoiceConnection,
    entersState,
    VoiceConnectionStatus,
    createAudioPlayer,
    createAudioResource,
    AudioPlayerStatus,
    NoSubscriberBehavior,
    StreamType,
    EndBehaviorType,
} = require('@discordjs/voice');
const prism = require('prism-media');
const axios = require('axios');
const FormData = require('form-data');
const googleTTS = require('google-tts-api');
const { createAlexaWebSkill } = require('./alexa/web-skill');

const execFileAsync = promisify(execFile);

function readBooleanEnv(name, defaultValue = false) {
    const raw = process.env[name];
    if (raw === undefined) return defaultValue;

    const normalized = String(raw).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off', ''].includes(normalized)) return false;
    return defaultValue;
}

const enableMessageContent = readBooleanEnv('ENABLE_MESSAGE_CONTENT_INTENT', false);
const monitorIntervalMs = Number.parseInt(process.env.MONITOR_INTERVAL_MS ?? '5000', 10);
// Keep the risky Windows/UI monitor opt-in, matching `.env.example`.
const macAttackMonitorEnabled = readBooleanEnv('MACATTACK_MONITOR_ENABLED', false);
const recentFileBackfillWindowMs = Number.parseInt(
    process.env.MACATTACK_RECENT_BACKFILL_MINUTES ?? '180',
    10,
) * 60 * 1000;
const configuredMacAttackDir = process.env.MACATTACK_DIR || 'F:\\MacAttack-main\\MacAttack-main';
const macAttackDirs = (() => {
    const raw = process.env.MACATTACK_DIRS ?? '';
    const parsed = raw
        .split(/[;,]/)
        .map((value) => value.trim())
        .filter(Boolean);

    const unique = [];
    const seen = new Set();
    for (const dir of [...parsed, configuredMacAttackDir, process.cwd()]) {
        const key = dir.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            unique.push(dir);
        }
    }
    return unique;
})();
const configuredChannelId = process.env.DISCORD_CHANNEL_ID || '';
const webhookUrl = process.env.DISCORD_WEBHOOK_URL || '';
const fallbackTargetUrl =
    process.env.MACATTACK_TARGET_URL || 'http://portal.geniptv.com:8080/portal.php';
const macAttackIniPath =
    process.env.MACATTACK_INI_PATH || path.join(os.homedir(), 'evilvir.us', 'MacAttack.ini');
const configuredThreads = Number.parseInt(process.env.MACATTACK_THREADS ?? '25', 10);
const activeConnectionsThreshold = Number.parseInt(
    process.env.MACATTACK_ACTIVE_CONNECTIONS ?? '2',
    10,
);
const activeThreadDeltaThreshold = Number.parseInt(
    process.env.MACATTACK_THREAD_DELTA ?? '6',
    10,
);
const stableTicksRequired = Number.parseInt(process.env.MACATTACK_STABLE_TICKS ?? '2', 10);
const activeCpuRateThreshold = Number.parseFloat(process.env.MACATTACK_ACTIVE_CPU ?? '0.35');
const enableHttpCommands = readBooleanEnv('ENABLE_HTTP_COMMANDS', true);
const httpCommandPort = Number.parseInt(process.env.BOT_COMMAND_PORT ?? process.env.PORT ?? '8787', 10);
const httpCommandHost = process.env.BOT_COMMAND_HOST ?? '0.0.0.0';
const botCommandToken = process.env.BOT_COMMAND_TOKEN ?? '';
const activitySessionEndpoint = (process.env.ACTIVITY_SESSION_ENDPOINT ?? '').trim();
const activitySessionAdminToken = (process.env.ACTIVITY_SESSION_ADMIN_TOKEN ?? '').trim();
const activityLaunchEnabled = (process.env.DISCORD_ACTIVITY_LAUNCH_ENABLED ?? 'false').trim().toLowerCase() === 'true';
const alexaSkillId = (process.env.ALEXA_SKILL_ID ?? '').trim();
const alexaCommandResponseTimeoutMs = Number.parseInt(
    process.env.ALEXA_COMMAND_RESPONSE_TIMEOUT_MS ?? '3000',
    10,
);
const defaultVoiceGuildId = process.env.VOICE_GUILD_ID ?? process.env.GUILD_ID ?? '';
const defaultVoiceUserId = process.env.VOICE_USER_ID ?? '';
const defaultVoiceChannelId = process.env.VOICE_CHANNEL_ID ?? '';
const defaultVoiceChannelName = process.env.VOICE_CHANNEL_NAME ?? '';
const aiEnabled = readBooleanEnv('AI_ENABLED', true);
const openAiApiKey = process.env.OPENAI_API_KEY ?? '';
const openAiModel = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
const aiApiBaseUrl = (process.env.AI_API_BASE_URL ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1')
    .trim()
    .replace(/\/+$/, '');
const aiMaxHistoryMessages = Number.parseInt(process.env.AI_MAX_HISTORY_MESSAGES ?? '10', 10);
const configuredYtDlpPath = (process.env.YT_DLP_PATH ?? '').trim();
const fallbackYtDlpPath = path.join(process.cwd(), 'tools', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const ytDlpPath = configuredYtDlpPath || (fs.existsSync(fallbackYtDlpPath) ? fallbackYtDlpPath : 'yt-dlp');
const ffmpegPath = (process.env.FFMPEG_PATH ?? 'ffmpeg').trim() || 'ffmpeg';
const playbackStartTimeoutMs = Number.parseInt(process.env.PLAYBACK_START_TIMEOUT_MS ?? '12000', 10);

const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
if (enableMessageContent) {
    intents.push(GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent);
}

const client = new Client({ intents });

let targetChannel = null;
let monitorTimer = null;
let monitorBusy = false;
let knownAttackState = null;
let activeTickStreak = 0;
let inactiveTickStreak = 0;
let baselineThreads = null;
let lastCpuTotal = null;
let lastCpuSampleAtMs = null;
const monitorStartMs = Date.now();
const fileOffsets = new Map();
let sessionFruitCount = 0;
const SENT_HITS_FILE = path.join(process.cwd(), 'sent_hits.json');
const FRUIT_OFFSETS_FILE = path.join(process.cwd(), 'fruit_offsets.json');
let fruitOffsetsLoaded = false;
const aiConversations = new Map();
const guildMusicStates = new Map();
const guildVolumePreferences = new Map();
const initializedVoiceReceivers = new Set();
const guildTransmissionSessions = new Map();
let playDlLib = null;
const alexaRequestSignatureVerifier = new SkillRequestSignatureVerifier();
const alexaTimestampVerifier = new TimestampVerifier();

async function loadSentHits() {
    try {
        if (fs.existsSync(SENT_HITS_FILE)) {
            const data = await fsp.readFile(SENT_HITS_FILE, 'utf8');
            return JSON.parse(data);
        }
    } catch (err) {
        console.error('Erro ao carregar sent_hits.json:', err.message);
    }
    return [];
}

async function saveSentHits(hits) {
    try {
        // Keep future-expiring entries and recent dedupe fingerprints.
        const now = new Date();
        const dedupeRetentionMs = 30 * 24 * 60 * 60 * 1000;
        const activeHits = hits.filter(h => {
            if (h && typeof h.hitKey === 'string' && h.hitKey.trim()) {
                const savedAtMs = h.savedAt ? new Date(h.savedAt).getTime() : NaN;
                return Number.isFinite(savedAtMs) && now.getTime() - savedAtMs <= dedupeRetentionMs;
            }
            if (!h || !h.expDate) return false;
            const diff = new Date(h.expDate) - now;
            return Number.isFinite(diff) && diff > 0;
        });
        await fsp.writeFile(SENT_HITS_FILE, JSON.stringify(activeHits, null, 2));
    } catch (err) {
        console.error('Erro ao guardar sent_hits.json:', err.message);
    }
}

function computeHitKey(fileName, hitText) {
    const canonicalText = String(hitText ?? '')
        .replace(/\r\n/g, '\n')
        .trim();
    const base = `${String(fileName ?? '').trim()}\n${canonicalText}`;
    return crypto.createHash('sha1').update(base).digest('hex');
}

async function loadFruitOffsets() {
    if (fruitOffsetsLoaded) return;
    fruitOffsetsLoaded = true;

    try {
        if (!fs.existsSync(FRUIT_OFFSETS_FILE)) return;
        const raw = await fsp.readFile(FRUIT_OFFSETS_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;

        for (const [filePath, value] of Object.entries(parsed)) {
            const offset = Number.parseInt(String(value), 10);
            if (!Number.isFinite(offset) || offset < 0) continue;
            fileOffsets.set(filePath, offset);
        }
    } catch (err) {
        console.error('Erro ao carregar fruit_offsets.json:', err.message);
    }
}

async function saveFruitOffsets() {
    try {
        const payload = {};
        for (const [filePath, offset] of fileOffsets.entries()) {
            if (!Number.isFinite(offset) || offset < 0) continue;
            payload[filePath] = offset;
        }
        await fsp.writeFile(FRUIT_OFFSETS_FILE, JSON.stringify(payload, null, 2));
    } catch (err) {
        console.error('Erro ao guardar fruit_offsets.json:', err.message);
    }
}

async function updateExpiringMessages() {
    if (!targetChannel) return;
    
    console.log('Iniciando atualização diária de expiração...');
    const sentHits = await loadSentHits();
    if (sentHits.length === 0) return;

    let updatedCount = 0;
    const now = new Date();

    for (const hit of sentHits) {
        try {
            const expDate = new Date(hit.expDate);
            const diff = expDate - now;
            const currentExpiryDays = Math.floor(diff / (1000 * 60 * 60 * 24));

            // Se os dias mudaram, atualizar a mensagem
            if (currentExpiryDays !== hit.lastDays) {
                const message = await targetChannel.messages.fetch(hit.messageId).catch(() => null);
                if (message && message.embeds.length > 0) {
                    const oldEmbed = message.embeds[0].toJSON();
                    
                    // Atualizar o campo de expiração no embed
                    const expiryFieldIndex = oldEmbed.fields.findIndex(f => f.name.includes('Expira em'));
                    if (expiryFieldIndex !== -1) {
                        oldEmbed.fields[expiryFieldIndex].value = asInlineCode(`${currentExpiryDays} dias`);
                        await message.edit({ embeds: [oldEmbed] });
                        hit.lastDays = currentExpiryDays;
                        updatedCount++;
                    }
                }
            }
        } catch (err) {
            console.error(`Erro ao atualizar mensagem ${hit.messageId}:`, err.message);
        }
    }

    if (updatedCount > 0) {
        await saveSentHits(sentHits);
        console.log(`${updatedCount} mensagens de hits atualizadas.`);
    }
}
const assistantToolName = 'executar_comando_discord';
const assistantCommandNames = ['entrar', 'tocar', 'proxima', 'pausar', 'retomar', 'parar', 'sair', 'volume'];

function pad2(value) {
    return String(value).padStart(2, '0');
}

function formatDateTime(date = new Date()) {
    return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(
        date.getHours(),
    )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function asInlineCode(text) {
    return `\`${String(text).replace(/`/g, "'")}\``;
}

function normalizeTransmissionLink(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';

    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return '';
        }
        return parsed.toString();
    } catch {
        return '';
    }
}

function rememberTransmissionSession({ guildId, textChannelId, voiceChannelId, userId, link }) {
    if (!guildId || !voiceChannelId || !link) return null;

    const session = {
        guildId,
        textChannelId: textChannelId || null,
        voiceChannelId,
        userId: userId || null,
        link,
        updatedAt: new Date().toISOString(),
    };

    guildTransmissionSessions.set(guildId, session);
    return session;
}

async function persistTransmissionSession(session) {
    if (!activitySessionEndpoint || !session?.guildId || !session?.link) {
        return { ok: false, skipped: true };
    }

    try {
        const response = await fetch(activitySessionEndpoint, {
            method: 'PUT',
            headers: {
                'content-type': 'application/json',
                ...(activitySessionAdminToken ? { 'x-admin-token': activitySessionAdminToken } : {}),
            },
            body: JSON.stringify(session),
        });

        if (!response.ok) {
            const body = await response.text().catch(() => '');
            return {
                ok: false,
                skipped: false,
                error: `Session API falhou (${response.status}) ${body.slice(0, 200)}`,
            };
        }

        return { ok: true, skipped: false };
    } catch (error) {
        return {
            ok: false,
            skipped: false,
            error: `Session API indisponivel: ${error?.message ?? error}`,
        };
    }
}

function normalizeTargetCandidate(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    return `http://${raw}`;
}

async function getTargetFromMacAttackIni() {
    try {
        const content = await fsp.readFile(macAttackIniPath, 'utf8');
        const settingsSection =
            content.match(/\[Settings\][\s\S]*?(?=\r?\n\[|$)/i)?.[0] ?? content;
        const match = settingsSection.match(/^\s*iptv_link\s*=\s*(.+)\s*$/im);
        if (!match) return '';
        return normalizeTargetCandidate(match[1]);
    } catch {
        return '';
    }
}

async function resolveCurrentTargetUrl() {
    const iniTarget = await getTargetFromMacAttackIni();
    if (iniTarget) return iniTarget;
    return fallbackTargetUrl;
}

function buildStartEmbed(target, date = new Date()) {
    const threads = Number.isFinite(configuredThreads) && configuredThreads > 0 ? configuredThreads : 25;
    const currentTarget = target || fallbackTargetUrl;
    return {
        color: 0x3ba55d,
        title: '🚀 Processo Iniciado!',
        fields: [
            { name: '🌐 Alvo', value: asInlineCode(currentTarget), inline: false },
            { name: '📅 Data/Hora', value: asInlineCode(formatDateTime(date)), inline: true },
            { name: '⚡ Velocidade', value: asInlineCode(`${threads} threads`), inline: true },
        ],
        description: '🍃 Processo em curso',
    };
}

function buildStopEmbed(date = new Date(), totalFruits = 0) {
    return {
        color: 0xed4245,
        title: '⏹️ Processo Parado',
        fields: [
            { name: '🍓 Total de Frutos', value: asInlineCode(totalFruits), inline: true },
            { name: '📅 Data/Hora', value: asInlineCode(formatDateTime(date)), inline: true },
        ],
        description: '🏁 Sessão Terminada',
    };
}

function splitForEmbed(text, maxLength = 3600) {
    if (!text || text.length <= maxLength) return [text];
    const chunks = [];
    let current = '';

    for (const line of text.split(/\r?\n/)) {
        const candidate = current ? `${current}\n${line}` : line;
        if (candidate.length <= maxLength) {
            current = candidate;
            continue;
        }

        if (current) {
            chunks.push(current);
            current = '';
        }

        if (line.length <= maxLength) {
            current = line;
            continue;
        }

        for (let i = 0; i < line.length; i += maxLength) {
            chunks.push(line.slice(i, i + maxLength));
        }
    }

    if (current) chunks.push(current);
    return chunks;
}

function buildFruitEmbed({
    fileName,
    textChunk,
    chunkIndex = 0,
    chunkTotal = 1,
    fruitCount = 0,
    expiryDays = null,
    date = new Date(),
}) {
    const safeChunk = String(textChunk ?? '').replace(/```/g, "'''");
    const chunkSuffix = chunkTotal > 1 ? ` (${chunkIndex + 1}/${chunkTotal})` : '';
    const fields = [
        { name: '🗂️ Ficheiro', value: asInlineCode(fileName), inline: false },
        { name: '🍓 Novos Frutos', value: asInlineCode(fruitCount), inline: true },
        { name: '📅 Data/Hora', value: asInlineCode(formatDateTime(date)), inline: true },
    ];

    if (expiryDays !== null) {
        fields.push({ name: '⏳ Expira em', value: asInlineCode(`${expiryDays} dias`), inline: true });
    }

    return {
        color: 0x5865f2,
        title: `🍓 Fruto Encontrado${chunkSuffix}`,
        fields,
        description: `\`\`\`\n${safeChunk}\n\`\`\``,
    };
}

function splitMessage(text, maxLength = 1800) {
    if (!text || text.length <= maxLength) return [text];
    const chunks = [];
    let current = '';

    for (const line of text.split(/\r?\n/)) {
        const candidate = current ? `${current}\n${line}` : line;
        if (candidate.length <= maxLength) {
            current = candidate;
            continue;
        }

        if (current) {
            chunks.push(current);
            current = '';
        }

        if (line.length <= maxLength) {
            current = line;
            continue;
        }

        for (let i = 0; i < line.length; i += maxLength) {
            chunks.push(line.slice(i, i + maxLength));
        }
    }

    if (current) chunks.push(current);
    return chunks;
}

function sanitizeForDiscord(text) {
    return text.replace(/@/g, '@\u200b');
}

function sanitizeEmbed(embed) {
    const safeEmbed = { ...embed };
    if (safeEmbed.title) safeEmbed.title = sanitizeForDiscord(safeEmbed.title);
    if (safeEmbed.description) safeEmbed.description = sanitizeForDiscord(safeEmbed.description);
    if (Array.isArray(safeEmbed.fields)) {
        safeEmbed.fields = safeEmbed.fields.map((field) => ({
            ...field,
            name: sanitizeForDiscord(field.name ?? ''),
            value: sanitizeForDiscord(field.value ?? ''),
        }));
    }
    return safeEmbed;
}

async function sendText(text) {
    if (!targetChannel && !webhookUrl) return;
    const safe = sanitizeForDiscord(text);
    const parts = splitMessage(safe);

    for (const part of parts) {
        if (!part) continue;
        if (targetChannel) {
            await targetChannel.send(part);
            continue;
        }

        const response = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: part }),
        });

        if (!response.ok) {
            const body = await response.text();
            console.error(`Falha ao enviar via webhook (${response.status}): ${body}`);
        }
    }
}

async function sendEmbed(embed, extraData = null) {
    if (!targetChannel && !webhookUrl) return null;
    const safeEmbed = sanitizeEmbed(embed);

    let sentMessage = null;
    if (targetChannel) {
        sentMessage = await targetChannel.send({ embeds: [safeEmbed] });
    } else {
        const response = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ embeds: [safeEmbed] }),
        });

        if (!response.ok) {
            const body = await response.text();
            console.error(`Falha ao enviar embed via webhook (${response.status}): ${body}`);
        }
    }

    // Se temos dados extras (como expiração), guardar para atualização futura
    if (sentMessage && extraData && (extraData.expDate || extraData.hitKey)) {
        const sentHits = await loadSentHits();
        const hitKey = typeof extraData.hitKey === 'string' ? extraData.hitKey.trim() : '';
        if (hitKey && sentHits.some((h) => h?.hitKey === hitKey)) {
            return sentMessage;
        }

        sentHits.push({
            messageId: sentMessage.id,
            expDate: extraData.expDate ?? null,
            lastDays: extraData.expiryDays ?? null,
            hitKey: hitKey || null,
            savedAt: new Date().toISOString(),
        });
        await saveSentHits(sentHits);
    }

    return sentMessage;
}

async function resolveTargetChannel(readyClient) {
    if (configuredChannelId) {
        const configured = await readyClient.channels.fetch(configuredChannelId).catch(() => null);
        if (!configured || !configured.isTextBased()) {
            throw new Error(`DISCORD_CHANNEL_ID invalido ou sem acesso: ${configuredChannelId}`);
        }
        return configured;
    }

    const guildRefs = await readyClient.guilds.fetch();
    for (const [, guildRef] of guildRefs) {
        const guild = await guildRef.fetch().catch(() => null);
        if (!guild) continue;

        if (guild.systemChannel && guild.systemChannel.isTextBased()) {
            return guild.systemChannel;
        }

        const channels = await guild.channels.fetch().catch(() => null);
        if (!channels) continue;

        for (const channel of channels.values()) {
            if (!channel || !channel.isTextBased()) continue;
            if (channel.type !== ChannelType.GuildText) continue;
            return channel;
        }
    }

    return null;
}

async function getMacAttackRuntimeStats() {
    const script = `
$procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'MacAttack\\.pyw' }
$pids = @($procs | Select-Object -ExpandProperty ProcessId)
$threads = ($procs | Measure-Object -Property ThreadCount -Sum).Sum
if (-not $threads) { $threads = 0 }
$cpuTotal = 0.0
$established = 0
foreach ($procId in $pids) {
    try {
        $cpuValue = (Get-Process -Id $procId -ErrorAction SilentlyContinue).CPU
        if ($cpuValue) { $cpuTotal += $cpuValue }
    } catch { }
    try {
        $established += (Get-NetTCPConnection -OwningProcess $procId -State Established -ErrorAction SilentlyContinue | Measure-Object).Count
    } catch { }
}
[PSCustomObject]@{
    pids = $pids
    threads = [int]$threads
    established = [int]$established
    cpuTotal = [double]$cpuTotal
} | ConvertTo-Json -Compress
`;

    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-Command', script],
            { windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024 },
        );

        const raw = stdout.trim();
        if (!raw) {
            return { pids: [], threads: 0, established: 0, cpuTotal: 0 };
        }

        const parsed = JSON.parse(raw);
        const parsedPids = Array.isArray(parsed.pids)
            ? parsed.pids
            : Number.isFinite(parsed.pids)
              ? [parsed.pids]
              : [];

        const pids = parsedPids
            .map((value) => Number.parseInt(String(value), 10))
            .filter((value) => Number.isFinite(value));

        const threads = Number.parseInt(String(parsed.threads ?? 0), 10);
        const established = Number.parseInt(String(parsed.established ?? 0), 10);
        const cpuTotal = Number.parseFloat(String(parsed.cpuTotal ?? 0));

        return {
            pids,
            threads: Number.isFinite(threads) ? threads : 0,
            established: Number.isFinite(established) ? established : 0,
            cpuTotal: Number.isFinite(cpuTotal) ? cpuTotal : 0,
        };
    } catch (error) {
        console.error('Falha ao consultar estado do MacAttack:', error.message);
        return { pids: [], threads: 0, established: 0, cpuTotal: 0 };
    }
}

async function getMacAttackUiState() {
    const script = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$proc = Get-Process | Where-Object { $_.MainWindowTitle -like '*MacAttack*' } | Select-Object -First 1
if (-not $proc) {
    [PSCustomObject]@{
        window = $false
        startEnabled = $null
        stopEnabled = $null
    } | ConvertTo-Json -Compress
    exit
}
$root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
if (-not $root) {
    [PSCustomObject]@{
        window = $true
        startEnabled = $null
        stopEnabled = $null
    } | ConvertTo-Json -Compress
    exit
}
$startCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty,
    'Start'
)
$stopCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty,
    'Stop'
)
$startBtn = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $startCond)
$stopBtn = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $stopCond)
$startEnabled = $null
$stopEnabled = $null
if ($startBtn) { $startEnabled = [bool]$startBtn.Current.IsEnabled }
if ($stopBtn) { $stopEnabled = [bool]$stopBtn.Current.IsEnabled }
[PSCustomObject]@{
    window = $true
    startEnabled = $startEnabled
    stopEnabled = $stopEnabled
} | ConvertTo-Json -Compress
`;

    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-Command', script],
            { windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024 },
        );

        const raw = stdout.trim();
        if (!raw) {
            return { window: false, startEnabled: null, stopEnabled: null };
        }

        const parsed = JSON.parse(raw);
        return {
            window: Boolean(parsed.window),
            startEnabled: typeof parsed.startEnabled === 'boolean' ? parsed.startEnabled : null,
            stopEnabled: typeof parsed.stopEnabled === 'boolean' ? parsed.stopEnabled : null,
        };
    } catch (error) {
        console.error('Falha ao consultar UI do MacAttack:', error.message);
        return { window: false, startEnabled: null, stopEnabled: null };
    }
}

function readFileChunk(filePath, start, endExclusive) {
    if (endExclusive <= start) return Promise.resolve('');

    return new Promise((resolve, reject) => {
        let content = '';
        const stream = fs.createReadStream(filePath, {
            encoding: 'utf8',
            start,
            end: endExclusive - 1,
        });

        stream.on('data', (chunk) => {
            content += chunk;
        });
        stream.on('end', () => resolve(content));
        stream.on('error', reject);
    });
}

function shouldIgnoreFruitFile(fileName) {
    const lower = String(fileName ?? '').toLowerCase();
    if (!lower.endsWith('.txt')) return true;
    if (lower.startsWith('.tmp') || lower.startsWith('tmp_')) return true;
    if (lower.includes('token') || lower.includes('log')) return true;
    return false;
}

function isLikelyFruitHit(text) {
    const hit = String(text ?? '');
    // Typical MacAttack hit blocks include MAC and expiration details.
    return /(?:^|\n)\s*mac\s*[:=]\s*/i.test(hit) && /exp\s*date\s*:/i.test(hit);
}

async function scanFruitFiles() {
    await loadFruitOffsets();

    const sentHits = await loadSentHits();
    const sentHitKeys = new Set(
        sentHits
            .map((entry) => (typeof entry?.hitKey === 'string' ? entry.hitKey.trim() : ''))
            .filter(Boolean),
    );

    const txtFiles = [];
    for (const dir of macAttackDirs) {
        let entries = [];
        try {
            entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch {
            continue;
        }

        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (shouldIgnoreFruitFile(entry.name)) continue;
            txtFiles.push(path.join(dir, entry.name));
        }
    }

    const activeSet = new Set(txtFiles);
    for (const tracked of [...fileOffsets.keys()]) {
        if (!activeSet.has(tracked)) {
            fileOffsets.delete(tracked);
        }
    }

    for (const filePath of txtFiles) {
        let stats;
        try {
            stats = await fsp.stat(filePath);
        } catch {
            continue;
        }

        let previousOffset = fileOffsets.get(filePath);

        if (previousOffset === undefined) {
            const createdAfterMonitorStart = stats.birthtimeMs >= monitorStartMs - 1000;
            const modifiedRecentlyBeforeStart =
                stats.mtimeMs >= monitorStartMs - recentFileBackfillWindowMs;
            previousOffset = createdAfterMonitorStart || modifiedRecentlyBeforeStart ? 0 : stats.size;
            fileOffsets.set(filePath, previousOffset);
            if (previousOffset === 0) {
                console.log(
                    `Backfill inicial ativo para ${path.basename(filePath)} ` +
                    `(mtime=${new Date(stats.mtimeMs).toISOString()})`,
                );
            }
        }

        if (stats.size < previousOffset) {
            previousOffset = 0;
        }

        if (stats.size <= previousOffset) {
            fileOffsets.set(filePath, stats.size);
            continue;
        }

        const chunk = await readFileChunk(filePath, previousOffset, stats.size);
        fileOffsets.set(filePath, stats.size);

        const trimmed = chunk.trim();
        if (!trimmed) continue;

        // Split by double newline to get individual hits
        const allBlocks = trimmed
            .split(/\r?\n\s*\r?\n/)
            .map((h) => h.trim())
            .filter((h) => h.length > 0);
        const hits = allBlocks.filter((h) => isLikelyFruitHit(h));
        if (hits.length === 0) continue;

        sessionFruitCount += hits.length;
        const fileName = path.basename(filePath);

        for (const hit of hits) {
            const hitKey = computeHitKey(fileName, hit);
            if (sentHitKeys.has(hitKey)) {
                continue;
            }

            let expiryDays = null;
            let expDateStr = null;
            const expMatch = hit.match(/Exp date:\s*(.+)$/m);
            if (expMatch) {
                expDateStr = expMatch[1].trim();
                const expDate = new Date(expDateStr);
                if (!isNaN(expDate.getTime())) {
                    const diff = expDate - new Date();
                    expiryDays = Math.floor(diff / (1000 * 60 * 60 * 24));
                }
            }

            const chunks = splitForEmbed(hit);
            for (let i = 0; i < chunks.length; i += 1) {
                await sendEmbed(
                    buildFruitEmbed({
                        fileName,
                        textChunk: chunks[i],
                        chunkIndex: i,
                        chunkTotal: chunks.length,
                        fruitCount: hits.length,
                        expiryDays,
                        date: new Date(),
                    }),
                    { expDate: expDateStr, expiryDays, hitKey }
                );
            }

            sentHitKeys.add(hitKey);
        }
    }

    await saveFruitOffsets();
}

async function monitorTick() {
    if (monitorBusy || (!targetChannel && !webhookUrl)) return;
    monitorBusy = true;

    try {
        const ui = await getMacAttackUiState();
        const runtime = await getMacAttackRuntimeStats();
        const appIsOpen = ui.window || runtime.pids.length > 0;
        const nowMs = Date.now();

        let cpuRate = 0;
        if (
            appIsOpen &&
            lastCpuTotal !== null &&
            lastCpuSampleAtMs !== null &&
            runtime.cpuTotal >= lastCpuTotal
        ) {
            const elapsedSeconds = (nowMs - lastCpuSampleAtMs) / 1000;
            if (elapsedSeconds > 0) {
                cpuRate = (runtime.cpuTotal - lastCpuTotal) / elapsedSeconds;
            }
        }

        if (!appIsOpen) {
            baselineThreads = null;
            lastCpuTotal = null;
            lastCpuSampleAtMs = null;
        } else {
            if (baselineThreads === null) {
                baselineThreads = runtime.threads;
            } else if (!knownAttackState) {
                baselineThreads = Math.round((baselineThreads * 4 + runtime.threads) / 5);
            }
            lastCpuTotal = runtime.cpuTotal;
            lastCpuSampleAtMs = nowMs;
        }

        const threadLimit = (baselineThreads ?? runtime.threads) + activeThreadDeltaThreshold;
        let attackIsActiveNow = false;

        if (ui.window && ui.startEnabled !== null && ui.stopEnabled !== null) {
            attackIsActiveNow = !ui.startEnabled && ui.stopEnabled;
        } else {
            attackIsActiveNow =
                appIsOpen &&
                (runtime.threads >= threadLimit || cpuRate >= activeCpuRateThreshold);
        }

        if (attackIsActiveNow) {
            activeTickStreak += 1;
            inactiveTickStreak = 0;
        } else {
            inactiveTickStreak += 1;
            activeTickStreak = 0;
        }

        if (knownAttackState === null) {
            knownAttackState = attackIsActiveNow;
            if (knownAttackState) {
                sessionFruitCount = 0;
                const dynamicTarget = await resolveCurrentTargetUrl();
                await sendEmbed(buildStartEmbed(dynamicTarget, new Date()));
            }
        } else if (!knownAttackState && activeTickStreak >= stableTicksRequired) {
            knownAttackState = true;
            sessionFruitCount = 0;
            const dynamicTarget = await resolveCurrentTargetUrl();
            await sendEmbed(buildStartEmbed(dynamicTarget, new Date()));
        } else if (knownAttackState && inactiveTickStreak >= stableTicksRequired) {
            knownAttackState = false;
            await sendEmbed(buildStopEmbed(new Date(), sessionFruitCount));
        }

        await scanFruitFiles();
    } catch (error) {
        console.error('Erro no monitor do MacAttack:', error);
    } finally {
        monitorBusy = false;
    }
}

function startMonitor() {
    if (!macAttackMonitorEnabled) {
        console.log('Monitor do MacAttack desativado (MACATTACK_MONITOR_ENABLED=false).');
        return;
    }

    if (monitorTimer) clearInterval(monitorTimer);
    monitorTimer = setInterval(() => {
        void monitorTick();
    }, monitorIntervalMs);
    void monitorTick();
}

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeCommand(value) {
    return String(value ?? '')
        .trim()
        .toLowerCase();
}

function conversationKey(guildId, userId) {
    return `${guildId ?? 'dm'}:${userId ?? 'anon'}`;
}

function getConversationHistory(guildId, userId) {
    const key = conversationKey(guildId, userId);
    return aiConversations.get(key) ?? [];
}

function setConversationHistory(guildId, userId, entries) {
    const key = conversationKey(guildId, userId);
    const maxEntries = Number.isFinite(aiMaxHistoryMessages) ? Math.max(2, aiMaxHistoryMessages) : 10;
    const safeEntries = Array.isArray(entries)
        ? entries
              .filter((entry) => entry && (entry.role === 'user' || entry.role === 'assistant'))
              .slice(-maxEntries)
        : [];
    aiConversations.set(key, safeEntries);
}

async function fetchWithTimeout(url, options, timeoutMs = 35000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await fetch(url, {
            ...options,
            signal: controller.signal,
        });
    } finally {
        clearTimeout(timer);
    }
}

async function createOpenAiCompletion(messages, tools = []) {
    const usingOpenAiCloud = aiApiBaseUrl.includes('api.openai.com');
    if (usingOpenAiCloud && !openAiApiKey) {
        throw new Error('OPENAI_API_KEY em falta');
    }

    const headers = {
        'Content-Type': 'application/json',
    };

    if (openAiApiKey) {
        headers.Authorization = `Bearer ${openAiApiKey}`;
    }

    const response = await fetchWithTimeout(
        `${aiApiBaseUrl}/chat/completions`,
        {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model: openAiModel,
                temperature: 0.2,
                messages,
                ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
            }),
        },
        45000,
    );

    if (!response.ok) {
        const body = await response.text();
        throw new Error(`OpenAI ${response.status}: ${body.slice(0, 700)}`);
    }

    return response.json();
}

function buildAssistantTools() {
    return [
        {
            type: 'function',
            function: {
                name: assistantToolName,
                description:
                    'Executa comandos no bot do Discord para entrar em voz, tocar, pausar, retomar, sair e volume.',
                parameters: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        command: {
                            type: 'string',
                            enum: assistantCommandNames,
                            description: 'Comando a executar no bot.',
                        },
                        musica: {
                            type: 'string',
                            description: 'Nome/link da musica (apenas para tocar).',
                        },
                        nivel: {
                            type: 'integer',
                            minimum: 0,
                            maximum: 100,
                            description: 'Volume entre 0 e 100 (apenas para volume).',
                        },
                        payload: {
                            type: 'object',
                            additionalProperties: true,
                            properties: {
                                guildId: { type: 'string' },
                                userId: { type: 'string' },
                                channelId: { type: 'string' },
                                musica: { type: 'string' },
                                nivel: { type: 'integer' },
                            },
                        },
                    },
                    required: ['command'],
                },
            },
        },
    ];
}

function buildAssistantSystemPrompt() {
    return [
        'Tu es o assistente do bot Redbull num servidor Discord.',
        'Responde sempre em portugues de Portugal, de forma clara e curta.',
        'Se o utilizador pedir para agir no Discord (voz/musica), usa a ferramenta executar_comando_discord.',
        'Quando a pergunta for informativa, responde com honestidade e sem inventar.',
        'Se nao tiveres certeza de um facto, diz explicitamente que nao tens certeza.',
        'Nunca afirmes garantias absolutas como "100% real".',
    ].join(' ');
}

function getAssistantTextFromMessage(message) {
    const content = message?.content;
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
        const parts = content
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .filter(Boolean);
        return parts.join('\n').trim();
    }
    return '';
}

function coerceToolPayload(args, guildId, userId) {
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const payload =
        safeArgs.payload && typeof safeArgs.payload === 'object' && !Array.isArray(safeArgs.payload)
            ? { ...safeArgs.payload }
            : {};

    if (!payload.guildId && guildId) payload.guildId = guildId;
    if (!payload.userId && userId) payload.userId = userId;

    if (typeof safeArgs.musica === 'string' && safeArgs.musica.trim() && !payload.musica) {
        payload.musica = safeArgs.musica.trim();
    }

    if (safeArgs.nivel !== undefined && payload.nivel === undefined) {
        const parsedNivel = Number.parseInt(String(safeArgs.nivel), 10);
        if (Number.isFinite(parsedNivel)) payload.nivel = parsedNivel;
    }

    return {
        command: normalizeCommand(safeArgs.command),
        payload,
    };
}

async function runAssistant(guildId, userId, question) {
    if (!aiEnabled) {
        return { ok: false, message: 'Assistente IA desativado (AI_ENABLED=false).' };
    }

    const usingOpenAiCloud = aiApiBaseUrl.includes('api.openai.com');
    if (usingOpenAiCloud && !openAiApiKey) {
        return {
            ok: false,
            message:
                'Assistente IA nao configurado. Falta OPENAI_API_KEY (ou define AI_API_BASE_URL para IA local).',
        };
    }

    try {
        const baseHistory = getConversationHistory(guildId, userId);
        const messages = [
            { role: 'system', content: buildAssistantSystemPrompt() },
            ...baseHistory,
            { role: 'user', content: question },
        ];

        const tools = buildAssistantTools();

        for (let iteration = 0; iteration < 4; iteration += 1) {
            const completion = await createOpenAiCompletion(messages, tools);
            const message = completion?.choices?.[0]?.message;
            if (!message) {
                throw new Error('Resposta vazia da IA.');
            }

            const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
            if (toolCalls.length === 0) {
                const text = getAssistantTextFromMessage(message) || 'Sem resposta da IA.';
                setConversationHistory(guildId, userId, [
                    ...baseHistory,
                    { role: 'user', content: question },
                    { role: 'assistant', content: text },
                ]);
                return { ok: true, message: text };
            }

            messages.push({
                role: 'assistant',
                content: getAssistantTextFromMessage(message) || '',
                tool_calls: toolCalls.map((call) => ({
                    id: call.id,
                    type: call.type,
                    function: {
                        name: call?.function?.name ?? '',
                        arguments: call?.function?.arguments ?? '{}',
                    },
                })),
            });

            for (const call of toolCalls) {
                if (call?.type !== 'function' || call?.function?.name !== assistantToolName) {
                    messages.push({
                        role: 'tool',
                        tool_call_id: call?.id ?? 'unknown',
                        content: JSON.stringify({
                            ok: false,
                            status: 400,
                            message: 'Ferramenta nao suportada.',
                        }),
                    });
                    continue;
                }

                let args = {};
                try {
                    args = JSON.parse(call.function.arguments ?? '{}');
                } catch {
                    args = {};
                }

                const parsed = coerceToolPayload(args, guildId, userId);
                const result = await executeBotCommand(parsed.command, parsed.payload);

                messages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: JSON.stringify(result),
                });
            }
        }

        return {
            ok: false,
            message: 'Nao consegui concluir a resposta da IA agora. Tenta novamente.',
        };
    } catch (error) {
        console.error('Falha no assistente IA:', error.message ?? error);
        return {
            ok: false,
            message: 'Assistente IA indisponivel agora. Verifica se o modelo local esta ativo.',
        };
    }
}

function getPlayDl() {
    if (playDlLib) return playDlLib;

    try {
        // eslint-disable-next-line global-require
        playDlLib = require('play-dl');
        return playDlLib;
    } catch {
        return null;
    }
}

function ensureGuildMusicState(guildId, connection) {
    let state = guildMusicStates.get(guildId);

    if (!state) {
        const player = createAudioPlayer({
            behaviors: {
                noSubscriber: NoSubscriberBehavior.Play,
            },
        });

        state = {
            guildId,
            connection,
            player,
            queue: [],
            currentTrack: null,
            currentResource: null,
            currentPipelineCleanup: null,
            starting: false,
            volume: guildVolumePreferences.get(guildId) ?? 80,
        };

        player.on(AudioPlayerStatus.Idle, () => {
            if (typeof state.currentPipelineCleanup === 'function') {
                try {
                    state.currentPipelineCleanup();
                } catch {}
                state.currentPipelineCleanup = null;
            }
            state.currentTrack = null;
            state.currentResource = null;
            void playNextTrack(guildId);
        });

        player.on('error', (error) => {
            console.error('Erro no audio player:', error.message ?? error);
            if (typeof state.currentPipelineCleanup === 'function') {
                try {
                    state.currentPipelineCleanup();
                } catch {}
                state.currentPipelineCleanup = null;
            }
            state.currentTrack = null;
            state.currentResource = null;
            void playNextTrack(guildId);
        });

        guildMusicStates.set(guildId, state);
    } else {
        state.connection = connection;
        state.volume = guildVolumePreferences.get(guildId) ?? state.volume;
    }

    try {
        connection.subscribe(state.player);
    } catch (error) {
        console.error('Falha ao subscrever audio player:', error.message ?? error);
    }

    return state;
}

function createProcessSpawnPromise(processRef, processLabel) {
    if (processRef?.pid) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        const onSpawn = () => {
            cleanup();
            resolve();
        };
        const onError = (error) => {
            cleanup();
            reject(new Error(`${processLabel}_spawn_failed:${error?.message ?? error}`));
        };
        const cleanup = () => {
            processRef.off('spawn', onSpawn);
            processRef.off('error', onError);
        };

        processRef.once('spawn', onSpawn);
        processRef.once('error', onError);
    });
}

function destroyPlaybackPipeline(pipeline = null) {
    if (!pipeline || typeof pipeline !== 'object') return;

    const ytProcess = pipeline.ytProcess ?? null;
    const ffmpegProcess = pipeline.ffmpegProcess ?? null;

    try {
        ytProcess?.stdout?.unpipe(ffmpegProcess?.stdin);
    } catch {}
    try {
        ffmpegProcess?.stdin?.destroy();
    } catch {}
    try {
        ffmpegProcess?.stdout?.destroy();
    } catch {}
    try {
        ytProcess?.stdout?.destroy();
    } catch {}

    try {
        if (ytProcess && !ytProcess.killed) ytProcess.kill('SIGKILL');
    } catch {}
    try {
        if (ffmpegProcess && !ffmpegProcess.killed) ffmpegProcess.kill('SIGKILL');
    } catch {}
}

async function createYtDlpAudioResource(track, volume = 80) {
    const ytArgs = [
        '--no-playlist',
        '--no-warnings',
        '--quiet',
        '--format',
        'bestaudio[ext=webm]/bestaudio',
        '--output',
        '-',
        track.url,
    ];

    const ffmpegArgs = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-f',
        's16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        'pipe:1',
    ];

    const ytProcess = spawn(ytDlpPath, ytArgs, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const ffmpegProcess = spawn(ffmpegPath, ffmpegArgs, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
    });

    const pipeline = { ytProcess, ffmpegProcess };

    try {
        await Promise.all([
            createProcessSpawnPromise(ytProcess, 'yt_dlp'),
            createProcessSpawnPromise(ffmpegProcess, 'ffmpeg'),
        ]);
    } catch (error) {
        destroyPlaybackPipeline(pipeline);
        throw error;
    }

    ytProcess.stdout.pipe(ffmpegProcess.stdin);

    let ytErrorText = '';
    ytProcess.stderr.on('data', (chunk) => {
        ytErrorText += chunk.toString('utf8');
        if (ytErrorText.length > 800) {
            ytErrorText = ytErrorText.slice(-800);
        }
    });

    let ffmpegErrorText = '';
    ffmpegProcess.stderr.on('data', (chunk) => {
        ffmpegErrorText += chunk.toString('utf8');
        if (ffmpegErrorText.length > 800) {
            ffmpegErrorText = ffmpegErrorText.slice(-800);
        }
    });

    ytProcess.once('exit', (code) => {
        if (code !== 0) {
            console.error(`yt-dlp terminou com codigo ${code}: ${ytErrorText.trim() || '(sem detalhes)'}`);
        }
    });

    ffmpegProcess.once('exit', (code) => {
        if (code !== 0) {
            console.error(`ffmpeg terminou com codigo ${code}: ${ffmpegErrorText.trim() || '(sem detalhes)'}`);
        }
    });

    const resource = createAudioResource(ffmpegProcess.stdout, {
        inputType: StreamType.Raw,
        inlineVolume: true,
    });

    const volumeRatio = Math.max(0, Math.min(1, (volume ?? 80) / 100));
    if (resource.volume) {
        resource.volume.setVolume(volumeRatio);
    }

    return {
        resource,
        backend: 'yt-dlp',
        cleanup: () => destroyPlaybackPipeline(pipeline),
    };
}

async function createPlayDlAudioResource(track, volume = 80) {
    const playDl = getPlayDl();
    if (!playDl) {
        throw new Error('playdl_missing');
    }

    const stream = await playDl.stream(track.url, {
        discordPlayerCompatibility: true,
    });

    const resource = createAudioResource(stream.stream, {
        inputType: stream.type,
        inlineVolume: true,
    });

    const volumeRatio = Math.max(0, Math.min(1, (volume ?? 80) / 100));
    if (resource.volume) {
        resource.volume.setVolume(volumeRatio);
    }

    return {
        resource,
        backend: 'play-dl',
        cleanup: null,
    };
}

function isStreamUrl(text) {
    return /^https?:\/\//i.test(text);
}

async function resolveTrackViaYtDlpSearch(query) {
    const { stdout } = await execFileAsync(
        ytDlpPath,
        [
            '--no-playlist',
            '--skip-download',
            '--quiet',
            '--no-warnings',
            '--print',
            '%(title)s|||%(webpage_url)s',
            `ytsearch1:${query}`,
        ],
        {
            windowsHide: true,
            maxBuffer: 1024 * 1024,
        },
    );

    const firstLine = String(stdout ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);

    if (!firstLine) {
        throw new Error('track_not_found');
    }

    const [titlePart, urlPart] = firstLine.split('|||');
    const resolvedUrl = String(urlPart ?? '').trim();
    if (!resolvedUrl) {
        throw new Error('track_not_found');
    }

    return {
        title: String(titlePart ?? query).trim() || query,
        url: resolvedUrl,
    };
}

async function buildAudioResourceForTrack(track, volume = 80) {
    const backendErrors = [];

    try {
        return await createYtDlpAudioResource(track, volume);
    } catch (error) {
        backendErrors.push(`yt-dlp: ${error?.message ?? error}`);
    }

    try {
        return await createPlayDlAudioResource(track, volume);
    } catch (error) {
        backendErrors.push(`play-dl: ${error?.message ?? error}`);
    }

    const combined = backendErrors.join(' | ') || 'no_backend_available';
    throw new Error(`playback_backend_failed:${combined}`);
}

async function resolveTrackFromQuery(query) {
    const text = String(query ?? '').trim();
    if (!text) {
        throw new Error('empty_query');
    }

    if (isStreamUrl(text)) {
        return { title: text, url: text };
    }

    const playDl = getPlayDl();
    if (playDl) {
        if (playDl.yt_validate(text) === 'video') {
            const info = await playDl.video_basic_info(text).catch(() => null);
            const title = info?.video_details?.title ?? text;
            return { title, url: text };
        }

        const results = await playDl.search(text, {
            limit: 1,
            source: { youtube: 'video' },
        });

        const first = Array.isArray(results) ? results[0] : null;
        if (first?.url) {
            return {
                title: first.title ?? text,
                url: first.url,
            };
        }
    }

    try {
        return await resolveTrackViaYtDlpSearch(text);
    } catch (error) {
        if ((error?.message ?? '').includes('track_not_found')) {
            throw new Error('track_not_found');
        }
        throw new Error('search_backend_failed');
    }
}

async function waitForPlaybackStart(player) {
    const timeout = Number.isFinite(playbackStartTimeoutMs) && playbackStartTimeoutMs > 0 ? playbackStartTimeoutMs : 12000;

    try {
        await entersState(player, AudioPlayerStatus.Playing, timeout);
        return true;
    } catch {}

    try {
        await entersState(player, AudioPlayerStatus.Buffering, timeout);
        return true;
    } catch {}

    return false;
}

function cleanupStatePipeline(state) {
    if (!state) return;
    if (typeof state.currentPipelineCleanup === 'function') {
        try {
            state.currentPipelineCleanup();
        } catch {}
    }
    state.currentPipelineCleanup = null;
}

function isPlayerBusy(state) {
    const status = state.player.state.status;
    return (
        status === AudioPlayerStatus.Playing ||
        status === AudioPlayerStatus.Buffering ||
        status === AudioPlayerStatus.Paused ||
        status === AudioPlayerStatus.AutoPaused
    );
}

async function playNextTrack(guildId) {
    const state = guildMusicStates.get(guildId);
    if (!state || state.starting) return { started: false, reason: 'state_unavailable' };
    if (!state.connection) return { started: false, reason: 'missing_connection' };
    if (isPlayerBusy(state)) return { started: false, reason: 'player_busy' };

    const nextTrack = state.queue.shift();
    if (!nextTrack) {
        state.currentTrack = null;
        state.currentResource = null;
        cleanupStatePipeline(state);
        return { started: false, reason: 'empty_queue' };
    }

    state.starting = true;
    try {
        cleanupStatePipeline(state);
        const prepared = await buildAudioResourceForTrack(nextTrack, state.volume);

        state.currentTrack = nextTrack;
        state.currentResource = prepared.resource;
        state.currentPipelineCleanup = prepared.cleanup;
        state.player.play(prepared.resource);

        const started = await waitForPlaybackStart(state.player);
        if (!started) {
            throw new Error('playback_start_timeout');
        }

        return { started: true, reason: 'ok', backend: prepared.backend, track: nextTrack };
    } catch (error) {
        console.error('Falha ao iniciar musica:', error.message ?? error);
        cleanupStatePipeline(state);
        state.currentTrack = null;
        state.currentResource = null;
        if (state.queue.length > 0) {
            setTimeout(() => {
                void playNextTrack(guildId);
            }, 500);
        }
        return { started: false, reason: 'start_failed', error };
    } finally {
        state.starting = false;
    }
}

function getMusicStateForGuild(guildId) {
    if (!guildId) return null;
    return guildMusicStates.get(guildId) ?? null;
}

function stopMusicForGuild(guildId, destroyConnection = true) {
    const state = guildMusicStates.get(guildId);
    if (!state) return false;

    state.queue = [];
    state.currentTrack = null;
    state.currentResource = null;
    cleanupStatePipeline(state);

    try {
        state.player.stop(true);
    } catch {}

    if (destroyConnection) {
        try {
            state.connection?.destroy();
        } catch {}
        guildMusicStates.delete(guildId);
    }

    return true;
}

function extractVoiceChannelId(payload = {}) {
    if (typeof payload.channelId === 'string' && payload.channelId.trim()) {
        return payload.channelId.trim();
    }
    if (typeof defaultVoiceChannelId === 'string' && defaultVoiceChannelId.trim()) {
        return defaultVoiceChannelId.trim();
    }
    return '';
}

function extractVoiceUserId(payload = {}) {
    if (typeof payload.userId === 'string' && payload.userId.trim()) {
        return payload.userId.trim();
    }
    if (typeof defaultVoiceUserId === 'string' && defaultVoiceUserId.trim()) {
        return defaultVoiceUserId.trim();
    }
    return '';
}

async function resolveCommandGuild(payload = {}) {
    let guildId = '';

    if (typeof payload.guildId === 'string' && payload.guildId.trim()) {
        guildId = payload.guildId.trim();
    } else if (typeof defaultVoiceGuildId === 'string' && defaultVoiceGuildId.trim()) {
        guildId = defaultVoiceGuildId.trim();
    } else if (client.guilds.cache.size === 1) {
        guildId = [...client.guilds.cache.keys()][0];
    }

    if (!guildId) {
        return { error: 'Nao encontrei o servidor. Define VOICE_GUILD_ID ou envia guildId no pedido.' };
    }

    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
        return { error: `Nao consegui aceder ao servidor ${guildId}.` };
    }

    return { guild };
}

function checkVoicePermissions(guild, channel) {
    const me = guild.members.me;
    if (!me) return null;

    const permissions = channel.permissionsFor(me);
    if (!permissions) return 'Nao consegui validar permissoes no canal de voz.';

    const canView = permissions.has(PermissionsBitField.Flags.ViewChannel);
    const canConnect = permissions.has(PermissionsBitField.Flags.Connect);

    if (!canView || !canConnect) {
        return 'Faltam permissoes para entrar nesse canal de voz.';
    }

    return null;
}

async function ensureVoiceConnectionForTarget(guild, channel) {
    const permissionError = checkVoicePermissions(guild, channel);
    if (permissionError) return { error: permissionError };

    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        let connection = getVoiceConnection(guild.id);

        if (connection && connection.joinConfig.channelId !== channel.id) {
            connection.destroy();
            connection = null;
        }

        if (!connection) {
            connection = joinVoiceChannel({
                channelId: channel.id,
                guildId: guild.id,
                adapterCreator: guild.voiceAdapterCreator,
                selfDeaf: false,
                selfMute: false,
            });
        }

        try {
            await entersState(connection, VoiceConnectionStatus.Ready, 12000);
            await ensureVoiceReceiver(connection, guild.id);
            return { channel, connection };
        } catch (error) {
            lastError = error;
            try {
                connection.destroy();
            } catch {}
            await waitMs(500);
        }
    }

    if (lastError) {
        console.error('Falha ao ligar no canal de voz:', lastError.message ?? lastError);
    }
    return { error: 'Nao consegui entrar no canal de voz.' };
}

async function ensureVoiceReceiver(connection, guildId) {
    if (!connection || !guildId) return;
    if (initializedVoiceReceivers.has(guildId)) return;
    initializedVoiceReceivers.add(guildId);
    try {
        await setupVoiceReceiver(connection, guildId);
    } catch (error) {
        initializedVoiceReceivers.delete(guildId);
        throw error;
    }
}

async function resolveExternalVoiceChannel(guild, payload = {}) {
    const channelId = extractVoiceChannelId(payload);
    if (channelId) {
        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel) {
            return { error: `Nao encontrei o canal ${channelId}.` };
        }
        if (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice) {
            return { error: 'O channelId enviado nao e um canal de voz.' };
        }
        return { channel };
    }

    const configuredChannelName = String(defaultVoiceChannelName ?? '').trim().toLowerCase();
    if (configuredChannelName) {
        const matchedChannel =
            guild.channels.cache.find(
                (channel) =>
                    (channel.type === ChannelType.GuildVoice ||
                        channel.type === ChannelType.GuildStageVoice) &&
                    String(channel.name ?? '').trim().toLowerCase() === configuredChannelName,
            ) ??
            (await guild.channels.fetch().then((channels) => {
                return channels.find(
                    (channel) =>
                        (channel.type === ChannelType.GuildVoice ||
                            channel.type === ChannelType.GuildStageVoice) &&
                        String(channel.name ?? '').trim().toLowerCase() === configuredChannelName,
                );
            }).catch(() => null));

        if (matchedChannel) {
            return { channel: matchedChannel };
        }
    }

    const userId = extractVoiceUserId(payload);
    if (userId) {
        const member = await guild.members.fetch(userId).catch(() => null);
        const channel = member?.voice?.channel ?? null;
        if (!channel) {
            return { error: 'Utilizador configurado nao esta numa sala de voz.' };
        }

        return { channel };
    }

    const activeChannels = new Map();
    for (const state of guild.voiceStates.cache.values()) {
        if (!state?.channel) continue;
        if (state?.member?.user?.bot) continue;
        activeChannels.set(state.channel.id, state.channel);
    }

    if (activeChannels.size === 1) {
        return { channel: [...activeChannels.values()][0] };
    }

    if (activeChannels.size > 1) {
        return {
            error:
                'Ha varias salas de voz ativas. Define VOICE_USER_ID ou VOICE_CHANNEL_ID para escolher uma.',
        };
    }

    return {
        error: 'Sem userId/canal para entrar. Define VOICE_USER_ID ou VOICE_CHANNEL_ID.',
    };
}

async function ensureVoiceConnectionForExternalCommand(payload = {}) {
    const guildResult = await resolveCommandGuild(payload);
    if (guildResult.error) return { error: guildResult.error };

    const existingConnection = getVoiceConnection(guildResult.guild.id);
    if (existingConnection && existingConnection.state.status !== VoiceConnectionStatus.Destroyed) {
        const existingChannelId = existingConnection.joinConfig?.channelId ?? '';
        const existingChannel = existingChannelId
            ? await guildResult.guild.channels.fetch(existingChannelId).catch(() => null)
            : null;

        if (existingChannel) {
            await ensureVoiceReceiver(existingConnection, guildResult.guild.id);
            return { channel: existingChannel, connection: existingConnection, reused: true };
        }

        try {
            existingConnection.destroy();
        } catch {}
    }

    const channelResult = await resolveExternalVoiceChannel(guildResult.guild, payload);
    if (channelResult.error) return { error: channelResult.error };

    return ensureVoiceConnectionForTarget(guildResult.guild, channelResult.channel);
}

function destroyVoiceConnectionForGuild(guildId) {
    const hadMusicState = stopMusicForGuild(guildId, true);
    const connection = getVoiceConnection(guildId);
    if (!connection) return hadMusicState;
    connection.destroy();
    initializedVoiceReceivers.delete(guildId);
    return true;
}

function destroyAnyVoiceConnection() {
    let disconnected = false;

    for (const [guildId] of client.guilds.cache) {
        if (destroyVoiceConnectionForGuild(guildId)) {
            disconnected = true;
        }
    }

    for (const guildId of [...guildMusicStates.keys()]) {
        if (stopMusicForGuild(guildId, true)) {
            disconnected = true;
        }
    }

    initializedVoiceReceivers.clear();

    return disconnected;
}

const witAiToken = process.env.WIT_AI_TOKEN || '';
const directListeningEnabled = process.env.DIRECT_LISTENING_ENABLED !== 'false';

async function transcribeAudio(audioBuffer) {
    if (!witAiToken) {
        console.error('[Voz Debug] WIT_AI_TOKEN não está configurado!');
        transcribeAudio.lastDebug = {
            ok: false,
            error: 'WIT_AI_TOKEN missing',
        };
        return null;
    }
    try {
        const normalizedBuffer = await resamplePcm16Mono(audioBuffer, 48000, 16000).catch((error) => {
            console.error('[Voz Debug] Erro ao reamostrar áudio para Wit.ai:', error.message ?? error);
            return audioBuffer;
        });

        console.log(
            `[Voz Debug] A enviar ${normalizedBuffer.length} bytes para Wit.ai (input=${audioBuffer.length})...`,
        );
        const response = await axios({
            method: 'post',
            url: 'https://api.wit.ai/speech',
            headers: {
                Authorization: `Bearer ${witAiToken}`,
                'Content-Type': 'audio/raw;encoding=signed-integer;bits=16;rate=16000;endian=little',
                Accept: 'application/vnd.wit.20170307+json',
            },
            data: normalizedBuffer,
            timeout: 15000,
            validateStatus: () => true,
        });

        const responseBody =
            typeof response.data === 'string'
                ? (() => {
                      try {
                          return JSON.parse(response.data);
                      } catch {
                          return response.data;
                      }
                  })()
                : response.data;

        const bodyPreview =
            typeof responseBody === 'string'
                ? responseBody.slice(0, 1000)
                : JSON.stringify(responseBody).slice(0, 1000);

        const text =
            responseBody?.text ??
            responseBody?._text ??
            responseBody?.speech?.text ??
            responseBody?.speech?.transcript ??
            null;

        transcribeAudio.lastDebug = {
            ok: response.status >= 200 && response.status < 300,
            status: response.status,
            bodyPreview,
            text,
        };

        console.log(
            `[Voz Debug] Resposta Wit.ai status=${response.status} body=${bodyPreview || '(vazio)'}`,
        );

        if (response.status < 200 || response.status >= 300) {
            return null;
        }

        console.log(`[Voz Debug] Resposta Wit.ai texto="${text ?? ''}"`);
        return text;
    } catch (error) {
        transcribeAudio.lastDebug = {
            ok: false,
            error: error.response
                ? {
                      status: error.response.status,
                      data:
                          typeof error.response.data === 'string'
                              ? error.response.data.slice(0, 1000)
                              : error.response.data,
                  }
                : (error.message || error),
        };
        console.error(
            '[Voz Debug] Erro na transcrição Wit.ai:',
            error.response ? {
                status: error.response.status,
                data: error.response.data,
            } : (error.message || error),
        );
        return null;
    }
}

async function resamplePcm16Mono(buffer, fromRate = 48000, toRate = 16000) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0 || fromRate === toRate) {
        return buffer;
    }

    const ffmpegProcess = spawn(
        ffmpegPath,
        [
            '-hide_banner',
            '-loglevel',
            'error',
            '-f',
            's16le',
            '-ar',
            String(fromRate),
            '-ac',
            '1',
            '-i',
            'pipe:0',
            '-f',
            's16le',
            '-ar',
            String(toRate),
            '-ac',
            '1',
            'pipe:1',
        ],
        {
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
        },
    );

    return new Promise((resolve, reject) => {
        const chunks = [];
        let stderrText = '';

        ffmpegProcess.stdout.on('data', (chunk) => {
            chunks.push(chunk);
        });

        ffmpegProcess.stderr.on('data', (chunk) => {
            stderrText += chunk.toString('utf8');
            if (stderrText.length > 800) {
                stderrText = stderrText.slice(-800);
            }
        });

        ffmpegProcess.once('error', reject);
        ffmpegProcess.once('close', (code) => {
            if (code !== 0) {
                reject(new Error(`ffmpeg_resample_failed:${stderrText.trim() || `exit_${code}`}`));
                return;
            }
            resolve(Buffer.concat(chunks));
        });

        ffmpegProcess.stdin.end(buffer);
    });
}

function downmixStereoPcm16ToMono(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return buffer;
    const frameCount = Math.floor(buffer.length / 4);
    if (frameCount <= 0) return buffer;

    const mono = Buffer.alloc(frameCount * 2);
    for (let i = 0; i < frameCount; i += 1) {
        const left = buffer.readInt16LE(i * 4);
        const right = buffer.readInt16LE(i * 4 + 2);
        const mixed = Math.max(-32768, Math.min(32767, Math.round((left + right) / 2)));
        mono.writeInt16LE(mixed, i * 2);
    }
    return mono;
}

async function speak(guildId, text) {
    if (!text) return;
    console.log(`[Voz Debug] Tentando falar: "${text}" no servidor ${guildId}`);
    try {
        const state = guildMusicStates.get(guildId);
        if (!state) {
            console.log(`[Voz Debug] ERRO: Estado de música (guildMusicState) não encontrado para ${guildId}`);
            return;
        }

        if (!state.connection) {
            console.log(`[Voz Debug] ERRO: Conexão de voz não encontrada no estado para ${guildId}`);
            return;
        }

        const url = googleTTS.getAudioUrl(text, {
            lang: 'pt-PT',
            slow: false,
            host: 'https://translate.google.com',
        });

        console.log(`[Voz Debug] URL gerada: ${url.substring(0, 50)}...`);

        const audioResponse = await axios({
            method: 'get',
            url,
            responseType: 'stream',
        });
        console.log(`[Voz Debug] Stream TTS obtido para ${guildId}.`);

        const ffmpegProcess = spawn(ffmpegPath, [
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            'pipe:0',
            '-f',
            's16le',
            '-ar',
            '48000',
            '-ac',
            '2',
            'pipe:1',
        ], {
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let ffmpegErrorText = '';
        ffmpegProcess.stderr.on('data', (chunk) => {
            ffmpegErrorText += chunk.toString('utf8');
            if (ffmpegErrorText.length > 800) {
                ffmpegErrorText = ffmpegErrorText.slice(-800);
            }
        });

        const cleanup = () => {
            try {
                audioResponse.data?.destroy?.();
            } catch {}
            try {
                ffmpegProcess.stdin?.destroy?.();
            } catch {}
            try {
                ffmpegProcess.stdout?.destroy?.();
            } catch {}
            try {
                if (!ffmpegProcess.killed) ffmpegProcess.kill('SIGKILL');
            } catch {}
        };

        audioResponse.data.pipe(ffmpegProcess.stdin);

        const resource = createAudioResource(ffmpegProcess.stdout, {
            inlineVolume: true,
            inputType: StreamType.Raw,
        });

        console.log(`[Voz Debug] Recurso de áudio criado. Estado do player: ${state.player.state.status}`);

        const volumeRatio = Math.max(0, Math.min(1, (state.volume ?? 80) / 100));
        if (resource.volume) {
            resource.volume.setVolume(volumeRatio);
            console.log(`[Voz Debug] Volume definido para: ${volumeRatio}`);
        }

        state.currentPipelineCleanup = cleanup;
        ffmpegProcess.once('exit', (code) => {
            if (code !== 0) {
                console.error(
                    `[Voz Debug] ffmpeg do TTS terminou com codigo ${code}: ${ffmpegErrorText.trim() || '(sem detalhes)'}`,
                );
            }
        });

        state.player.once(AudioPlayerStatus.Playing, () => {
            console.log(`[Voz Debug] SUCESSO: O bot começou a falar na sala.`);
        });

        state.player.once('error', (error) => {
            console.error(`[Voz Debug] ERRO no Player: ${error.message}`);
            cleanup();
        });

        state.player.play(resource);
        console.log(`[Voz Debug] play() chamado para ${guildId}.`);
        
        // Forçar o player a emitir som e verificar estado
        console.log(`[Voz Debug] Player status antes de tocar: ${state.player.state.status}`);

        // Tentar "acordar" a conexão se estiver ociosa
        if (state.connection.state.status !== VoiceConnectionStatus.Ready) {
            console.log(`[Voz Debug] Conexão não está Ready. Estado atual: ${state.connection.state.status}`);
            await entersState(state.connection, VoiceConnectionStatus.Ready, 5000).catch(() => null);
        }

        await entersState(state.player, AudioPlayerStatus.Playing, 5000).catch(e => {
            console.log(`[Voz Debug] AVISO: Player não entrou em estado Playing em 5s: ${e.message}`);
        });
        console.log(`[Voz Debug] speak() terminou para ${guildId}.`);
        
    } catch (err) {
        console.error('[Voz Debug] ERRO CRÍTICO em speak():', err);
    }
}

async function setupVoiceReceiver(connection, guildId) {
    console.log(`[Voz] Iniciando receiver para o servidor ${guildId}...`);
    
    // Tentar avisar no canal que a escuta está ativa
    try {
        const guild = await client.guilds.fetch(guildId).catch(() => null);
        if (guild) {
            // NÃO usar o targetChannel global (que é para MacAttack)
            // Procurar um canal de texto nesta guilda específica
            const textChannel = guild.systemChannel || 
                               guild.channels.cache.find(c => c.isTextBased() && 
                               (c.name.includes('bot') || c.name.includes('geral') || c.name.includes('chat')));
            
            if (textChannel) {
                await textChannel.send("🎙️ **Escuta Direta Ativada!** Já podes falar comigo dizendo 'Alexa...'.");
                console.log(`[Voz] Mensagem enviada para o canal: ${textChannel.name}`);
            }
            
            // Garantir que temos um estado de música para poder "falar"
            ensureGuildMusicState(guildId, connection);
            console.log(`[Voz] A aguardar 1 segundo para falar boas-vindas...`);
            setTimeout(async () => {
                console.log(`[Voz] Boas-vindas agendada para ${guildId}.`);
                await speak(guildId, "Olá! Já te estou a ouvir. Podes dizer Alexa e o teu pedido.");
            }, 1000);
        }
    } catch (err) {
        console.error('Erro ao inicializar voz/texto:', err);
    }

    if (!directListeningEnabled) {
        console.log(`[Voz] Escuta direta desativada no .env.`);
        return;
    }

    const receiver = connection.receiver;
    
    // Log quando alguém começa a falar
    receiver.speaking.on('start', (userId) => {
        console.log(`[Voz] Utilizador ${userId} começou a falar.`);
        if (userId === client.user.id) return;

        const audioStream = receiver.subscribe(userId, {
            end: {
                behavior: EndBehaviorType.AfterSilence,
                duration: 1000,
            },
        });

        // Discord envia áudio estéreo; mono aqui tende a quebrar a descodificação.
        const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
        const chunks = [];

        audioStream.on('start', () => {
            console.log(`[Áudio] Stream iniciado para o utilizador ${userId}.`);
        });

        audioStream.pipe(decoder).on('data', (chunk) => {
            console.log(`[Áudio] Chunk PCM recebido: ${chunk.length} bytes`);
            chunks.push(chunk);
        });

        audioStream.on('error', (error) => {
            console.error(`[Áudio] Erro no stream do utilizador ${userId}:`, error.message ?? error);
        });

        decoder.on('error', (error) => {
            console.error(`[Áudio] Erro no decoder do utilizador ${userId}:`, error.message ?? error);
        });

        audioStream.on('end', async () => {
            const rawBuffer = Buffer.concat(chunks);
            const buffer = downmixStereoPcm16ToMono(rawBuffer);
            console.log(
                `[Áudio] Capturado buffer de ${rawBuffer.length} bytes de ${userId} (mono=${buffer.length} bytes)`,
            );
            if (buffer.length < 5000) {
                console.log(`[Áudio] Buffer muito curto para processar (${buffer.length} bytes).`);
                return;
            }

            console.log(`[Áudio] Enviando para transcrição...`);
            const text = await transcribeAudio(buffer);
            if (text) {
                console.log(`[Voz ${userId}]: ${text}`);
                await processVoiceCommand(guildId, userId, text);
            } else {
                console.log(`[Áudio] Transcrição falhou ou não retornou texto.`);
            }
        });
    });
}

async function processVoiceCommand(guildId, userId, text) {
    const lowerText = text.toLowerCase().trim();
    console.log(`[Voz Debug] Processando: "${lowerText}"`);
    
    // Lista de wake words possíveis
    const wakeWords = ['alexa', 'alex', 'alessa', 'alecra'];
    let cleanText = '';
    let foundWakeWord = false;

    for (const ww of wakeWords) {
        if (lowerText.includes(ww)) {
            foundWakeWord = true;
            cleanText = lowerText.split(ww)[1].trim();
            break;
        }
    }

    const directCommandText = lowerText.replace(/^alexa[\s,]*/i, '').trim();
    const commandText = foundWakeWord ? cleanText : directCommandText;

    if (foundWakeWord || /^(tocar|poe|coloca|mete|reproduz|proxima|passa|salta|troca|muda|pausa|retoma|continua|despausa|para|sai|termina|desliga|volume|pergunta|responde|explica|quero saber|diz para mim)\b/i.test(commandText)) {
        if (!foundWakeWord) {
            cleanText = commandText;
            console.log(`[Voz Debug] Comando direto detetado sem wake word: "${cleanText}"`);
        }

        // Se a wake word foi dita mas sem comando, ignorar
        if (!cleanText) {
            console.log(`[Voz Debug] Wake word detetada mas sem comando.`);
            return;
        }

        // Tentar mapear comandos comuns
        if (cleanText.includes('tocar') || cleanText.includes('poe') || cleanText.includes('coloca') || cleanText.includes('mete') || cleanText.includes('reproduz')) {
            const musica = cleanText.replace(/tocar|poe|coloca|mete|reproduz/g, '').trim();
            if (musica) {
                console.log(`[Voz Debug] Executando tocar: ${musica}`);
                await executeBotCommand('tocar', { guildId, userId, musica });
            }
        } else if (cleanText.includes('proxima') || cleanText.includes('passa') || cleanText.includes('salta') || cleanText.includes('troca') || cleanText.includes('muda')) {
            console.log(`[Voz Debug] Executando proxima`);
            await executeBotCommand('proxima', { guildId });
        } else if (cleanText.includes('pausa')) {
            console.log(`[Voz Debug] Executando pausar`);
            await executeBotCommand('pausar', { guildId });
        } else if (cleanText.includes('retoma') || cleanText.includes('continua') || cleanText.includes('despausa')) {
            console.log(`[Voz Debug] Executando retomar`);
            await executeBotCommand('retomar', { guildId });
        } else if (cleanText.includes('para') || cleanText.includes('sai') || cleanText.includes('termina') || cleanText.includes('desliga')) {
            console.log(`[Voz Debug] Executando sair`);
            await executeBotCommand('sair', { guildId });
        } else if (cleanText.includes('volume')) {
            const nivel = parseInt(cleanText.match(/\d+/)?.[0]);
            if (!isNaN(nivel)) {
                console.log(`[Voz Debug] Executando volume: ${nivel}`);
                await executeBotCommand('volume', { guildId, nivel });
            }
        } else {
            console.log(`[Voz Debug] Enviando comando não reconhecido para o assistente IA: ${cleanText}`);
            const result = await runAssistant(guildId, userId, cleanText);
            if (result.ok) {
                console.log(`Assistente Voz: ${result.message}`);
            }
        }
    } else {
        console.log(`[Voz Debug] Nenhuma wake word detetada em: "${lowerText}"`);
    }
}

async function runVoiceDiagnostics(guildId, userId, durationMs = 10000) {
    const voice = await ensureVoiceConnectionForExternalCommand({ guildId, userId });
    if (voice.error) {
        return { ok: false, status: 400, message: voice.error };
    }

    ensureGuildMusicState(voice.channel.guild.id, voice.connection);
    await ensureVoiceReceiver(voice.connection, voice.channel.guild.id);

    const receiver = voice.connection.receiver;
    let speakingStarts = 0;
    let audioStreams = 0;
    let audioBytes = 0;
    let lastSpeakerId = '';
    const chunks = [];

    const onSpeakingStart = (speakerId) => {
        speakingStarts += 1;
        lastSpeakerId = speakerId;
        console.log(`[VozDiag] speaking start: ${speakerId}`);

        if (speakerId === client.user?.id) return;
        audioStreams += 1;

        const audioStream = receiver.subscribe(speakerId, {
            end: {
                behavior: EndBehaviorType.AfterSilence,
                duration: 1000,
            },
        });

        const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });

        audioStream.pipe(decoder).on('data', (chunk) => {
            audioBytes += chunk.length;
            chunks.push(chunk);
            console.log(`[VozDiag] chunk pcm=${chunk.length} bytes`);
        });

        audioStream.on('error', (error) => {
            console.error(`[VozDiag] stream error: ${error.message ?? error}`);
        });

        decoder.on('error', (error) => {
            console.error(`[VozDiag] decoder error: ${error.message ?? error}`);
        });
    };

    receiver.speaking.on('start', onSpeakingStart);

    try {
        await waitMs(durationMs);
    } finally {
        receiver.speaking.off('start', onSpeakingStart);
    }

    let transcript = '';
    const buffer = downmixStereoPcm16ToMono(Buffer.concat(chunks));
    if (buffer.length > 0) {
        console.log(`[VozDiag] transcribing buffer=${buffer.length} bytes`);
        transcript = (await transcribeAudio(buffer)) || '';
    }

    return {
        ok: true,
        status: 200,
        message:
            `Diagnóstico de voz em ${voice.channel.name}: speakingStarts=${speakingStarts}, ` +
            `audioStreams=${audioStreams}, audioBytes=${audioBytes}, lastSpeakerId=${lastSpeakerId || '-'}, ` +
            `durationMs=${durationMs}` +
            (transcript ? `, transcript="${transcript}"` : '') +
            (transcribeAudio.lastDebug
                ? `, wit=${JSON.stringify(transcribeAudio.lastDebug).slice(0, 500)}`
                : '') +
            '.',
    };
}

async function executeBotCommand(rawCommand, rawPayload = {}) {
    const command = normalizeCommand(rawCommand);
    const payload =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload) ? rawPayload : {};

    if (command === 'assistente') {
        const pergunta =
            typeof payload.pergunta === 'string'
                ? payload.pergunta.trim()
                : typeof payload.texto === 'string'
                  ? payload.texto.trim()
                  : '';

        if (!pergunta) {
            return { ok: false, status: 400, message: 'Envia a pergunta no campo payload.pergunta.' };
        }

        const guildId =
            typeof payload.guildId === 'string' && payload.guildId.trim()
                ? payload.guildId.trim()
                : typeof defaultVoiceGuildId === 'string' && defaultVoiceGuildId.trim()
                  ? defaultVoiceGuildId.trim()
                  : client.guilds.cache.size === 1
                    ? [...client.guilds.cache.keys()][0]
                    : 'global';

        const userId =
            typeof payload.userId === 'string' && payload.userId.trim()
                ? payload.userId.trim()
                : typeof defaultVoiceUserId === 'string' && defaultVoiceUserId.trim()
                  ? defaultVoiceUserId.trim()
                  : 'alexa-user';

        const answer = await runAssistant(guildId, userId, pergunta);
        return { ok: answer.ok, status: answer.ok ? 200 : 400, message: answer.message };
    }

    if (command === 'entrar') {
        const voice = await ensureVoiceConnectionForExternalCommand(payload);
        if (voice.error) return { ok: false, status: 400, message: voice.error };
        ensureGuildMusicState(voice.channel.guild.id, voice.connection);
        console.log(`[Voz Debug] Agendando fala de entrada para ${voice.channel.guild.id}.`);
        setTimeout(() => {
            void speak(voice.channel.guild.id, 'Olá! Já te estou a ouvir. Podes dizer Alexa e o teu pedido.');
        }, 1200);
        return { ok: true, status: 200, message: `Entrei na sala ${voice.channel.name}. Pode pedir por voz.` };
    }

    if (command === 'tocar') {
        const musica =
            typeof payload.musica === 'string' && payload.musica.trim() ? payload.musica.trim() : null;

        const guildResult = await resolveCommandGuild(payload);
        if (guildResult.error) return { ok: false, status: 400, message: guildResult.error };

        let voice = getVoiceConnection(guildResult.guild.id);
        let voiceChannel = null;

        if (voice && voice.state.status !== VoiceConnectionStatus.Destroyed) {
            const existingChannelId = voice.joinConfig?.channelId ?? '';
            voiceChannel = existingChannelId
                ? await guildResult.guild.channels.fetch(existingChannelId).catch(() => null)
                : null;
        }

        if (!voice || !voiceChannel) {
            const resolvedVoice = await ensureVoiceConnectionForExternalCommand({
                ...payload,
                guildId: guildResult.guild.id,
            });
            if (resolvedVoice.error) return { ok: false, status: 400, message: resolvedVoice.error };
            voice = resolvedVoice.connection;
            voiceChannel = resolvedVoice.channel;
        }

        if (!voice || !voiceChannel) {
            return { ok: false, status: 400, message: 'Nao consegui encontrar a sala de voz.' };
        }

        if (!musica) {
            return { ok: true, status: 200, message: `Entrei na sala ${voiceChannel.name}. Diz a musica.` };
        }

        const guildId = voiceChannel.guild.id;
        const state = ensureGuildMusicState(guildId, voice);
        const wasBusy = isPlayerBusy(state) || state.queue.length > 0 || Boolean(state.currentTrack);

        let track;
        try {
            track = await resolveTrackFromQuery(musica);
        } catch (error) {
            const reason = error?.message ?? 'track_not_found';
            if (reason === 'track_not_found') {
                return { ok: false, status: 404, message: `Nao encontrei resultados para ${musica}.` };
            }
            return { ok: false, status: 400, message: `Nao consegui preparar ${musica}.` };
        }

        state.queue.push(track);
        const startResult = await playNextTrack(guildId);

        if (!wasBusy) {
            if (!startResult?.started) {
                return {
                    ok: false,
                    status: 503,
                    message:
                        `Encontrei ${track.title}, mas nao consegui iniciar a reproducao agora. ` +
                        'Verifica se yt-dlp e ffmpeg estao disponiveis no servidor.',
                };
            }
            return {
                ok: true,
                status: 200,
                message: `A tocar agora: ${track.title}.`,
            };
        }

        return {
            ok: true,
            status: 200,
            message: `Adicionado a fila: ${track.title}.`,
        };
    }

    if (command === 'proxima') {
        const guildResult = await resolveCommandGuild(payload);
        if (guildResult.error) {
            return { ok: false, status: 400, message: guildResult.error };
        }

        const state = getMusicStateForGuild(guildResult.guild.id);
        if (!state || (!state.currentTrack && state.queue.length === 0)) {
            return { ok: true, status: 200, message: 'Nao ha musicas na fila.' };
        }

        state.player.stop(true);
        return { ok: true, status: 200, message: 'A passar para a proxima musica.' };
    }

    if (command === 'pausar') {
        const guildResult = await resolveCommandGuild(payload);
        if (guildResult.error) {
            return { ok: false, status: 400, message: guildResult.error };
        }

        const state = getMusicStateForGuild(guildResult.guild.id);
        if (!state) {
            return { ok: true, status: 200, message: 'Nao ha musica ativa para pausar.' };
        }

        const paused = state.player.pause(true);
        if (!paused) {
            return { ok: true, status: 200, message: 'Nao ha musica ativa para pausar.' };
        }

        return { ok: true, status: 200, message: 'Musica pausada.' };
    }

    if (command === 'retomar') {
        const guildResult = await resolveCommandGuild(payload);
        if (guildResult.error) {
            return { ok: false, status: 400, message: guildResult.error };
        }

        const state = getMusicStateForGuild(guildResult.guild.id);
        if (!state) {
            return { ok: true, status: 200, message: 'Nao ha musica pausada.' };
        }

        const resumed = state.player.unpause();
        if (!resumed) {
            return { ok: true, status: 200, message: 'Nao ha musica pausada.' };
        }

        return { ok: true, status: 200, message: 'A retomar a musica.' };
    }

    if (command === 'parar' || command === 'sair') {
        let disconnected = false;

        const guildResult = await resolveCommandGuild(payload);
        if (!guildResult.error) {
            disconnected = destroyVoiceConnectionForGuild(guildResult.guild.id);
        } else {
            disconnected = destroyAnyVoiceConnection();
        }

        if (!disconnected) {
            return { ok: true, status: 200, message: 'Nao estou ligado a nenhuma sala de voz.' };
        }

        if (command === 'parar') {
            return {
                ok: true,
                status: 200,
                message: 'Musica parada, fila limpa e sai da sala de voz.',
            };
        }

        return { ok: true, status: 200, message: 'Saí da sala de voz.' };
    }

    if (command === 'volume') {
        const nivel = Number.parseInt(String(payload.nivel ?? ''), 10);
        if (!Number.isFinite(nivel) || nivel < 0 || nivel > 100) {
            return { ok: false, status: 400, message: 'O volume deve estar entre 0 e 100.' };
        }

        const guildResult = await resolveCommandGuild(payload);
        if (guildResult.error) {
            return { ok: false, status: 400, message: guildResult.error };
        }

        const guildId = guildResult.guild.id;
        guildVolumePreferences.set(guildId, nivel);
        const state = getMusicStateForGuild(guildId);

        if (state) {
            state.volume = nivel;
            if (state.currentResource?.volume) {
                const ratio = Math.max(0, Math.min(1, nivel / 100));
                state.currentResource.volume.setVolume(ratio);
            }
        }

        return { ok: true, status: 200, message: `Volume definido para ${nivel}%.` };
    }

    return { ok: false, status: 400, message: 'Comando nao reconhecido.' };
}

const alexaWebSkill = createAlexaWebSkill({
    skillId: alexaSkillId,
    isBotReady: () => client.isReady(),
    runCommand: async (command, payload = {}) =>
        executeBotCommand(command, {
            ...(payload && typeof payload === 'object' ? payload : {}),
            source: 'alexa',
        }),
    logError: (...args) => console.error(...args),
});

function buildAlexaPlainTextResponse(text, shouldEndSession = true) {
    return {
        version: '1.0',
        response: {
            shouldEndSession,
            outputSpeech: {
                type: 'PlainText',
                text,
            },
        },
    };
}

function sendJsonResponse(response, status, body) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(body));
}

function readRequestBody(request, maxBytes = 64 * 1024) {
    return new Promise((resolve, reject) => {
        let bytes = 0;
        let body = '';

        request.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
                reject(new Error('payload_too_large'));
                request.destroy();
                return;
            }
            body += chunk.toString('utf8');
        });

        request.on('end', () => resolve(body));
        request.on('error', reject);
    });
}

function isAuthorizedRequest(request) {
    if (!botCommandToken) return true;
    const authHeader = request.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    return token === botCommandToken;
}

function startHttpCommandServer() {
    if (!enableHttpCommands) {
        console.log('HTTP commands desativados (ENABLE_HTTP_COMMANDS=false).');
        return;
    }

    if (!Number.isFinite(httpCommandPort) || httpCommandPort <= 0) {
        console.error('BOT_COMMAND_PORT invalido. Servidor HTTP de comandos nao iniciado.');
        return;
    }

    const server = http.createServer(async (request, response) => {
        try {
            const method = request.method ?? 'GET';
            const requestUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
            const pathname = requestUrl.pathname;

            if (method === 'GET' && pathname === '/health') {
                sendJsonResponse(response, 200, { ok: true, service: 'botdiscord', ready: client.isReady() });
                return;
            }

            if (method === 'POST' && pathname === '/alexa-skill') {
                console.log(
                    `Alexa HTTPS request recebido (host=${request.headers.host ?? '-'} ua=${request.headers['user-agent'] ?? '-'})`,
                );
                if (!alexaSkillId) {
                    sendJsonResponse(
                        response,
                        503,
                        buildAlexaPlainTextResponse('A skill Alexa ainda nao esta configurada neste servidor.'),
                    );
                    return;
                }

                const bodyText = await readRequestBody(request);

                if ((process.env.ALEXA_SKIP_SIGNATURE_VERIFICATION ?? '').trim().toLowerCase() !== 'true') {
                    try {
                        await alexaRequestSignatureVerifier.verify(bodyText, request.headers);
                        await alexaTimestampVerifier.verify(bodyText);
                    } catch (error) {
                        console.error('Pedido Alexa HTTPS rejeitado:', error?.message ?? error);
                        response.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
                        response.end('Unauthorized');
                        return;
                    }
                } else {
                    console.log('Alexa HTTPS signature verification desativada para debug.');
                }

                let requestEnvelope;
                try {
                    requestEnvelope = JSON.parse(bodyText);
                } catch {
                    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                    response.end('Invalid JSON');
                    return;
                }

                try {
                    const skillResponse = await alexaWebSkill.invoke(requestEnvelope);
                    const sanitizedResponse = {
                        version: skillResponse?.version ?? '1.0',
                        sessionAttributes: skillResponse?.sessionAttributes ?? {},
                        response: skillResponse?.response ?? {},
                    };

                    sendJsonResponse(response, 200, sanitizedResponse);
                } catch (error) {
                    console.error('Erro ao processar pedido Alexa HTTPS:', error);
                    sendJsonResponse(
                        response,
                        200,
                        buildAlexaPlainTextResponse('Tive um erro interno. Tenta novamente em segundos.'),
                    );
                }
                return;
            }

            if (method === 'POST' && (pathname === '/alexa-command' || pathname === '/bot-command')) {
                if (!isAuthorizedRequest(request)) {
                    sendJsonResponse(response, 401, { ok: false, message: 'Nao autorizado.' });
                    return;
                }

                const bodyText = await readRequestBody(request);
                let payload = {};

                if (bodyText.trim()) {
                    try {
                        payload = JSON.parse(bodyText);
                    } catch {
                        sendJsonResponse(response, 400, { ok: false, message: 'JSON invalido.' });
                        return;
                    }
                }

                if (!client.isReady()) {
                    sendJsonResponse(response, 503, { ok: false, message: 'Bot ainda nao esta pronto.' });
                    return;
                }

                const command = normalizeCommand(payload.command);
                const commandPayload =
                    payload.payload && typeof payload.payload === 'object' ? payload.payload : {};
                const isAlexaRoute = pathname === '/alexa-command';

                if (!command) {
                    sendJsonResponse(response, 400, { ok: false, message: 'Campo command em falta.' });
                    return;
                }

                if (isAlexaRoute && !commandPayload.source) {
                    commandPayload.source = 'alexa';
                }

                console.log(
                    `HTTP command recebido: ${command} (guildId=${commandPayload.guildId ?? '-'} userId=${commandPayload.userId ?? '-'})`,
                );
                const runCommand = async () => {
                    try {
                        return await executeBotCommand(command, commandPayload);
                    } catch (error) {
                        console.error('Erro ao executar comando HTTP:', error);
                        return { ok: false, status: 500, message: 'Erro interno ao executar comando.' };
                    }
                };

                const commandPromise = runCommand();

                if (
                    isAlexaRoute &&
                    Number.isFinite(alexaCommandResponseTimeoutMs) &&
                    alexaCommandResponseTimeoutMs > 0
                ) {
                    let timeoutId = null;
                    const timeoutPromise = new Promise((resolve) => {
                        timeoutId = setTimeout(() => resolve({ timedOut: true }), alexaCommandResponseTimeoutMs);
                    });

                    const raced = await Promise.race([
                        commandPromise.then((result) => ({ timedOut: false, result })),
                        timeoutPromise,
                    ]);

                    if (timeoutId) clearTimeout(timeoutId);

                    if (raced.timedOut) {
                        commandPromise
                            .then((result) => {
                                console.log(
                                    `Alexa command concluido apos resposta rapida: ${command} -> ${result.status ?? (result.ok ? 200 : 400)}`,
                                );
                            })
                            .catch((error) => {
                                console.error('Erro assinc no comando Alexa:', error);
                            });

                        sendJsonResponse(response, 202, {
                            ok: true,
                            status: 202,
                            message: 'Pedido recebido. Vou continuar a executar agora.',
                        });
                        return;
                    }

                    sendJsonResponse(
                        response,
                        raced.result.status ?? (raced.result.ok ? 200 : 400),
                        raced.result,
                    );
                    return;
                }

                const result = await commandPromise;
                sendJsonResponse(response, result.status ?? (result.ok ? 200 : 400), result);
                return;
            }

            sendJsonResponse(response, 404, { ok: false, message: 'Rota nao encontrada.' });
        } catch (error) {
            if (error?.message === 'payload_too_large') {
                sendJsonResponse(response, 413, { ok: false, message: 'Payload demasiado grande.' });
                return;
            }
            console.error('Erro no servidor HTTP de comandos:', error);
            sendJsonResponse(response, 500, { ok: false, message: 'Erro interno.' });
        }
    });

    server.on('error', (error) => {
        console.error('Falha ao iniciar servidor HTTP de comandos:', error.message);
    });

    server.listen(httpCommandPort, httpCommandHost, () => {
        console.log(`HTTP command endpoint ativo em http://${httpCommandHost}:${httpCommandPort}/alexa-command`);
        if (alexaSkillId) {
            console.log(`Alexa HTTPS endpoint ativo em http://${httpCommandHost}:${httpCommandPort}/alexa-skill`);
        }
    });
}

client.once(Events.ClientReady, async (readyClient) => {
    console.log(`Ready! Logged in as ${readyClient.user.tag}`);
    const guildCount = await readyClient.guilds.fetch().then((g) => g.size).catch(() => 0);
    console.log(`Guilds visible to bot: ${guildCount}`);

    try {
        const slashCommands = [
            { name: 'entrar', description: 'Entra na tua sala de voz' },
            {
                name: 'transmitir',
                description: 'Abre a Activity de transmissao com um link de stream',
                options: [
                    {
                        type: 3,
                        name: 'link',
                        description: 'Link da playlist ou stream a transmitir',
                        required: true,
                    },
                ],
            },
            {
                name: 'tocar',
                description: 'Toca uma musica na call de voz',
                options: [
                    {
                        type: 3,
                        name: 'musica',
                        description: 'Nome ou link da musica',
                        required: true,
                    },
                ],
            },
            { name: 'proxima', description: 'Salta para a proxima musica' },
            { name: 'pausar', description: 'Pausa a musica atual' },
            { name: 'retomar', description: 'Retoma a musica pausada' },
            { name: 'parar', description: 'Para a musica e limpa a fila' },
            { name: 'sair', description: 'Sai da sala de voz' },
            {
                name: 'volume',
                description: 'Define o volume do bot',
                options: [
                    {
                        type: 4,
                        name: 'nivel',
                        description: 'Volume de 0 a 100',
                        min_value: 0,
                        max_value: 100,
                        required: true,
                    },
                ],
            },
            {
                name: 'assistente',
                description: 'Fala com a assistente inteligente',
                options: [
                    {
                        type: 3,
                        name: 'pergunta',
                        description: 'Pergunta ou pedido para a assistente',
                        required: true,
                    },
                ],
            },
            {
                name: 'vozteste',
                description: 'Testa o parser de comandos de voz sem microfone',
                options: [
                    {
                        type: 3,
                        name: 'texto',
                        description: 'Texto que o bot deve interpretar como voz',
                        required: true,
                    },
                ],
            },
            {
                name: 'vozdiag',
                description: 'Diagnostica se o bot recebe audio na sala',
                options: [
                    {
                        type: 4,
                        name: 'segundos',
                        description: 'Tempo de captura em segundos',
                        min_value: 5,
                        max_value: 30,
                        required: false,
                    },
                ],
            },
        ];

        await readyClient.application.commands.set(slashCommands);
        console.log(`Slash commands globais em portugues sincronizados: ${slashCommands.map((cmd) => cmd.name).join(', ')}`);

        const commandGuildId = (process.env.GUILD_ID ?? '').trim();
        if (commandGuildId) {
            const commandGuild = await readyClient.guilds.fetch(commandGuildId).catch(() => null);
            if (commandGuild) {
                await commandGuild.commands.set(slashCommands);
                console.log(`Slash commands do servidor ${commandGuildId} sincronizados: ${slashCommands.map((cmd) => cmd.name).join(', ')}`);
            }
        }
    } catch (error) {
        console.error('Failed to sync slash commands:', error);
    }

    try {
        targetChannel = await resolveTargetChannel(readyClient);
        if (!targetChannel && !webhookUrl) {
            console.error('Nenhum canal valido encontrado para notificacoes do MacAttack.');
            return;
        }

        if (targetChannel) {
            console.log(`Notifications channel: ${targetChannel.id}`);
        } else {
            console.log('Notifications via DISCORD_WEBHOOK_URL (fallback).');
        }
        
        // Agendar atualização diária de expiração (a cada 24h)
        setInterval(() => {
            void updateExpiringMessages();
        }, 24 * 60 * 60 * 1000);
        
        // Executar uma vez no arranque (opcional, para atualizar logo o que mudou enquanto esteve offline)
        setTimeout(() => {
            void updateExpiringMessages();
        }, 5000);

        if (defaultVoiceGuildId || defaultVoiceChannelId || defaultVoiceChannelName) {
            try {
                const autoVoice = await ensureVoiceConnectionForExternalCommand({
                    guildId: defaultVoiceGuildId || undefined,
                    channelId: defaultVoiceChannelId || undefined,
                });
                if (autoVoice?.connection && autoVoice?.channel) {
                    ensureGuildMusicState(autoVoice.channel.guild.id, autoVoice.connection);
                    console.log(`Voice receiver ativo em ${autoVoice.channel.name} (${autoVoice.channel.guild.id}).`);
                } else if (autoVoice?.error) {
                    console.log(`Auto voice join indisponivel: ${autoVoice.error}`);
                }
            } catch (error) {
                console.error('Falha ao auto-entrar na sala de voz:', error.message ?? error);
            }
        }

        startMonitor();
        startHttpCommandServer();
    } catch (error) {
        if (webhookUrl) {
            console.log('Canal nao encontrado. A usar DISCORD_WEBHOOK_URL como fallback.');
            startMonitor();
            startHttpCommandServer();
        } else {
            console.error('Falha ao configurar canal de notificacao:', error.message);
        }
    }
});

client.on(Events.MessageCreate, async (message) => {
    // Proteção: Ignorar se não for no servidor autorizado ou se for bot
    if (message.author.bot) return;
    if (process.env.GUILD_ID && message.guild?.id !== process.env.GUILD_ID) return;
    if (!enableMessageContent) return;

    if (message.content === '!ping') {
        await message.reply('Pong!');
        return;
    }

    if (message.content === '!oi') {
        await message.reply(`Ola, ${message.author.username}! Como posso ajudar?`);
    }
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    console.log(
        `[Slash] Recebido comando /${interaction.commandName} de ${interaction.user.tag} no guild ${interaction.guildId ?? '-'}`,
    );

    try {
        if (interaction.commandName === 'entrar') {
            await interaction.deferReply();
            const result = await executeBotCommand('entrar', {
                guildId: interaction.guildId,
                userId: interaction.user.id,
            });
            await interaction.editReply(result.message);
            return;
        }

        if (interaction.commandName === 'transmitir') {
            if (!interaction.inGuild()) {
                await interaction.reply({
                    content: 'Este comando so funciona dentro de um servidor.',
                    ephemeral: true,
                });
                return;
            }

            const link = normalizeTransmissionLink(interaction.options.getString('link', true));
            if (!link) {
                await interaction.reply({
                    content: 'Envia um link http/https valido para a transmissao.',
                    ephemeral: true,
                });
                return;
            }

            const memberVoiceChannel = interaction.member?.voice?.channel ?? null;
            if (!memberVoiceChannel) {
                await interaction.reply({
                    content: 'Entra primeiro numa sala de voz e depois usa `/transmitir link`.',
                    ephemeral: true,
                });
                return;
            }

            rememberTransmissionSession({
                guildId: interaction.guildId,
                textChannelId: interaction.channelId,
                voiceChannelId: memberVoiceChannel.id,
                userId: interaction.user.id,
                link,
            });

            if (!activityLaunchEnabled) {
                const storedSession = guildTransmissionSessions.get(interaction.guildId);
                const persistResult = await persistTransmissionSession(storedSession);
                await interaction.reply({
                    content:
                        `Sessao preparada para **${memberVoiceChannel.name}** (voiceChannelId: ${memberVoiceChannel.id}).\n` +
                        `Abertura automatica da Activity esta desativada neste bot.\n` +
                        `Link manual: https://botdiscord-activity-session.testecanva2024222.workers.dev/activity?guildId=${interaction.guildId}&voiceChannelId=${memberVoiceChannel.id}` +
                        (persistResult.ok
                            ? '\nSessao guardada no endpoint 24/7.'
                            : persistResult.skipped
                              ? '\nSessao guardada localmente (sem endpoint 24/7 configurado).'
                              : '\nSessao criada, mas falhou guardar no endpoint 24/7.'),
                    ephemeral: true,
                });
                return;
            }

            try {
                await interaction.launchActivity();
                const storedSession = guildTransmissionSessions.get(interaction.guildId);
                const persistResult = await persistTransmissionSession(storedSession);
                await interaction.followUp({
                    content:
                        `Activity aberta para a sala **${memberVoiceChannel.name}**.\n` +
                        `voiceChannelId: ${memberVoiceChannel.id}\n` +
                        `Fonte preparada no backend.` +
                        (persistResult.ok
                            ? '\nSessao guardada no endpoint 24/7.'
                            : persistResult.skipped
                              ? '\nSessao guardada localmente (sem endpoint 24/7 configurado).'
                              : '\nActivity aberta, mas falhou guardar a sessao no endpoint 24/7.'),
                    ephemeral: true,
                });
            } catch (launchError) {
                const apiCode = launchError?.code ?? null;
                if (apiCode === 50234) {
                    await interaction.reply({
                        content:
                            `Sessao preparada para **${memberVoiceChannel.name}** (voiceChannelId: ${memberVoiceChannel.id}).\n` +
                            `A Activity nao abriu porque a app Discord ainda nao tem a flag EMBEDDED.\n` +
                            `No portal de developers, ativa Activities/Embedded App para esta app e testa novamente.\n` +
                            `Link de teste manual: https://botdiscord-activity-session.testecanva2024222.workers.dev/activity?guildId=${interaction.guildId}&voiceChannelId=${memberVoiceChannel.id}`,
                        ephemeral: true,
                    });
                    return;
                }
                throw launchError;
            }
            return;
        }

        if (interaction.commandName === 'tocar') {
            await interaction.deferReply();
            const musica = interaction.options.getString('musica', true);
            const result = await executeBotCommand('tocar', {
                guildId: interaction.guildId,
                userId: interaction.user.id,
                musica,
            });
            await interaction.editReply(result.message);
            return;
        }

        if (interaction.commandName === 'proxima') {
            const result = await executeBotCommand('proxima', { guildId: interaction.guildId });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'pausar') {
            const result = await executeBotCommand('pausar', { guildId: interaction.guildId });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'retomar') {
            const result = await executeBotCommand('retomar', { guildId: interaction.guildId });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'parar') {
            const result = await executeBotCommand('parar', { guildId: interaction.guildId });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'sair') {
            const result = await executeBotCommand('sair', { guildId: interaction.guildId });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'volume') {
            const nivel = interaction.options.getInteger('nivel', true);
            const result = await executeBotCommand('volume', { guildId: interaction.guildId, nivel });
            await interaction.reply(result.message);
            return;
        }

        if (interaction.commandName === 'assistente') {
            await interaction.deferReply();
            const pergunta = interaction.options.getString('pergunta', true);
            const result = await runAssistant(interaction.guildId, interaction.user.id, pergunta);
            await interaction.editReply(result.message);
            return;
        }

        if (interaction.commandName === 'vozteste') {
            await interaction.deferReply({ ephemeral: true });
            const texto = interaction.options.getString('texto', true);
            await processVoiceCommand(interaction.guildId ?? 'global', interaction.user.id, texto);
            await interaction.editReply(`Processado como voz: ${texto}`);
            return;
        }

        if (interaction.commandName === 'vozdiag') {
            await interaction.deferReply({ ephemeral: true });
            const segundos = interaction.options.getInteger('segundos') ?? 10;
            const result = await runVoiceDiagnostics(
                interaction.guildId ?? 'global',
                interaction.user.id,
                segundos * 1000,
            );
            await interaction.editReply(result.message);
            return;
        }
    } catch (error) {
        console.error('Erro ao tratar comando slash:', error);
        try {
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply('Deu erro ao executar o comando.');
            } else {
                await interaction.reply({ content: 'Deu erro ao executar o comando.', ephemeral: true });
            }
        } catch {}
    }
});

process.on('SIGINT', () => {
    if (monitorTimer) clearInterval(monitorTimer);
    destroyAnyVoiceConnection();
    client.destroy();
    process.exit(0);
});

process.on('SIGTERM', () => {
    if (monitorTimer) clearInterval(monitorTimer);
    destroyAnyVoiceConnection();
    client.destroy();
    process.exit(0);
});

client.login(process.env.DISCORD_TOKEN);
