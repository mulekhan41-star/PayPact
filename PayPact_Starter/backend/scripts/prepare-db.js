import "dotenv/config";
import { spawnSync } from "node:child_process";

const databaseUrl = String(process.env.DATABASE_URL || "").trim();
const isPostgres = /^postgres(ql)?:\/\//i.test(databaseUrl);
const schema = isPostgres ? "prisma/postgres/schema.prisma" : "prisma/schema.prisma";
const isProduction = process.env.NODE_ENV === "production";

function runPrisma(args) {
  const result = spawnSync("npx", ["--no-install", "prisma", ...args, `--schema=${schema}`], {
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

runPrisma(["generate"]);
if (isProduction || isPostgres) {
  runPrisma(["migrate", "deploy"]);
}
