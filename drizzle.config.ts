import { defineConfig } from "drizzle-kit";

// drizzle-kit only reads the schema to *generate* SQL migrations offline —
// no database connection or external binary required.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
