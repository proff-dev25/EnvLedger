// demo-api entrypoint — reads the env contract at boot.
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 3000);
const logLevel = process.env.LOG_LEVEL ?? "info";
const databaseUrl = process.env.DATABASE_URL ?? "";
const redisUrl = process.env.REDIS_URL ?? "";

const server = createServer((_req, res) => {
  res.end(`demo-api up (log level: ${logLevel})`);
});

server.listen(port, () => {
  console.log(
    `demo-api listening on ${port} · db=${databaseUrl ? "configured" : "MISSING"} · redis=${redisUrl ? "configured" : "MISSING"}`,
  );
});
