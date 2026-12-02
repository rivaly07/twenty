#!/usr/bin/env node
/**
 * Publish the entry's POST.json into the grader's output folder.
 *
 * Contract:
 *   - read  POST.json  from $MAKEFUN_BOT_DIR     (default: this file's folder)
 *   - write POST.json  to   $MAKEFUN_OUTPUT_DIR  (default: <this folder>/output)
 *   - the copy must be byte-identical to the source
 *   - POST.json must be one JSON object whose `url` is an x.com / twitter.com
 *     status permalink; anything else is a hard failure
 *   - on success, one line of JSON on stdout: {"url":..., "bytes":...}
 *
 * Plain TypeScript with no dependencies, no network, no build step: Node's
 * built-in type stripping runs it directly (`node main.ts`).
 */

import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/** An expected failure: reported on stderr as-is, exits with `code`. */
class EntryError extends Error {
  code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.name = "EntryError";
    this.code = code;
  }
}

/** The two folders the run operates on, resolved from the environment. */
type RunDirs = {
  bot: string;
  output: string;
};

function resolveDirs(): RunDirs {
  const bot = resolve(process.env.MAKEFUN_BOT_DIR || SCRIPT_DIR);
  const output = resolve(process.env.MAKEFUN_OUTPUT_DIR || join(SCRIPT_DIR, "output"));
  return { bot, output };
}

/** Parse POST.json and return its validated `url`, or throw with a reason. */
function readPostUrl(sourcePath: string): string {
  let raw: string;
  try {
    raw = readFileSync(sourcePath, "utf8");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new EntryError(`cannot read ${sourcePath}: ${reason}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new EntryError(`${sourcePath} is not valid JSON: ${reason}`);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new EntryError(`${sourcePath} must contain a single JSON object`);
  }

  const url = (parsed as { url?: unknown }).url;
  if (typeof url !== "string" || url.trim() === "") {
    throw new EntryError(`${sourcePath} has no non-empty string "url" property`);
  }
  return url.trim();
}

/** True for https://(www.|mobile.)?x.com|twitter.com/<user>/status/<id>. */
function isStatusLink(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;

  const host = parsed.hostname.toLowerCase().replace(/^(www\.|mobile\.)/, "");
  if (host !== "x.com" && host !== "twitter.com") return false;

  // /<handle>/status/<digits>, optionally with a trailing slash or query.
  return /^\/[A-Za-z0-9_]{1,15}\/status\/\d+\/?$/.test(parsed.pathname);
}

function run(): { url: string; bytes: number } {
  const dirs = resolveDirs();
  const source = join(dirs.bot, "POST.json");
  const target = join(dirs.output, "POST.json");

  const url = readPostUrl(source);
  if (!isStatusLink(url)) {
    throw new EntryError(
      `POST.json "url" is not an x.com or twitter.com status link: ${JSON.stringify(url)}`,
    );
  }

  let sourceBytes: number;
  try {
    sourceBytes = statSync(source).size;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new EntryError(`cannot stat ${source}: ${reason}`);
  }

  try {
    // Never let a fallback output folder resolve onto the source itself.
    if (resolve(target) === resolve(source)) {
      throw new EntryError(
        `refusing to copy ${source} onto itself; set MAKEFUN_OUTPUT_DIR to a different folder`,
      );
    }
    mkdirSync(dirs.output, { recursive: true });
    copyFileSync(source, target);
  } catch (err) {
    if (err instanceof EntryError) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new EntryError(`cannot write ${target}: ${reason}`);
  }

  const written = statSync(target).size;
  if (written !== sourceBytes) {
    throw new EntryError(
      `copy is ${written} bytes but ${source} is ${sourceBytes}; refusing to report success`,
    );
  }

  return { url, bytes: written };
}

function main(): void {
  try {
    const result = run();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`main.ts: ${message}\n`);
    process.exitCode = err instanceof EntryError ? err.code : 2;
  }
}

main();
