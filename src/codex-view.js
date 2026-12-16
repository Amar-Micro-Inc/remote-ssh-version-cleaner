/**
 * Copyright (c) 2026 Amar Micro Inc. Licensed under MIT; see LICENSE.
 * Designer: Jacques Amar
 * Release version: 0.6.3
 * Last updated: 2026-12-16
 *
 * Codex panel and status text. Codex has its own totals, review, confirmation
 * and results, so server cleanup never includes Codex files or the reverse.
 * Cleanup policy lives in codex.js; this module only renders its plan.
 */

"use strict";

const {
  escape,
  totalSize,
  section,
  pathList,
  removedList,
  notice,
} = require("./view-helpers");

// Entries removable now, and old versions waiting for a window reload.
const removable = (plan) =>
  plan?.items.filter((item) => item.action === "DELETE") || [];
const waiting = (plan) => plan?.items.filter((item) => item.reload) || [];

// Describe old Codex versions for the tooltip, notification and panel.
function summary(plan) {
  const old = removable(plan);
  const held = waiting(plan);
  const messages = [];
  if (old.length)
    messages.push(`Old Codex files available to remove: ${totalSize(old)}.`);
  if (held.length)
    messages.push(`Old Codex versions possibly still in use: ${totalSize(held)}. Reload every VS Code window on this host, then refresh.`);
  return messages.join(" ");
}

// Short result shown on the card that opens this panel.
function cardText(state) {
  if (state.codexError) return "Could not be checked";
  if (!state.codex) return "Not checked";
  const old = removable(state.codex);
  if (old.length) return `${totalSize(old)} to remove`;
  const held = waiting(state.codex);
  return held.length ? `${totalSize(held)} in use` : "Nothing to remove";
}

// Render the Codex panel from its own plan, confirmation and result state.
function panel(state) {
  const plan = state.codex;
  const old = removable(plan);
  const versions = plan?.items.filter((x) => x.kind === "codex") || [];
  const confirming = state.confirm === "codex";

  const errors = [
    [state.codexFailure, "Codex cleanup needs attention", "Some entries may already have been removed. The list below shows the current state."],
    [state.codexError, "Old Codex versions could not be checked", "No Codex files are offered for removal."],
  ].filter(([message]) => message).map(([message, title, detail]) => `
    <div class="notice error" role="alert">
      <strong>${title}</strong>
      <p>${escape(message)}</p>
      <p>${detail}</p>
    </div>
  `).join("");

  const metrics = plan ? `
    <div class="summary">
      <div class="metric">
        <strong>${versions.length}</strong>Installed Codex versions
      </div>
      <div class="metric">
        <strong>${totalSize(plan.items)}</strong>Total Codex disk use
      </div>
      <div class="metric">
        <strong>${totalSize(old)}</strong>Available to remove
        <p class="muted">${old.length} ${old.length === 1 ? "entry" : "entries"}</p>
      </div>
    </div>
  ` : "";

  const confirmation = confirming ? `
    <section class="notice">
      <h3>Confirm permanent Codex removal</h3>
      <p>These ${old.length} Codex entries (${totalSize(old)}) will be permanently deleted. Your Codex login, settings and session history are preserved. Each entry is checked again before removal.</p>
      ${pathList(old.map((x) => x.path))}
      <p>Avoid starting another VS Code connection to this account during cleanup.</p>
      <button data-action="codex-confirm">Delete ${old.length} old Codex entries</button>
      <button class="secondary" data-action="cancel">Cancel</button>
    </section>
  ` : "";

  const inventory = plan ? [
    section(
      plan,
      "codex",
      "Installed Codex versions",
      "Each Codex upgrade installs a complete new copy of the extension.",
    ),
    section(
      plan,
      "codex-download",
      "Codex downloads",
      "Cached installer files kept by VS Code after installing Codex.",
    ),
  ].join("") : "";

  return `
    <div class="panel" id="codex-panel">
      <div class="toolbar">
        <h2>Codex</h2>
        <button
          data-action="codex-review"
          ${state.busy || !old.length || confirming ? "disabled" : ""}
        >Review Codex cleanup (${old.length})</button>
      </div>
      ${errors}
      ${notice(state.codexMessage)}
      ${notice(summary(plan))}
      ${metrics}
      ${confirmation}
      ${removedList(state.codexRemoved)}
      ${inventory}
    </div>
  `;
}

module.exports = { removable, waiting, summary, cardText, panel };
