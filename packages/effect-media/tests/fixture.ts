import { readFileSync } from "node:fs";

/** A committed fixture's bytes. */
export const fixture = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`fixtures/${file}`, import.meta.url)));
