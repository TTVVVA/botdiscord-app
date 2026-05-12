# Deploy do bot no Cloudflare Workers (sem cartao)

## 1) Instalar dependencias

```powershell
npm install
```

## 2) Login no Cloudflare

```powershell
npx wrangler login
```

## 3) Configurar segredo no Worker

Use a `PUBLIC_KEY` da sua aplicacao Discord.

```powershell
npx wrangler secret put DISCORD_PUBLIC_KEY
```

## 4) Deploy do Worker

```powershell
npm run deploy
```

Guarde a URL publicada (exemplo: `https://botdiscord.<subdominio>.workers.dev`).

## 5) Configurar Interactions Endpoint URL no Discord

No portal de dev do Discord, em `General Information`, preencha:

- `Interactions Endpoint URL` = URL do Worker publicada no passo anterior

Se a assinatura estiver valida, o Discord vai aceitar e salvar.

## 6) Registrar slash commands

Opcional para deploy rapido em um servidor especifico (aparece quase na hora):

```powershell
$env:GUILD_ID="ID_DO_SERVIDOR"
npm run register:commands
```

Para global (pode demorar):

```powershell
Remove-Item Env:GUILD_ID -ErrorAction SilentlyContinue
npm run register:commands
```

## Comandos disponiveis

- `/entrar`
- `/tocar musica:<nome-ou-link>`
- `/proxima`
- `/pausar`
- `/retomar`
- `/parar`
- `/sair`
- `/volume nivel:<0-100>`
- `/assistente pergunta:<texto>`
