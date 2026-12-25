import { createServer } from "node:http";
import { config } from "./config.js";
import { startDiscord, client } from "./discord.js";
import { log } from "./logger.js";

const server = createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    const ready = client.isReady();
    res.writeHead(ready ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({
      service: "mr-aurevon-aurelink",
      status: ready ? "ok" : "starting",
      discord: ready ? "connected" : "not_ready",
      timestamp: new Date().toISOString()
    }));
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});
server.listen(config.PORT, "0.0.0.0", () => log.info("health_server_listening", { port: config.PORT }));
startDiscord().catch(error => {
  log.error("discord_start_failed", { error: error instanceof Error ? error.message : String(error) });
  server.close(() => process.exit(1));
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log.info("shutdown", { signal });
    client.destroy();
    server.close(() => process.exit(0));
  });
}
