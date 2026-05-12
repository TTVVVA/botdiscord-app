# Deploy 24/7 Gratis (Oracle Always Free)

Este guia coloca o bot online 24/7 sem PC ligado, com IA local (gratis) via Ollama.

## 1) Criar VM Always Free

No Oracle Cloud:

1. Criar `Compute Instance` Always Free (Ubuntu 22.04).
2. Abrir portas de entrada no Security List/NSG:
   - `22` (SSH)
   - `8787` (endpoint `/alexa-command`) se fores expor diretamente.
3. Associar IP publico.

## 2) Preparar servidor

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install git curl ca-certificates gnupg
```

Instalar Node.js 22:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt -y install nodejs
node -v
npm -v
```

## 3) Clonar projeto e instalar dependencias

```bash
cd /opt
sudo git clone https://github.com/<teu-user>/<teu-repo>.git botdiscord
cd /opt/botdiscord
sudo npm install --omit=dev
```

## 4) Configurar `.env`

```bash
sudo cp .env.example .env
sudo nano .env
```

Preencher no minimo:

- `DISCORD_TOKEN`
- `APP_ID`
- `PUBLIC_KEY`
- `GUILD_ID`
- `DISCORD_CHANNEL_ID`
- `BOT_COMMAND_TOKEN` (token forte)
- `VOICE_GUILD_ID`

Manter para modo gratis local:

- `AI_ENABLED=true`
- `AI_API_BASE_URL=http://127.0.0.1:11434/v1`
- `OPENAI_MODEL=qwen2.5:3b`

## 5) Instalar IA local (Ollama)

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo systemctl enable --now ollama
ollama pull qwen2.5:3b
```

Teste rapido:

```bash
curl http://127.0.0.1:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen2.5:3b","messages":[{"role":"user","content":"responde apenas ok"}]}'
```

## 6) Criar servico systemd do bot

```bash
sudo cp deploy/botdiscord.service /etc/systemd/system/botdiscord.service
sudo systemctl daemon-reload
sudo systemctl enable --now botdiscord
sudo systemctl status botdiscord --no-pager
```

Logs:

```bash
journalctl -u botdiscord -f
```

## 7) Testar endpoint Alexa

```bash
curl http://127.0.0.1:8787/health
```

```bash
curl -X POST http://127.0.0.1:8787/alexa-command \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <BOT_COMMAND_TOKEN>" \
  -d '{"command":"assistente","payload":{"pergunta":"quem es?"}}'
```

## 8) Ligar Alexa

Na AWS Lambda (skill Alexa):

- `BOT_COMMAND_ENDPOINT=https://<teu-dominio>/alexa-command`
- `BOT_COMMAND_TOKEN=<mesmo token do .env>`

Importar o modelo:

- `alexa/skill-model.pt-PT.json`

## 9) Expor HTTPS gratis (opcoes)

Opcoes comuns:

1. Cloudflare Tunnel (gratis) para expor `http://localhost:8787` com HTTPS.
2. Nginx + certificado TLS (Let's Encrypt) num dominio proprio.

Alexa precisa de endpoint HTTPS publico.
