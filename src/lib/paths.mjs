/** Where everything lives. Nothing outside this folder is read or written. Override with env vars (see .env.example). */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
export const CHROME_PROFILE = path.resolve(process.env.CHROME_PROFILE || path.join(ROOT, "chrome-profile"));
export const CDP_PORT = +(process.env.CDP_PORT || 9333);
export const COLLECTOR_DIR = path.join(ROOT, "src", "collector");
