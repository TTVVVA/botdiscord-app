require("dotenv").config();

const token = process.env.DISCORD_TOKEN;
const appId = process.env.APP_ID;
const guildId = process.env.GUILD_ID;

if (!token || !appId) {
  console.error("Faltam variaveis: DISCORD_TOKEN e APP_ID.");
  process.exit(1);
}

const commands = [
  {
    name: "entrar",
    description: "Entra na tua sala de voz",
    type: 1,
  },
  {
    name: "transmitir",
    description: "Abre a Activity de transmissao com um link de stream",
    type: 1,
    options: [
      {
        type: 3,
        name: "link",
        description: "Link da playlist ou stream a transmitir",
        required: true,
      },
    ],
  },
  {
    name: "tocar",
    description: "Toca uma musica na call de voz",
    type: 1,
    options: [
      {
        type: 3,
        name: "musica",
        description: "Nome ou link da musica",
        required: true,
      },
    ],
  },
  {
    name: "proxima",
    description: "Salta para a proxima musica",
    type: 1,
  },
  {
    name: "pausar",
    description: "Pausa a musica atual",
    type: 1,
  },
  {
    name: "retomar",
    description: "Retoma a musica pausada",
    type: 1,
  },
  {
    name: "parar",
    description: "Para a musica e limpa a fila",
    type: 1,
  },
  {
    name: "sair",
    description: "Sai da sala de voz",
    type: 1,
  },
  {
    name: "volume",
    description: "Define o volume do bot",
    type: 1,
    options: [
      {
        type: 4,
        name: "nivel",
        description: "Volume de 0 a 100",
        min_value: 0,
        max_value: 100,
        required: true,
      },
    ],
  },
  {
    name: "assistente",
    description: "Fala com a assistente inteligente",
    type: 1,
    options: [
      {
        type: 3,
        name: "pergunta",
        description: "Pergunta ou pedido para a assistente",
        required: true,
      },
    ],
  },
];

const route = guildId
  ? `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${appId}/commands`;

async function register() {
  const response = await fetch(route, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bot ${token}`,
    },
    body: JSON.stringify(commands),
  });

  if (!response.ok) {
    const body = await response.text();
    console.error(`Erro ao registrar comandos (${response.status}): ${body}`);
    process.exit(1);
  }

  const scope = guildId ? `guild ${guildId}` : "global";
  console.log(`Comandos registrados com sucesso no escopo ${scope}.`);
}

register().catch((error) => {
  console.error("Falha ao registrar comandos:", error);
  process.exit(1);
});
