"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  LambdaClient,
  UpdateFunctionCodeCommand,
  UpdateFunctionConfigurationCommand,
  GetFunctionConfigurationCommand,
  waitUntilFunctionUpdatedV2,
} = require("@aws-sdk/client-lambda");

function requiredEnv(name) {
  const value = String(process.env[name] ?? "").trim();
  if (!value) {
    throw new Error(`Variavel obrigatoria em falta: ${name}`);
  }
  return value;
}

function optionalEnv(name) {
  const value = String(process.env[name] ?? "").trim();
  return value || "";
}

function parseExistingEnv(existing) {
  if (!existing || typeof existing !== "object") return {};
  return { ...existing };
}

function buildTargetEnv() {
  const target = {
    BOT_COMMAND_ENDPOINT: requiredEnv("BOT_COMMAND_ENDPOINT"),
    BOT_COMMAND_TOKEN: requiredEnv("BOT_COMMAND_TOKEN"),
  };

  const optional = {
    BOT_COMMAND_ENDPOINTS: optionalEnv("BOT_COMMAND_ENDPOINTS"),
    BOT_COMMAND_TIMEOUT_MS: optionalEnv("BOT_COMMAND_TIMEOUT_MS"),
    BOT_COMMAND_MAX_RETRIES: optionalEnv("BOT_COMMAND_MAX_RETRIES"),
  };

  for (const [key, value] of Object.entries(optional)) {
    if (value) target[key] = value;
  }

  return target;
}

async function main() {
  const region = requiredEnv("AWS_REGION");
  const functionName = requiredEnv("LAMBDA_FUNCTION_NAME");
  const zipPath = process.env.LAMBDA_ZIP_PATH
    ? path.resolve(process.env.LAMBDA_ZIP_PATH)
    : path.resolve("alexa", "build", "lambda-handler.zip");

  if (!fs.existsSync(zipPath)) {
    throw new Error(`ZIP nao encontrado: ${zipPath}`);
  }

  const zipBytes = fs.readFileSync(zipPath);
  const client = new LambdaClient({ region });

  console.log(`A publicar codigo em ${functionName} (${region})...`);
  await client.send(
    new UpdateFunctionCodeCommand({
      FunctionName: functionName,
      ZipFile: zipBytes,
      Publish: true,
    }),
  );

  await waitUntilFunctionUpdatedV2(
    { client, maxWaitTime: 120 },
    { FunctionName: functionName },
  );

  console.log("A atualizar environment variables...");
  const currentConfig = await client.send(
    new GetFunctionConfigurationCommand({ FunctionName: functionName }),
  );

  const mergedEnv = {
    ...parseExistingEnv(currentConfig?.Environment?.Variables),
    ...buildTargetEnv(),
  };

  await client.send(
    new UpdateFunctionConfigurationCommand({
      FunctionName: functionName,
      Environment: { Variables: mergedEnv },
    }),
  );

  await waitUntilFunctionUpdatedV2(
    { client, maxWaitTime: 120 },
    { FunctionName: functionName },
  );

  console.log("Lambda publicada e configurada com sucesso.");
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});
