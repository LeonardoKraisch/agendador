import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyOrigin } from "../src/server/origin.ts";

const partners = ["https://leonardokraisch.dev", "http://localhost:3001"];
const host = "agendador-three.vercel.app";

test("origem: o próprio site e parceiros exatos; o resto é recusado", () => {
  assert.equal(classifyOrigin("https://agendador-three.vercel.app", host, partners), "same");
  assert.equal(classifyOrigin("https://leonardokraisch.dev", host, partners), "partner");
  assert.equal(classifyOrigin("http://localhost:3001", host, partners), "partner");
  for (const o of [
    null, "", "null", "https://evil.example", "https://leonardokraisch.dev.evil.example",
    "http://leonardokraisch.dev", "https://sub.leonardokraisch.dev", "http://localhost:3000", "javascript:alert(1)",
  ]) assert.equal(classifyOrigin(o, host, partners), null, String(o));
});
