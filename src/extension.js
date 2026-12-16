/**
 * Copyright (c) 2026 Amar Micro Inc. Licensed under MIT; see LICENSE.
 * Designer: Jacques Amar
 * Release version: 0.6.3
 * Last updated: 2026-12-16
 *
 * Local installation guidance and Remote SSH cleanup review UI.
 * A read-only startup scan updates the status button. Opening the view scans
 * again; review and explicit confirmation lead to cleaner.apply(), followed by
 * a fresh scan of remaining entries. Servers and Codex have separate panels,
 * reviews and confirmations; one never deletes the other's files. The extension host owns cleanup and state;
 * the webview only displays results and sends button actions.
 */

"use strict";

const vscode = require("vscode");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const cleaner = require("./cleaner");
const codex = require("./codex");
const codexView = require("./codex-view");
const {
  escape,
  formatSize,
  section,
  pathList,
  removedList,
  notice,
} = require("./view-helpers");

// Warn below roughly the space two Codex upgrades need.
const LOW_SPACE = 3 * 1024 ** 3;

const appIcon =
  "data:image/png;base64," +
  require("node:fs")
    .readFileSync(path.join(__dirname, "..", "assets", "cleaner-icon.png"))
    .toString("base64");

// Load once and embed in the nonce-protected style block; no webview file access is needed.
const webviewCss = require("node:fs").readFileSync(
  path.join(__dirname, "..", "assets", "webview.css"),
  "utf8",
);

// Summarize each resource independently: running old entries do not block
// cleanup of other obsolete entries. Review entries remain outside deletion.
function inventorySummary(plan) {
  const counts = (items) => [
    ["server", "server folder"],
    ["launcher", "launcher file"],
    ["legacy", "legacy folder"],
  ].map(([kind, label]) => {
    const count = items.filter((item) => item.kind === kind).length;
    return `${count} ${label}${count === 1 ? "" : "s"}`;
  }).join(" · ");
  const removable = plan.items.filter((item) => item.action === "DELETE");
  const running = plan.items.filter((item) => item.action === "KEEP" &&
    ["server files in use", "legacy server files in use",
      "launcher running (does not protect matching server folder)"].includes(item.reason));
  const review = plan.items.filter((item) => item.action === "REVIEW");
  const messages = [removable.length
    ? `Available to remove: ${counts(removable)}. Review and confirm cleanup.`
    : "No entries are currently removable."];
  if (running.length) {
    messages.push(`Older entries protected by running processes: ${counts(running)}.`);
    messages.push("A running process does not necessarily mean a VS Code window is connected. These entries are preserved; other removable entries can still be cleaned. Refresh after the old processes exit.");
  }
  if (review.length)
    messages.push(`${review.length} unrecognized ${review.length === 1 ? "entry needs" : "entries need"} review and will be preserved.`);
  if (!removable.length && !running.length && !review.length)
    messages.push("Only newest entries remain.");
  return messages.join(" ");
}

// Render the VS Code server panel: totals, review, confirmation, results and inventory.
function serverPanel(state) {
  const plan = state.plan;
  const deletions = plan?.items.filter((x) => x.action === "DELETE") || [];
  const servers = plan?.items.filter((x) => x.kind === "server") || [];
  const confirming = state.confirm === "servers";
  const removalBreakdown = [
    ["server", "server folder", "server folders"],
    ["launcher", "launcher file", "launcher files"],
    ["legacy", "legacy folder", "legacy folders"],
  ]
    .map(([kind, singular, plural]) => {
      const count = deletions.filter((x) => x.kind === kind).length;
      return `${count} ${count === 1 ? singular : plural}`;
    })
    .join(" · ");

  const errorNotice = state.error ? `
    <div class="notice error" role="alert">
      <strong>Cleanup needs attention</strong>
      <p>${escape(state.error)}</p>
      <p>Some entries may already have been removed if cleanup started. Refresh to inspect the current state.</p>
    </div>
  ` : "";

  const summary = plan ? `
    <div class="summary">
      <div class="metric">
        <strong>${servers.length}</strong>Installed server folders
      </div>
      <div class="metric">
        <strong>${escape(plan.newest.version)}</strong>Latest server version
      </div>
      <div class="metric">
        <strong>${deletions.length}</strong>Total entries to remove
        <p class="muted">${escape(removalBreakdown)}</p>
      </div>
    </div>
  ` : "";

  const confirmation = confirming ? `
    <section class="notice">
      <h3>Confirm permanent removal</h3>
      <p>These ${deletions.length} entries will be permanently deleted: ${escape(removalBreakdown)}. Extensions and settings are preserved. Running resources are checked again before removal.</p>
      ${pathList(deletions.map((x) => x.path))}
      <p>Avoid starting another VS Code connection to this account during cleanup.</p>
      <button data-action="confirm">Delete ${deletions.length} obsolete entries</button>
      <button class="secondary" data-action="cancel">Cancel</button>
    </section>
  ` : "";

  const inventory = plan ? [
    section(
      plan,
      "server",
      "Installed servers",
      "Server versions installed on this host, with the reason each folder is kept or removable.",
    ),
    section(
      plan,
      "launcher",
      "Launcher files",
      "Separate executables, not installed server versions. An old launcher can run a newer server.",
    ),
    section(
      plan,
      "legacy",
      "Legacy server folders",
      "Older installation layout. Unknown entries are preserved for review.",
    ),
  ].join("") : "";

  return `
    <div class="panel" id="server-panel">
      <div class="toolbar">
        <h2>VS Code Servers</h2>
        <button
          data-action="review"
          ${state.busy || !deletions.length || confirming ? "disabled" : ""}
        >Review cleanup (${deletions.length})</button>
      </div>
      ${errorNotice}
      ${notice(state.message)}
      ${summary}
      ${confirmation}
      ${removedList(state.removed)}
      ${inventory}
    </div>
  `;
}

// Render the shared header and cards, then only the selected panel, with
// nonce-restricted scripts and styles.
function page(state, version) {
  const nonce = randomBytes(18).toString("base64");
  const plan = state.plan;
  const serverCount =
    plan?.items.filter((x) => x.action === "DELETE").length || 0;
  const serverText = state.error
    ? "Needs attention"
    : !plan
      ? "Not checked"
      : serverCount
        ? `${serverCount} ${serverCount === 1 ? "entry" : "entries"} to remove`
        : "Nothing to remove";
  const showCodex = state.tab === "codex";

  const card = (action, title, text, selected) => `
    <button
      class="card"
      data-action="${action}"
      aria-pressed="${selected}"
      ${state.busy ? "disabled" : ""}
    >
      <span>${title}</span>
      <strong>${escape(text)}</strong>
    </button>
  `;

  const scanDescription = [
    state.scanned
      ? `Last scanned ${escape(state.scanned)}`
      : "Inspect this host before cleaning.",
    Number.isFinite(state.free) ? `${formatSize(state.free)} free disk space` : "",
  ].filter(Boolean).join(" · ");

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';"
    >
    <title>Remote SSH Version Cleaner</title>

    <style nonce="${nonce}">
${webviewCss}
    </style>
  </head>

  <body>
    <main>
      <header>
        <div class="eyebrow">Remote SSH Version Cleaner · extension ${escape(version)}</div>
        <div class="brand">
          <img src="${appIcon}" alt="Remote SSH Version Cleaner" width="88" height="88">
          <div>
            <h1>Clean Old VS Code and Codex Versions</h1>
            <p class="byline">by Amar Micro Inc.</p>
          </div>
        </div>
        <p>${escape(os.hostname())}</p>
        <code>${escape(plan?.root || state.root)}</code>
      </header>

      <div class="toolbar">
        <p class="muted">${scanDescription}</p>
        <button class="secondary" data-action="refresh" ${state.busy ? "disabled" : ""}>Refresh</button>
      </div>

      <div role="status" aria-live="polite">
        ${notice(state.busy)}
      </div>

      <div class="cards">
        ${card("show-servers", "VS Code Servers", serverText, !showCodex)}
        ${card("show-codex", "Codex", codexView.cardText(state), showCodex)}
      </div>

      ${showCodex ? codexView.panel(state) : serverPanel(state)}
    </main>

    <script nonce="${nonce}">
      const vscode = acquireVsCodeApi();

      document.addEventListener('click', event => {
        const button = event.target.closest('button[data-action]');
        if (button && !button.disabled) {
          vscode.postMessage({ action: button.dataset.action });
        }
      });
    </script>
  </body>
</html>`;
}

// Local installs provide native VS Code deployment guidance. They never scan
// local server directories or execute cleanup outside the Linux SSH host.
function activateLocalSetup(context) {
  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  button.text = "$(trash) Cleaner Setup";
  button.tooltip = "Remote SSH Version Cleaner: set up cleaning on your SSH hosts. Nothing on this computer is deleted.";
  button.command = "remoteServerCleaner.clean";
  button.show();
  context.subscriptions.push(button);

  let panel;
  context.subscriptions.push({ dispose: () => panel?.dispose() });
  const actions = {
    hosts: ["workbench.view.remote"],
    extensions: ["workbench.extensions.search", "@id:amar-micro.remote-server-cleaner"],
    automatic: ["workbench.action.openSettings", "remote.SSH.defaultExtensions"],
  };
  const open = () => {
    if (panel) {
      panel.reveal();
      return;
    }
    panel = vscode.window.createWebviewPanel(
      "remoteServerCleaner.setup", "Set Up Server Cleaner", vscode.ViewColumn.One,
      { enableScripts: true, localResourceRoots: [] },
    );
    panel.iconPath = vscode.Uri.file(path.join(__dirname, "..", "assets", "cleaner-icon.png"));
    panel.webview.html = setupPage(context.extension.packageJSON.version);
    const openedPanel = panel;
    const messages = openedPanel.webview.onDidReceiveMessage(async (message) => {
      if (!message || !Object.hasOwn(actions, message.action)) return;
      try {
        await vscode.commands.executeCommand(...actions[message.action]);
      } catch (error) {
        void vscode.window.showErrorMessage(`Unable to open setup: ${error.message}`);
      }
    });
    const closed = openedPanel.onDidDispose(() => {
      messages.dispose();
      closed.dispose();
      if (panel === openedPanel) panel = undefined;
    });
  };
  for (const command of ["clean", "preview"])
    context.subscriptions.push(
      vscode.commands.registerCommand(`remoteServerCleaner.${command}`, open),
    );
}

// Keep setup actions allowlisted in the extension host; webview messages cannot
// supply arbitrary commands or modify settings. Deployment stays with VS Code.
function setupPage(version) {
  const nonce = randomBytes(18).toString("base64");
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
    <title>Set Up Server Cleaner</title>
    <style nonce="${nonce}">
${webviewCss}
    </style>
  </head>
  <body>
    <main>
      <header>
        <div class="eyebrow">Remote SSH Version Cleaner · extension ${escape(version)}</div>
        <h1>Set Up Server Cleaner</h1>
        <p>Install locally once, then use VS Code to install the cleaner on each SSH host.</p>
      </header>
      <section>
        <h2>Install on a host</h2>
        <ol>
          <li>Open Remote Explorer and connect to your Linux SSH host.</li>
          <li>In that SSH window, open Extensions and find Remote SSH Version Cleaner by amar-micro.</li>
          <li>Select <strong>Install in SSH: your host</strong>. Reload if requested.</li>
          <li>Click <strong>Clean Up VS Code</strong> in that window to review and confirm cleanup.</li>
        </ol>
        <button data-action="hosts">Open Remote Explorer</button>
        <button class="secondary" data-action="extensions">Find Cleaner in Extensions</button>
        <p>Repeat for each host. Cleanup runs on the connected Linux host and account.</p>
      </section>
      <section>
        <h2>Install automatically as you connect</h2>
        <p>In your local user settings, add <code>amar-micro.remote-server-cleaner</code>
          to <strong>Remote.SSH: Default Extensions</strong>, keeping any existing entries.</p>
        <button class="secondary" data-action="automatic">Open Automatic Installation Settings</button>
        <p>Remote SSH installs the Marketplace release as you connect to hosts.
          This does not deploy to disconnected hosts or run cleanup automatically.</p>
      </section>
      <p>This local setup view does not inspect or delete files. Cleaning is available in Linux Remote SSH windows.</p>
    </main>
    <script nonce="${nonce}">
      const vscode = acquireVsCodeApi();
      document.querySelectorAll('button[data-action]').forEach((button) => {
        button.addEventListener('click', () => {
          vscode.postMessage({ action: button.dataset.action });
        });
      });
    </script>
  </body>
</html>`;
}

// Register local setup or the remote cleanup UI according to extension-host location.
function activate(context) {
  if (!vscode.env.remoteName) {
    activateLocalSetup(context);
    return;
  }

  const button = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    50,
  );
  button.text = "$(trash) Clean Up VS Code";
  button.tooltip =
    "Review and remove old VS Code server versions on this remote host";
  button.command = "remoteServerCleaner.clean";
  context.subscriptions.push(button);
  if (process.platform === "linux" && vscode.env.remoteName === "ssh-remote")
    button.show();

  // Invalidate startup results when a view operation or disposal supersedes them.
  let statusRevision = 0;

  // Summarize removable resources; an inspection failure means availability is unknown.
  const updateStatus = (plan, error, codexPlan, free) => {
    const entries =
      plan?.items.filter((item) => item.action === "DELETE") || [];
    const codexAttention =
      codexView.removable(codexPlan).length ||
      (free < LOW_SPACE && codexView.waiting(codexPlan).length);
    button.color = entries.length || codexAttention
      ? new vscode.ThemeColor("editorWarning.foreground")
      : undefined;
    button.tooltip = error
      ? "Unable to check for obsolete entries. Click to inspect this host."
      : plan
        ? `${inventorySummary(plan)} Click to inspect this host.`
        : "Checking for obsolete VS Code server entries…";
    const codexText = codexView.summary(codexPlan);
    if (codexText) button.tooltip += ` ${codexText}`;
  };

  context.subscriptions.push({
    dispose: () => {
      statusRevision++;
    },
  });

  let panel;
  let state;
  context.subscriptions.push({ dispose: () => panel?.dispose() });

  const root =
    process.env.VSCODE_AGENT_FOLDER ||
    path.join(os.homedir(), ".vscode-server");

  const render = () => {
    if (panel)
      panel.webview.html = page(state, context.extension.packageJSON.version);
  };

  // Protect the Codex copy loaded in this window as well as those seen in /proc.
  const codexUsage = async () => {
    const used = await codex.usage();
    const loaded = vscode.extensions.getExtension("openai.chatgpt")?.extensionUri;
    if (loaded) used.names.add(path.basename(loaded.fsPath));
    return used;
  };

  // Keep Codex inspection failures separate so server cleanup remains available.
  const scanCodex = async () => {
    const result = { plan: null, error: null, free: await codex.freeSpace(root) };
    try {
      result.plan = await codex.scan(root, await codexUsage());
    } catch (error) {
      result.error = error.message;
    }
    return result;
  };

  // Discard the previous plan before inspection so failures cannot leave stale results.
  const scan = async () => {
    state.plan = null;
    state.codex = null;
    const found = await scanCodex();
    state.codex = found.plan;
    state.codexError = found.error;
    state.free = found.free;
    state.scanned = new Date().toLocaleTimeString();
    const plan = await cleaner.scan(root, await cleaner.activeCommits());
    state.plan = plan;
    updateStatus(plan, null, state.codex, state.free);
  };

  // Serialize view actions. Each panel accepts confirmation only for its own review,
  // and every cleanup ends with a fresh inventory of what remains.
  const run = async (action) => {
    if (state.busy) return;

    if (["show-servers", "show-codex"].includes(action)) {
      state.tab = action === "show-codex" ? "codex" : "servers";
      state.confirm = null;
      render();
      return;
    }

    if (["review", "codex-review"].includes(action)) {
      const target = action === "review" ? "servers" : "codex";
      const plan = target === "codex" ? state.codex : state.plan;
      if (plan?.items.some((x) => x.action === "DELETE")) {
        state.tab = target;
        state.confirm = target;
      }
      render();
      return;
    }

    if (action === "cancel") {
      state.confirm = null;
      render();
      return;
    }

    if (!["refresh", "confirm", "codex-confirm"].includes(action)) return;
    if (action === "confirm" && (state.confirm !== "servers" || !state.plan))
      return;
    if (
      action === "codex-confirm" &&
      (state.confirm !== "codex" || !state.codex)
    )
      return;

    statusRevision++;
    updateStatus();
    const serverPlan = action === "confirm" ? state.plan : null;
    const codexPlan = action === "codex-confirm" ? state.codex : null;
    state.confirm = null;
    state.error = null;
    state.message = null;
    state.removed = [];
    state.codexFailure = null;
    state.codexMessage = null;
    state.codexRemoved = [];
    state.busy = codexPlan
      ? "Removing old Codex versions…"
      : serverPlan
        ? "Cleaning obsolete entries…"
        : "Inspecting this host…";
    render();

    try {
      if (
        process.platform !== "linux" ||
        vscode.env.remoteName !== "ssh-remote"
      )
        throw new Error(
          "Connect to a Linux host using Remote SSH and install this extension on that host.",
        );

      if (codexPlan) {
        // Report a Codex failure in its own panel, then rescan what remains.
        try {
          await codex.apply(codexPlan, codexUsage, (p) =>
            state.codexRemoved.push(p),
          );
          state.codexMessage = "Codex cleanup complete.";
        } catch (e) {
          state.codexFailure = e.message;
        }
      }

      if (serverPlan) {
        state.plan = null;
        state.removed = await cleaner.apply(serverPlan);
        state.message = `Deletion complete. Removed ${state.removed.length} obsolete entries. Checking what remains…`;
        render();
      }

      await scan();
      state.message = `${serverPlan ? "Cleanup complete. " : ""}${inventorySummary(state.plan)}`;
    } catch (e) {
      state.plan = null;
      state.message = null;
      state.error = e.message;
      updateStatus(null, e, state.codex, state.free);
    } finally {
      state.busy = null;
      render();
    }
  };

  // Reuse one panel and retain operation state across closing/reopening the view.
  const open = async (tab) => {
    if (!state) state = { root, busy: null, plan: null, tab: "servers" };
    if (tab === "codex" && !state.busy) {
      state.tab = tab;
      state.confirm = null;
      render();
    }
    if (panel) {
      panel.reveal();
      return;
    }

    panel = vscode.window.createWebviewPanel(
      "remoteServerCleaner",
      "Remote SSH Version Cleaner",
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        localResourceRoots: [],
        retainContextWhenHidden: true,
      },
    );
    panel.iconPath = vscode.Uri.file(
      path.join(__dirname, "..", "assets", "cleaner-icon.png"),
    );

    // Keep an in-flight operation attached to its state even if the view is closed.
    const openedPanel = panel;
    const messageListener = openedPanel.webview.onDidReceiveMessage(
      (message) => {
        if (message && typeof message.action === "string")
          void run(message.action);
      },
    );
    const closeListener = openedPanel.onDidDispose(() => {
      messageListener.dispose();
      closeListener.dispose();
      if (panel === openedPanel) panel = undefined;
    });

    render();
    if (!state.busy) await run("refresh");
  };

  if (process.platform === "linux" && vscode.env.remoteName === "ssh-remote") {
    // Notify once per distinct finding in this window; the button keeps showing it.
    let notified = "";
    const notify = async ({ plan, free }) => {
      const removable = codexView.removable(plan);
      const low = free !== null && free < LOW_SPACE;
      const entries = [...removable, ...(low ? codexView.waiting(plan) : [])];
      const key = entries.map((item) => item.path + item.action).join("\n");
      if (!entries.length || key === notified || panel) return;
      notified = key;
      const space = free === null ? "" : ` ${formatSize(free)} of disk space is free.`;
      const choice = await vscode.window.showWarningMessage(
        `${codexView.summary(plan)}${space}`,
        "Review Cleanup",
      );
      if (choice) await open("codex");
    };

    // Background inspection never deletes; ignore its result if newer work has started.
    const check = async () => {
      if (state?.busy) return;
      const revision = ++statusRevision;
      updateStatus();
      const found = await scanCodex();
      let plan = null;
      let failure = null;
      try {
        plan = await cleaner.scan(root, await cleaner.activeCommits());
      } catch (error) {
        failure = error;
      }
      if (revision !== statusRevision) return;
      updateStatus(plan, failure, found.plan, found.free);
      await notify(found);
    };
    void check();

    // An upgrade can fill the disk mid-session, so recheck after extensions change.
    let timer;
    context.subscriptions.push(
      vscode.extensions.onDidChange(() => {
        clearTimeout(timer);
        timer = setTimeout(() => void check(), 5000);
      }),
      { dispose: () => clearTimeout(timer) },
    );
  }

  for (const command of ["clean", "preview"])
    context.subscriptions.push(
      vscode.commands.registerCommand(`remoteServerCleaner.${command}`, () =>
        open(),
      ),
    );
}

module.exports = { activate, page };
