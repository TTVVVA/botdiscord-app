"use strict";

require("dotenv").config({ quiet: true });

const fs = require("node:fs");
const path = require("node:path");

function requiredEnv(name) {
  const value = String(process.env[name] ?? "").trim();
  if (!value) {
    throw new Error(`Variavel obrigatoria em falta: ${name}`);
  }
  return value;
}

function optionalEnv(name) {
  return String(process.env[name] ?? "").trim();
}

function normalizeEndpoint(input) {
  const value = String(input ?? "").trim();
  if (!value) {
    throw new Error("Indica o endpoint ou base URL publica do bot.");
  }

  const url = new URL(value);
  if (url.pathname === "/" || url.pathname === "") {
    url.pathname = "/alexa-command";
  }

  return url.toString().replace(/\/$/, "");
}

function main() {
  const endpointArg = process.argv[2] ?? process.env.BOT_COMMAND_ENDPOINT ?? "";
  const endpoint = normalizeEndpoint(endpointArg);
  const outputPath = process.argv[3]
    ? path.resolve(process.argv[3])
    : path.resolve("alexa", "build", "lambda-env.generated.json");

  const payload = {
    BOT_COMMAND_ENDPOINT: endpoint,
    BOT_COMMAND_TOKEN: requiredEnv("BOT_COMMAND_TOKEN"),
  };

  const optional = {
    BOT_COMMAND_ENDPOINTS: optionalEnv("BOT_COMMAND_ENDPOINTS"),
    BOT_COMMAND_TIMEOUT_MS: optionalEnv("BOT_COMMAND_TIMEOUT_MS") || "4500",
    BOT_COMMAND_MAX_RETRIES: optionalEnv("BOT_COMMAND_MAX_RETRIES") || "1",
  };

  for (const [key, value] of Object.entries(optional)) {
    if (value) {
      payload[key] = value;
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log(`Env da Lambda gerado em: ${outputPath}`);
  console.log(`Endpoint: ${payload.BOT_COMMAND_ENDPOINT}`);
}

try {
  main();
} catch (error) {
  console.error(error?.message ?? error);
  process.exit(1);
}
