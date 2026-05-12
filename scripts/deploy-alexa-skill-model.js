"use strict";

const fs = require("node:fs");
const path = require("node:path");

function requiredEnv(name) {
  const value = String(process.env[name] ?? "").trim();
  if (!value) {
    throw new Error(`Variavel obrigatoria em falta: ${name}`);
  }
  return value;
}

async function apiRequest(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(options.headers ?? {}),
    },
  });

  const bodyText = await response.text();
  if (!response.ok) {
    throw new Error(`SMAPI ${response.status}: ${bodyText.slice(0, 700)}`);
  }

  if (!bodyText.trim()) return null;
  try {
    return JSON.parse(bodyText);
  } catch {
    return bodyText;
  }
}

async function waitForBuild(token, skillId, locale, maxAttempts = 30) {
  const statusUrl = `https://api.amazonalexa.com/v1/skills/${skillId}/interactionModel/locales/${locale}/build`;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const status = await apiRequest(statusUrl, token, { method: "GET" });
    const state = String(status?.status ?? "").toUpperCase();
    console.log(`Build attempt ${attempt}/${maxAttempts}: ${state || "UNKNOWN"}`);

    if (state === "SUCCEEDED") return;
    if (state === "FAILED") {
      throw new Error(`Build falhou: ${JSON.stringify(status)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 4000));
  }

  throw new Error("Timeout a aguardar build do modelo Alexa.");
}

async function main() {
  const token = requiredEnv("ASK_ACCESS_TOKEN");
  const skillId = requiredEnv("ALEXA_SKILL_ID");
  const locale = process.env.ALEXA_LOCALE?.trim() || "pt-PT";
  const modelPath = process.env.ALEXA_MODEL_PATH
    ? path.resolve(process.env.ALEXA_MODEL_PATH)
    : path.resolve("alexa", "skill-model.pt-PT.json");

  if (!fs.existsSync(modelPath)) {
    throw new Error(`Modelo nao encontrado: ${modelPath}`);
  }

  const model = JSON.parse(fs.readFileSync(modelPath, "utf8"));
  const baseUrl = `https://api.amazonalexa.com/v1/skills/${skillId}/interactionModel/locales/${locale}`;

  console.log(`A enviar modelo (${locale}) para skill ${skillId}...`);
  await apiRequest(baseUrl, token, {
    method: "PUT",
    body: JSON.stringify(model),
  });

  console.log("A iniciar build...");
  await apiRequest(`${baseUrl}/build`, token, { method: "POST" });

  console.log("A aguardar resultado do build...");
  await waitForBuild(token, skillId, locale);

  console.log("Modelo Alexa publicado com sucesso.");
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});
