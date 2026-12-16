/**
 * Copyright (c) 2026 Amar Micro Inc. Licensed under MIT; see LICENSE.
 * Designer: Jacques Amar
 * Release version: 0.6.3
 * Last updated: 2026-12-16
 *
 * Filesystem cleanup policy for superseded Codex extension versions.
 * Covers versioned openai.chatgpt folders and their cached installer downloads
 * under the VS Code server root. A folder is removable only when VS Code marked
 * it obsolete, no profile registers it, a registered replacement is installed,
 * and no process can still be using it. VS Code's extensions.json and .obsolete
 * are read but never written. Codex user data (~/.codex) is never inspected.
 */

"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { stat, directory, json, ancestors } = require("./cleaner");

const ID = "openai.chatgpt";
const NAME = /^openai\.chatgpt-(\d+\.\d+\.\d+)(?:-[a-z0-9]+){0,2}$/;

// An unregistered download this recent may belong to an installation in progress.
const RECENT_DOWNLOAD_MS = 24 * 60 * 60 * 1000;

// Process start times derive from whole-second boot time; allow for rounding.
const START_MARGIN_MS = 2000;

// Linux reports process start times to userspace in 100 Hz ticks.
const TICK_MS = 10;

// Extract versioned Codex folder names from executable, argument and cwd paths.
function folderReferences(text) {
  return new Set(
    [...text.matchAll(/\/extensions\/(openai\.chatgpt-[^/\s\0]+)/g)].map(
      (m) => m[1],
    ),
  );
}

// Inspect owned Linux processes for Codex folder references and extension-host
// start times. Like server cleanup, unreadable owned processes abort the check.
async function usage() {
  const names = new Set();
  const hosts = [];
  const boot = (await fs.readFile("/proc/stat", "utf8")).match(/^btime (\d+)$/m);
  if (!boot) throw new Error("Cannot determine process start times.");

  for (const pid of await fs.readdir("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const base = `/proc/${pid}`;
    const s = await stat(base);
    if (!s || s.uid !== process.getuid()) continue;

    try {
      const cmd = await fs.readFile(`${base}/cmdline`, "utf8");
      const links = [];
      for (const link of ["exe", "cwd"]) {
        try {
          links.push(await fs.readlink(`${base}/${link}`));
        } catch (e) {
          if (!["ENOENT", "EACCES"].includes(e.code)) throw e;
        }
      }
      for (const name of folderReferences([cmd, ...links].join("\0")))
        names.add(name);

      if (cmd.includes("--type=extensionHost")) {
        // Field 22 is the start time; the process name before ")" may contain spaces.
        const fields = await fs.readFile(`${base}/stat`, "utf8");
        const ticks = Number(
          fields.slice(fields.lastIndexOf(")") + 2).split(" ")[19],
        );
        if (!Number.isFinite(ticks)) throw new Error("unknown start time");
        hosts.push(Number(boot[1]) * 1000 + ticks * TICK_MS);
      }
    } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ESRCH")
        throw new Error(`Cannot inspect process ${pid}: ${e.message}`);
    }
  }
  return { names, hosts };
}

// Sum allocated blocks without following symlinks; entries may vanish meanwhile.
async function diskSize(p) {
  const s = await stat(p);
  if (!s) return 0;
  let total = s.blocks * 512;
  if (s.isDirectory()) {
    let names = [];
    try {
      names = await fs.readdir(p);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    for (const name of names) total += await diskSize(path.join(p, name));
  }
  return total;
}

// Collect every Codex version registered by the default or any named profile.
// Values are installation times; an unexpected format stops Codex cleanup.
async function registrations(root, extensions) {
  const files = [path.join(extensions, "extensions.json")];
  const profiles = path.join(root, "data", "User", "profiles");
  if (await stat(profiles)) {
    await directory(profiles);
    for (const name of await fs.readdir(profiles))
      files.push(path.join(profiles, name, "extensions.json"));
  }

  const registered = new Map();
  for (const file of files) {
    if (!(await stat(file))) continue;
    const entries = await json(file);
    if (!Array.isArray(entries))
      throw new Error(`Unrecognized extension list: ${file}`);
    for (const entry of entries) {
      const id = entry?.identifier?.id;
      if (typeof id !== "string")
        throw new Error(`Unrecognized extension list: ${file}`);
      if (id.toLowerCase() !== ID) continue;
      const location = entry.relativeLocation || entry.location?.path;
      if (typeof location !== "string")
        throw new Error(`Unrecognized Codex registration: ${file}`);
      const name = path.posix.basename(location);
      const installed = Number(entry.metadata?.installedTimestamp) || 0;
      registered.set(name, Math.max(installed, registered.get(name) || 0));
    }
  }
  return registered;
}

// Confirm that a folder really holds the Codex version its name claims.
async function validFolder(p) {
  const match = path.basename(p).match(NAME);
  const s = await stat(p);
  if (!match || !s?.isDirectory()) return false;
  try {
    const meta = await json(path.join(p, "package.json"));
    return (
      `${meta.publisher}.${meta.name}`.toLowerCase() === ID &&
      meta.version === match[1]
    );
  } catch {
    return false;
  }
}

// Build a read-only plan. Version order is irrelevant: after a rollback the
// registered version can be lower than the obsolete one.
async function scan(root, used, { sizes = true } = {}) {
  root = path.resolve(root);
  await ancestors(root);
  const extensions = path.join(root, "extensions");
  const items = [];
  if (!(await stat(extensions))) return { root, items };
  await directory(extensions);

  const registered = await registrations(root, extensions);
  const obsoleteFile = path.join(extensions, ".obsolete");
  const obsolete = (await stat(obsoleteFile)) ? await json(obsoleteFile) : {};
  if (!obsolete || typeof obsolete !== "object" || Array.isArray(obsolete))
    throw new Error("Unrecognized .obsolete format");

  // Extension hosts started before the latest replacement may have loaded an old copy.
  let replacement = false;
  let replacedAt = 0;
  for (const [name, installed] of registered) {
    const p = path.join(extensions, name);
    if (!(await validFolder(p))) continue;
    const s = await stat(p);
    replacement = true;
    replacedAt = Math.max(replacedAt, installed, s.mtimeMs, s.ctimeMs);
  }
  const staleHost = used.hosts.some((t) => t < replacedAt + START_MARGIN_MS);
  const isObsolete = (name) =>
    Object.hasOwn(obsolete, name) && obsolete[name] === true;

  for (const name of (await fs.readdir(extensions)).sort()) {
    if (!name.startsWith(`${ID}-`)) continue;
    const p = path.join(extensions, name);
    let action = "REVIEW";
    let reason;
    let reload = false;
    if (registered.has(name)) {
      action = "KEEP";
      reason = "current Codex version";
    } else if (!(await validFolder(p))) reason = "unrecognized Codex folder";
    else if (!isObsolete(name)) reason = "not marked obsolete by VS Code";
    else if (!replacement) reason = "no installed replacement found";
    else if (used.names.has(name) || staleHost) {
      action = "KEEP";
      reload = true;
      reason =
        "old version possibly still in use; reload every VS Code window on this host, then refresh";
    } else {
      action = "DELETE";
      reason = "obsolete Codex version";
    }
    items.push({
      kind: "codex",
      path: p,
      version: name.match(NAME)?.[1],
      action,
      reason,
      reload,
    });
  }

  const cache = path.join(root, "data", "CachedExtensionVSIXs");
  if (await stat(cache)) {
    await directory(path.dirname(cache));
    await directory(cache);
    for (const name of (await fs.readdir(cache)).sort()) {
      if (!name.startsWith(`${ID}-`)) continue;
      const p = path.join(cache, name);
      const s = await stat(p);
      let action = "REVIEW";
      let reason;
      if (registered.has(name)) {
        action = "KEEP";
        reason = "download for the current Codex version";
      } else if (!NAME.test(name) || !s?.isFile())
        reason = "unrecognized Codex download";
      else if (!replacement) reason = "no installed replacement found";
      else if (!isObsolete(name) && Date.now() - s.mtimeMs < RECENT_DOWNLOAD_MS) {
        action = "KEEP";
        reason = "recent download; an installation may be in progress";
      } else {
        action = "DELETE";
        reason = "download for an old Codex version";
      }
      items.push({
        kind: "codex-download",
        path: p,
        version: name.match(NAME)?.[1],
        action,
        reason,
        reload: false,
      });
    }
  }

  if (sizes) for (const item of items) item.size = await diskSize(item.path);
  return { root, items };
}

// Sizes may drift harmlessly; paths and decisions may not.
function signature(plan) {
  return JSON.stringify(plan.items.map((x) => [x.kind, x.path, x.action]));
}

// Apply only an unchanged, caller-confirmed plan. Every deletion repeats the full
// policy scan, so a new registration, process or rollback stops it. onDeleted
// reports each removal immediately so a later failure cannot hide earlier ones.
async function apply(plan, getUsage = usage, onDeleted = () => {}) {
  const inspect = async () =>
    scan(plan.root, await getUsage(), { sizes: false });
  if (signature(plan) !== signature(await inspect()))
    throw new Error("Codex installations or sessions changed. Preview again.");

  for (const item of plan.items.filter((x) => x.action === "DELETE")) {
    const current = (await inspect()).items.find((x) => x.path === item.path);
    if (current?.action !== "DELETE")
      throw new Error(
        `Codex version changed; stopped before deleting ${item.path}`,
      );
    await fs.rm(item.path, { recursive: item.kind === "codex", force: false });
    onDeleted(item.path);
  }
}

// Report space available to this account, or null when it cannot be determined.
async function freeSpace(root) {
  try {
    const s = await fs.statfs(root);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

module.exports = { scan, apply, usage, folderReferences, freeSpace };
