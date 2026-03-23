import { config } from "dotenv";
import { google } from "googleapis";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "../database/schema.ts";

config();

// 1. Configuração do Banco de Dados (Neon + Drizzle)
// Usando o driver serverless para melhor performance com o Neon
const sql = neon(process.env.DATABASE_URL!);
export const db = drizzle(sql, { schema });

// 2. Configuração do Google Auth
// Mantendo o mesmo nome para não quebrar os imports dos outros arquivos
export const authClient = new google.auth.GoogleAuth({
  keyFile: "./src/config/google_credentials.json", // Caminho relativo ao root do projeto
  scopes: ["https://www.googleapis.com/auth/calendar"],
});

// 3. Configuração do Calendar Client
export const calendarClient = google.calendar("v3");
