const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(helmet());
app.use(cors({ origin: true }));
app.use(express.json({ limit: "32kb" }));

// ---- static (game) ----
app.use(express.static(path.join(__dirname, "public")));

// ---- data store (json file) ----
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "leaderboard.json");
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, JSON.stringify({ runs: [] }, null, 2), "utf8");

let writeLock = Promise.resolve();
function withLock(fn) {
  const run = writeLock.then(fn, fn);
  writeLock = run.then(() => {}, () => {});
  return run;
}
function readDB() {
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.runs)) return { runs: [] };
    return j;
  } catch {
    return { runs: [] };
  }
}
function writeDB(db) {
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

function clampInt(n, a, b) {
  n = Number(n);
  if (!Number.isFinite(n)) return a;
  n = Math.floor(n);
  return Math.max(a, Math.min(b, n));
}
function cleanName(name) {
  name = String(name ?? "").trim();
  name = name.replace(/[^\p{L}\p{N}\s._-]/gu, ""); // 한글/영문/숫자/공백/._- 만
  name = name.trim().slice(0, 12);
  return name || "OWL";
}

// 너무 잦은 저장 방지
app.use("/api/submit", rateLimit({
  windowMs: 60_000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false
}));

app.get("/api/health", (req, res) => res.json({ ok: true }));

// TOP leaderboard
app.get("/api/leaderboard", (req, res) => {
  const limit = clampInt(req.query.limit ?? 10, 1, 50);
  const db = readDB();

  const top = db.runs
    .slice()
    .sort((a, b) => (b.score - a.score) || (b.coins - a.coins) || (b.at - a.at))
    .slice(0, limit);

  res.json({ ok: true, top, limit });
});

// submit score
app.post("/api/submit", async (req, res) => {
  const name = cleanName(req.body?.name);
  const score = clampInt(req.body?.score, 0, 2_000_000_000);
  const coins = clampInt(req.body?.coins, 0, 50_000_000);

  if (score <= 0) return res.status(400).json({ ok: false, error: "bad score" });

  // 아주 약한 치트컷(완벽하진 않음): 너무 비정상적인 값 제한
  if (score > 50_000_000) return res.status(400).json({ ok: false, error: "score too large" });

  const ip = (req.headers["x-forwarded-for"]?.toString().split(",")[0] || req.ip || "").trim();
  const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);

  await withLock(async () => {
    const db = readDB();
    db.runs.push({ name, score, coins, at: Date.now(), ipHash });

    db.runs.sort((a, b) => (b.score - a.score) || (b.coins - a.coins) || (b.at - a.at));
    db.runs = db.runs.slice(0, 5000); // DB 무한 증가 방지

    writeDB(db);
  });

  res.json({ ok: true });
});

// fallback: SPA처럼 index.html
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => console.log("OwlRun server listening:", PORT));
