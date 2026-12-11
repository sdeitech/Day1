import { env } from "./config/env.js"; // first, so config is loaded and checked
import cors from "cors";
import express from "express";
import { errorHandler } from "./middleware/errorHandler.js";
import { originGuard } from "./middleware/originGuard.js";
import { chatRouter } from "./routes/chat.js";
import { log } from "./utils/logger.js";

const app = express();

app.use(originGuard);
app.use(cors({ origin: env.frontendOrigin }));
app.use(express.json({ limit: "64kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", model: env.model });
});
app.use("/api/chat", chatRouter);
app.use(errorHandler);

// 127.0.0.1 = reachable from this computer only, not from your network.
app.listen(env.port, "127.0.0.1", (error) => {
  if (error) {
    log("error", "could not start", { error: error.message });
    process.exit(1);
  }
  log("info", "backend listening", { url: `http://localhost:${env.port}`, model: env.model });
});
