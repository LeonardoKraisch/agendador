import { config } from "dotenv";
import { GoogleAuth } from "googleapis-common";
import { google } from "googleapis";
import { drizzle, PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { Client } from "pg";

config();

const client = new Client({ connectionString: process.env.DATABASE_URL });
client.connect();
export const db: PostgresJsDatabase<any> = drizzle(client);

export const authClient = new GoogleAuth({
  credentials: require("./google_credentials.json"),
  scopes: ["https://www.googleapis.com/auth/calendar"],
});

export const calendarClient = google.calendar("v3");
