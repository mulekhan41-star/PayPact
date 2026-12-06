# PayPact VS Code Workspace Connector

This is the currently supported PayPact editor integration. Cursor, Windsurf, JetBrains IDEs, and other editors do not have working PayPact integrations yet.

## Install locally

1. From the project root, complete setup and start PayPact with `npm run dev`.
2. In the freelancer dashboard, accept an open project. Its unique project code appears in **Universal Workspace Access**. Copy it; the server stores only a hash and cannot display it again after the page session.
3. Package and install the extension:

   ```bash
   cd PayPact_Starter/vscode-extension
   npm run package -- --allow-missing-repository --no-dependencies
   code --install-extension paypact-vscode-0.2.0.vsix
   ```

4. In VS Code, run **PayPact: Connect Account**, sign in using the freelancer account assigned to the project, and paste the project's `PP-XXXX-XXXX` code once. The password is sent only to the configured PayPact server and is not retained by the extension.
5. Select the local folder for that project when prompted. The extension records its absolute path only in local VS Code state; PayPact receives the folder name and filtered metadata only.
6. To resume on this computer after VS Code or computer restarts, open VS Code and use **PayPact: Open Linked Project in VS Code** or the project link in PayPact. The extension retains its scoped credentials in VS Code `SecretStorage`.

The pairing code expires exactly eight days after it was generated and is not extended by use. The project-scoped authorization cannot access another project, and refresh credentials rotate during renewal without extending the original expiry. Access is revoked when the project is submitted/completed/cancelled, the assignment is reopened for reassignment, or the freelancer disconnects. The freelancer can also revoke access in the PayPact workspace dashboard. A lost code cannot be recovered; after expiry or revocation, issue a replacement only if the project is still active and assigned to you.

The extension reads `package.json` (up to 256 KB) and safe relative filenames from the explicitly selected folder. It excludes `.env*`, `.git`, dependency/build folders, private key formats and symlinks. No file contents or deliverables are uploaded. Use PayPact's submission form for screenshots or source archives.

For a remote PayPact installation, set the `paypact.apiBaseUrl` VS Code setting to its HTTPS origin before pairing. HTTP is accepted only for local loopback development. Do not pair over an untrusted network.
