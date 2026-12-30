import { defineConfig } from "drizzle-kit"

// drizzle-kit does not load .env on its own. The file is optional so CI can
// provide DATABASE_URL through the environment instead.
try {
  process.loadEnvFile(".env")
} catch {
  // no .env file present
}

if (!process.env.DATABASE_MIGRATION_URL && !process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_MIGRATION_URL is not set (see apps/api/.env.example)"
  )
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/database/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: {
    url: process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL!,
  },
  strict: true,
  verbose: true,
})
