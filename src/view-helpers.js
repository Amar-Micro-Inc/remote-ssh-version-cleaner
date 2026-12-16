/**
 * Copyright (c) 2026 Amar Micro Inc. Licensed under MIT; see LICENSE.
 * Designer: Jacques Amar
 * Release version: 0.6.3
 * Last updated: 2026-12-16
 *
 * Markup fragments shared by the VS Code server and Codex panels. Every host
 * path and metadata value is escaped here before it reaches the webview.
 */

"use strict";

const path = require("node:path");

// Escape host metadata and paths before inserting them into webview HTML.
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// Format sizes in the same 1024-based units as du -h and df -h.
const formatSize = (bytes) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.ceil(bytes / 1024 ** 2)} MB`;

const totalSize = (items) =>
  formatSize(items.reduce((sum, item) => sum + (item.size || 0), 0));

// List one kind of resource with its action, reason, size and exact path.
function section(plan, kind, title, description) {
  const items = plan?.items.filter((x) => x.kind === kind) || [];
  const articles = items.map((x) => `
    <article>
      <div class="row">
        <strong>${escape(x.version ? "v" + x.version : path.basename(x.path))}</strong>
        <span class="badge ${x.action.toLowerCase()}">${{
          KEEP: "Keep",
          DELETE: "Remove",
          REVIEW: "Review · preserved",
        }[x.action]}</span>
      </div>
      <p>${escape(x.reason)}${x.size === undefined ? "" : ` · ${formatSize(x.size)}`}</p>
      <code>${escape(x.path)}</code>
    </article>
  `).join("");

  return `
    <section>
      <h3>${title} <span class="count">${items.length}</span></h3>
      <p class="muted">${description}</p>
      ${items.length ? articles : "<p>None found.</p>"}
    </section>
  `;
}

const pathList = (paths) => `
  <ul>
    ${paths.map((p) => `<li><code>${escape(p)}</code></li>`).join("")}
  </ul>
`;

const removedList = (paths) => paths?.length ? `
  <section class="notice">
    <h3>Removed ${paths.length} entries</h3>
    ${pathList(paths)}
  </section>
` : "";

const notice = (text) =>
  text ? `<div class="notice">${escape(text)}</div>` : "";

module.exports = {
  escape,
  formatSize,
  totalSize,
  section,
  pathList,
  removedList,
  notice,
};
