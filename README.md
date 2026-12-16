# Remote SSH Version Cleaner

<img src="assets/cleaner-icon.png" alt="Remote SSH Version Cleaner app icon" width="88" height="88">

Free disk space on Linux hosts you use through Remote SSH. Remove obsolete VS Code Stable servers and old Codex extension versions from one page, after reviewing the exact paths.

- **VS Code servers:** old server folders, launcher files and legacy folders left behind by VS Code updates.
- **Codex:** old copies of the Codex extension and their cached downloads, which can take more than 1 GB per version.
- **Nothing is deleted automatically.** Every cleanup needs a review and a confirmation.

## Where to find it

Connect to a Linux host using **Remote SSH**. A **Clean Up VS Code** button appears in the bottom-left status bar.

<img src="assets/status-bar-button.png" alt="Bottom-left VS Code status bar showing the SSH connection indicator and Clean Up VS Code button" width="760">

The button uses your theme’s warning color when something needs attention. Hover over it for details. If the status bar is hidden, enable **View → Appearance → Status Bar**.

On your own computer, in a window that is not connected to a host, the button reads **Cleaner Setup**. It opens installation guidance and never deletes anything.

## Install

1. Install **Remote SSH Version Cleaner** by **amar-micro** from the Marketplace on your Mac, Windows or Linux computer.
2. Connect to a Linux host using Remote SSH.
3. In that window, open Extensions, find **Remote SSH Version Cleaner**, and select **Install in SSH: your host**. Reload if requested.

Install it on each host you want to clean. An installation on your own computer does not clean remote hosts.

To install it automatically as you connect to hosts, open **Cleaner Setup → Open Automatic Installation Settings** in a local window. Add `amar-micro.remote-server-cleaner` to **Remote.SSH: Default Extensions**, keeping any existing entries. This does not turn on automatic cleanup.

For a downloaded release, use **Extensions → … → Install from VSIX…** and select `amar-micro-remote-server-cleaner-0.6.3.vsix`.

## Clean up a host

1. Click **Clean Up VS Code** in the status bar.
2. Choose the **VS Code Servers** or **Codex** card. Each card shows what can be removed.
3. Check the list. Every entry shows its path and why it is kept or removable.
4. Click **Review cleanup** or **Review Codex cleanup**.
5. Confirm the exact paths, or choose **Cancel**.

The page then shows what was removed and a fresh scan of what remains. The two panels have separate confirmations, so cleaning one never deletes the other’s files.

Entries used by running processes are kept and do not block cleanup of the rest. A process can keep running after its VS Code window closes; click **Refresh** once it exits.

## Old Codex versions

Each Codex extension upgrade installs a complete new copy. Old copies can fill a small home directory and stop VS Code from connecting.

The cleaner checks for old copies when a window connects and again after extensions change. It shows a notification when:

- old Codex files can be removed, or
- an old version may still be in use and less than 3 GB of disk space is free.

If an old version is listed as possibly still in use, reload every VS Code window connected to that host, then click **Refresh**.

Your Codex login, settings and session history in `~/.codex` are never touched.

The cleaner runs inside VS Code, so it cannot help if the disk is already too full for VS Code to connect. In that case, free some space another way first.

## Why I built this

My Linux servers kept running out of disk space, and old VS Code Remote server versions were part of the problem. I started cleaning them up by hand, then wrote a Bash script to automate it. This extension brings that workflow into VS Code: review what’s installed, see what can be removed, and confirm cleanup without opening a terminal. Codex cleanup followed when its upgrades filled a home directory and VS Code could no longer start.

## Cleanup policy

Cleanup covers only the connected host and account. No terminal commands or external runtimes are needed.

### VS Code servers

Supports Linux Stable installations in `~/.vscode-server/cli/servers/Stable-<commit>`, associated `code-<commit>` files, and matching legacy `bin/<commit>` directories. Honors `VSCODE_AGENT_FOLDER` when set. Insiders and legacy-only layouts are not supported.

- **Kept:** every commit of the highest release, and server folders used by your running processes. Running launchers and legacy folders are protected independently, because an old launcher can run a newer server.
- **Removable:** other validated server folders, their matching legacy folders, and regular `code-<40-character commit>` launchers that are neither newest nor running.
- **Preserved for review:** malformed names, symlinks, and legacy entries without a matching installed server.

An existing `lru.json` is backed up and replaced to match the servers that remain. The backup does not restore deleted servers.

### Codex

An old Codex folder is removable only when all of these are true:

- VS Code has marked it obsolete.
- No VS Code profile on the host registers it.
- A registered replacement is installed.
- No detected process references it.
- Every running extension host started after the replacement was installed.

Version numbers are not compared, so a version you rolled back to stays protected. Cached downloads are removable when their version is not registered and they are either marked obsolete or more than 24 hours old. VS Code’s own extension records are never modified.

Other extensions, settings, logs and persistent data are outside the deletion scope.

### Limits

Each cleanup scans again before starting and checks every entry again before deleting it. Removal is permanent. If a deletion fails partway, earlier deletions are not undone; click **Refresh** to see the current state.

Process detection uses Linux `/proc` and is best effort. If your processes cannot be inspected, cleanup stops. VS Code’s installer does not share a lock with this extension, so avoid connecting other VS Code windows to the same account during cleanup.

## Build from source

The runtime JavaScript needs no compilation or third-party dependencies. Run `npm run package` to create the VSIX. Packaging requires Node.js and npm.

## Support

Visit [Amar Micro Inc.](https://amar.com) and choose **Get in touch** to request support.

## License

MIT License. Copyright (c) 2026 Amar Micro Inc. See [LICENSE](LICENSE).
