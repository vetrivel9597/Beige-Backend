const { randomUUID } = require("node:crypto");
const { createClient } = require("@redis/client");

let client;
let unavailable = false;
const scope = () => process.env.AI_CONFIG_CACHE_PREFIX || "beige:ai-config:v1";

function getClient() {
  const url = process.env.AI_CONFIG_REDIS_URL;
  if (!url || unavailable) return null;
  if (!client) {
    try {
      client = createClient({ url, disableOfflineQueue: true, commandsQueueMaxLength: 25,
        socket: { connectTimeout: 600 } });
      client.on("error", () => {});
      client.connect().catch(() => { client = undefined; });
    } catch {
      unavailable = true;
      console.error("AI configuration cache URL is invalid.");
    }
  }
  return client?.isReady ? client : null;
}

async function cacheCommand(command) {
  const connection = getClient();
  if (!connection) return null;
  let timeout;
  try {
    return await Promise.race([
      command(connection),
      new Promise((resolve) => { timeout = setTimeout(resolve, 200, null); }),
    ]);
  } catch { return null; }
  finally { clearTimeout(timeout); }
}

async function readCachedConfig(module, load) {
  if (!getClient()) return load();
  const namespace = scope();
  const generation = await cacheCommand(async (redis) => (await redis.get(namespace + ":generation")) || "initial");
  if (!generation) return load();
  const key = `${namespace}:${generation}:${module}`;
  const cached = await cacheCommand((redis) => redis.get(key));
  if (cached) {
    try { return JSON.parse(cached); } catch { /* Rebuild a malformed cache entry. */ }
  }
  const result = await load();
  await cacheCommand((redis) => redis.set(key, JSON.stringify(result), { expiration: { type: "EX", value: 20 } }));
  return result;
}

async function invalidatePublicConfig() {
  // A reader started before the edit may still populate its old key. A new generation isolates it.
  await cacheCommand((redis) => redis.set(scope() + ":generation", randomUUID()));
}

module.exports = { readCachedConfig, invalidatePublicConfig };
