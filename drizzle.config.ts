import "dotenv/config";
import { defineConfig } from "drizzle-kit";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL não encontrada no .env");
}

export default defineConfig({
  out: "./drizzle", // Onde ele vai salvar o histórico de migrações
  schema: "./src/infra/db/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
