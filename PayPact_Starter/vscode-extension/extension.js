const vscode = require("vscode");
const fs = require("node:fs/promises");
const path = require("node:path");

const PROJECTS_KEY = "paypact.localProjects";
const refreshInFlight = new Map();
const tokenKey = projectId => `paypact.workspace.${projectId}`;
const excludedNames = new Set([".git", "node_modules", ".next", "dist", "build", ".turbo", ".vercel", ".netlify"]);
const excludedFile = /(^\.env($|\.)|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|credentials|secrets?)/i;

function baseUrl() {
  const configured = vscode.workspace.getConfiguration("paypact").get("apiBaseUrl", "http://localhost:5000");
  const url = new URL(configured);
  const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new Error("PayPact must use HTTPS except for a local loopback development server.");
  }
  return url.origin;
}

async function send(route, options, accessToken) {
  const response = await fetch(`${baseUrl()}${route}`, {
    ...options,
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `PayPact returned HTTP ${response.status}.`);
  return data;
}

async function refreshWorkspace(context, projectId, credentials) {
  if (refreshInFlight.has(projectId)) return refreshInFlight.get(projectId);
  const operation = (async () => {
    const refreshed = await send("/api/integrations/workspace/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: credentials.refreshToken })
    });
    const rotated = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      accessExpiresAt: refreshed.accessExpiresAt,
      expiresAt: refreshed.expiresAt
    };
    await context.secrets.store(tokenKey(projectId), JSON.stringify(rotated));
    return rotated;
  })();
  refreshInFlight.set(projectId, operation);
  try {
    return await operation;
  } finally {
    refreshInFlight.delete(projectId);
  }
}

async function request(context, route, options = {}, projectId) {
  if (!projectId) return send(route, options);
  const stored = await context.secrets.get(tokenKey(projectId));
  if (!stored) throw new Error("This project has no saved PayPact authorization. Pair its project code first.");
  let credentials = JSON.parse(stored);
  if (!credentials.accessExpiresAt || new Date(credentials.accessExpiresAt).getTime() <= Date.now() + 30000) {
    credentials = await refreshWorkspace(context, projectId, credentials);
  }
  try {
    return await send(route, options, credentials.accessToken);
  } catch (error) {
    if (!/HTTP 401/.test(error.message)) throw error;
    credentials = await refreshWorkspace(context, projectId, credentials);
    return send(route, options, credentials.accessToken);
  }
}

function detectTechnology(root, packageJson) {
  const dependencies = { ...packageJson?.dependencies, ...packageJson?.devDependencies };
  if (dependencies.next) return "Next.js";
  if (dependencies.vite) return "Vite";
  if (dependencies.react) return "React";
  if (packageJson?.scripts?.build) return "Node.js";
  if (["index.html", "src/index.html"].some(file => require("node:fs").existsSync(path.join(root, file)))) return "HTML/CSS/JavaScript";
  return "Unknown";
}

async function selectedFiles(root, limit = 500) {
  const files = [];
  async function walk(directory, relativeDirectory, depth) {
    if (depth > 8 || files.length >= limit) return;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (files.length >= limit) break;
      if (entry.isSymbolicLink() || excludedNames.has(entry.name.toLowerCase()) || excludedFile.test(entry.name)) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(fullPath, relativePath, depth + 1);
      else if (entry.isFile()) files.push(relativePath);
    }
  }
  await walk(root, "", 0);
  return files;
}

async function connect(context) {
  const email = await vscode.window.showInputBox({
    title: "PayPact freelancer sign-in",
    prompt: "Enter the email address of the freelancer assigned to this project.",
    ignoreFocusOut: true,
    validateInput: value => /^\S+@\S+\.\S+$/.test(value.trim()) ? undefined : "Enter a valid email address."
  });
  if (!email) return;
  let password = await vscode.window.showInputBox({
    title: "PayPact freelancer sign-in",
    prompt: "Your password is sent only to your configured PayPact server over HTTPS/local loopback and is not saved by the extension.",
    password: true,
    ignoreFocusOut: true,
    validateInput: value => value ? undefined : "Enter your PayPact password."
  });
  if (!password) return;
  const code = await vscode.window.showInputBox({
    title: "PayPact project pairing",
    prompt: "Paste the one-time project code shown in your PayPact freelancer workspace.",
    password: true,
    ignoreFocusOut: true,
    validateInput: value => /^PP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/i.test(value.trim())
      ? undefined
      : "Enter a project code in PP-XXXX-XXXX format."
  });
  if (!code) return;

  const result = await vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: "Connecting VS Code to PayPact…"
  }, async () => {
    const login = await send("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: email.trim(), password })
    });
    password = "";
    if (login.user?.role !== "FREELANCER") throw new Error("Sign in with the freelancer account assigned to this project.");
    return send("/api/integrations/workspace/connect", {
      method: "POST",
      body: JSON.stringify({ pairingCode: code, editorName: "Visual Studio Code" })
    }, login.token);
  });
  const projectId = result.project.id;
  await context.secrets.store(tokenKey(projectId), JSON.stringify({
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    accessExpiresAt: result.accessExpiresAt,
    expiresAt: result.expiresAt
  }));
  const localProjects = context.globalState.get(PROJECTS_KEY, {});
  await context.globalState.update(PROJECTS_KEY, {
    ...localProjects,
    [projectId]: { ...(localProjects[projectId] || {}), title: result.project.title, workspaceId: result.workspaceId }
  });
  vscode.window.showInformationMessage(`One-time code redeemed for “${result.project.title}”. Select its local folder to finish connecting.`);
  await importProject(context, projectId);
}

async function importProject(context, initialProjectId) {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Select this project folder"
  });
  if (!selected?.[0]) return;

  const folder = selected[0].fsPath;
  const consent = await vscode.window.showWarningMessage(
    `PayPact will read filenames and package.json metadata inside “${path.basename(folder)}” only. It will not read file contents or upload files. Continue?`,
    { modal: true },
    "Continue"
  );
  if (consent !== "Continue") return;

  const localProjects = context.globalState.get(PROJECTS_KEY, {});
  const authorizedIds = initialProjectId ? [initialProjectId] : Object.keys(localProjects);
  const availableProjects = [];
  for (const projectId of authorizedIds) {
    if (!await context.secrets.get(tokenKey(projectId))) continue;
    const { projects } = await request(context, "/api/integrations/workspace/projects", {}, projectId);
    availableProjects.push(...projects);
  }
  if (!availableProjects.length) {
    vscode.window.showWarningMessage("Pair an active project code before selecting a project folder.");
    return;
  }
  const picked = await vscode.window.showQuickPick(availableProjects.map(project => ({
    label: project.title,
    description: project.status,
    project
  })), { placeHolder: "Link this selected folder to an authorized PayPact project" });
  if (!picked) return;

  const packageFile = path.join(folder, "package.json");
  let packageJson = {};
  try {
    const stat = await fs.stat(packageFile);
    if (stat.size <= 256 * 1024) packageJson = JSON.parse(await fs.readFile(packageFile, "utf8"));
  } catch {
    packageJson = {};
  }
  const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
  const files = await selectedFiles(folder);
  const repositoryUrl = await vscode.window.showInputBox({
    prompt: "Optional GitHub repository URL. Leave empty to skip.",
    validateInput: value => !value || /^https:\/\/(www\.)?github\.com\/[^/]+\/[^/]+\/?$/.test(value)
      ? undefined
      : "Enter a public GitHub repository URL."
  });
  if (repositoryUrl === undefined) return;

  await vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: "Syncing selected project metadata…"
  }, () => request(context, "/api/integrations/workspace/sync", {
    method: "POST",
    body: JSON.stringify({
      projectId: picked.project.id,
      workspaceId: picked.project.workspaceId,
      editorName: "Visual Studio Code",
      folderName: path.basename(folder),
      repositoryUrl,
      technology: detectTechnology(folder, packageJson),
      buildScript: packageJson.scripts?.build || "",
      outputDirectory: dependencies.next ? ".next (provider-specific)" : dependencies.vite ? "dist" : "not detected",
      dependencyNames: Object.keys(dependencies).slice(0, 100),
      fileList: files
    })
  }, picked.project.id));
  const updatedProjects = context.globalState.get(PROJECTS_KEY, {});
  await context.globalState.update(PROJECTS_KEY, {
    ...updatedProjects,
    [picked.project.id]: {
      ...updatedProjects[picked.project.id],
      folder,
      title: picked.project.title,
      workspaceId: picked.project.workspaceId
    }
  });
  vscode.window.showInformationMessage(`Selected folder connected. ${files.length} filtered file paths synced; no files were uploaded.`);
}

async function openProject(context, projectId) {
  const localProjects = context.globalState.get(PROJECTS_KEY, {});
  let key = projectId;
  if (!key) {
    const choices = Object.entries(localProjects).map(([id, project]) => ({
      label: project.title,
      description: project.folder,
      id
    }));
    if (!choices.length) {
      vscode.window.showWarningMessage("Import a selected project folder before opening it from PayPact.");
      return;
    }
    const choice = await vscode.window.showQuickPick(choices, { placeHolder: "Choose an imported project folder" });
    if (!choice) return;
    key = choice.id;
  }
  const project = localProjects[key];
  if (!project) {
    vscode.window.showWarningMessage("This project has no folder imported on this device. Run PayPact: Import Selected Project Folder first.");
    return;
  }
  await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(project.folder), { forceNewWindow: false });
}

async function disconnect(context) {
  const localProjects = context.globalState.get(PROJECTS_KEY, {});
  const available = [];
  for (const [id, project] of Object.entries(localProjects)) {
    if (await context.secrets.get(tokenKey(id))) available.push({ label: project.title || id, id });
  }
  if (!available.length) {
    vscode.window.showInformationMessage("No saved PayPact project authorizations are present on this device.");
    return;
  }
  const selected = await vscode.window.showQuickPick(available, { placeHolder: "Choose the project authorization to revoke" });
  if (!selected) return;
  try {
    await request(context, "/api/integrations/workspace/disconnect", { method: "POST", body: "{}" }, selected.id);
  } finally {
    await context.secrets.delete(tokenKey(selected.id));
    const nextProjects = { ...localProjects };
    delete nextProjects[selected.id];
    await context.globalState.update(PROJECTS_KEY, nextProjects);
  }
  vscode.window.showInformationMessage(`PayPact access to “${selected.label}” has been revoked.`);
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("paypact.connect", () => connect(context)),
    vscode.commands.registerCommand("paypact.importProject", () => importProject(context)),
    vscode.commands.registerCommand("paypact.openProject", () => openProject(context)),
    vscode.commands.registerCommand("paypact.disconnect", () => disconnect(context)),
    vscode.window.registerUriHandler({
      handleUri(uri) {
        if (uri.path !== "/open") return;
        const projectId = new URLSearchParams(uri.query).get("projectId");
        return openProject(context, projectId || undefined);
      }
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
