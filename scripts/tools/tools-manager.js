/**
 * Tools Manager v1.0.0
 *
 * Manages the tool lifecycle:
 *   - Global registry at ~/.workitem/tools/registry.json
 *   - Per-project tool config at .workitems/tools.json
 *   - Catalog-based detection and installation
 *
 * Usage:
 *   node tools-manager.js <wi-root> [--project-type <type>]
 *   node tools-manager.js <wi-root> --install <tool-name>
 *   node tools-manager.js <wi-root> --uninstall <tool-name>
 *   node tools-manager.js <wi-root> --detect
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const readline = require("readline");

// --- Paths ---

const HOME = process.env.HOME || process.env.USERPROFILE;
const GLOBAL_DIR = path.join(HOME, ".workitem", "tools");
const GLOBAL_REGISTRY = path.join(GLOBAL_DIR, "registry.json");
const CATALOG_PATH = path.join(__dirname, "catalog.json");

// --- Helpers ---

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function writeJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function log(msg) {
  console.log(msg);
}

function commandExists(cmd) {
  try {
    execSync(`${cmd} --version`, { stdio: "pipe", timeout: 5000 });
    return true;
  } catch {
    // Some tools don't support --version, try --help
    try {
      execSync(`${cmd} --help`, { stdio: "pipe", timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }
}

function npmPackageExists(packageName, projectRoot) {
  // Check project-local
  if (projectRoot) {
    const pkgPath = path.join(projectRoot, "package.json");
    const pkg = readJson(pkgPath);
    if (pkg) {
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (packageName in allDeps) return "project";
    }
  }

  // Check global
  try {
    execSync(`npm list -g ${packageName} --depth=0`, { stdio: "pipe", timeout: 10000 });
    return "global";
  } catch {
    return null;
  }
}

// --- Catalog ---

function loadCatalog() {
  const catalog = readJson(CATALOG_PATH);
  if (!catalog || !catalog.tools) {
    log("Error: Tool catalog not found or corrupted.");
    process.exit(2);
  }
  return catalog.tools;
}

// --- Global Registry ---

function loadRegistry() {
  return readJson(GLOBAL_REGISTRY) || { tools: {}, lastScan: null };
}

function saveRegistry(registry) {
  writeJson(GLOBAL_REGISTRY, registry);
}

// --- Project Tools ---

function loadProjectTools(wiRoot) {
  const toolsPath = path.join(wiRoot, "tools.json");
  return readJson(toolsPath) || { installed: {} };
}

function saveProjectTools(wiRoot, tools) {
  writeJson(path.join(wiRoot, "tools.json"), tools);
}

// --- Detection ---

function detectToolOnSystem(toolId, toolDef, projectRoot) {
  const result = { found: false, location: null, method: null };

  // Check npm (project-local or global)
  if (toolDef.detect.npm) {
    const npmResult = npmPackageExists(toolDef.detect.npm, projectRoot);
    if (npmResult) {
      result.found = true;
      result.location = npmResult === "project" ? "node_modules" : "npm-global";
      result.method = npmResult;
      return result;
    }
  }

  // Check pip
  if (toolDef.detect.pip) {
    try {
      execSync(`pip show ${toolDef.detect.pip}`, { stdio: "pipe", timeout: 5000 });
      result.found = true;
      result.location = "pip";
      result.method = "pip";
      return result;
    } catch {}
  }

  // Check binary on PATH
  if (toolDef.detect.binary) {
    if (commandExists(toolDef.detect.binary)) {
      result.found = true;
      result.location = "system-path";
      result.method = "binary";
      return result;
    }
  }

  return result;
}

function detectAllTools(projectRoot, projectType) {
  const catalog = loadCatalog();
  const registry = loadRegistry();
  const results = {};

  for (const [toolId, toolDef] of Object.entries(catalog)) {
    // Filter by project type
    if (projectType && !toolDef.applicableTo.includes(projectType)) {
      continue;
    }

    const detection = detectToolOnSystem(toolId, toolDef, projectRoot);
    results[toolId] = {
      ...detection,
      name: toolDef.name,
      category: toolDef.category,
      description: toolDef.description,
    };

    // Update global registry
    registry.tools[toolId] = {
      found: detection.found,
      location: detection.location,
      lastChecked: new Date().toISOString(),
    };
  }

  registry.lastScan = new Date().toISOString();
  saveRegistry(registry);

  return results;
}

// --- Install to System ---

function installToSystem(toolId, toolDef) {
  log(`\nInstalling ${toolDef.name} to system...`);

  if (toolDef.install.method === "npm") {
    const pkg = toolDef.install.package;
    const flag = toolDef.install.devDependency ? "" : "-g";

    // For global availability, always install globally
    log(`  Running: npm install -g ${pkg}`);
    try {
      execSync(`npm install -g ${pkg}`, { stdio: "inherit", timeout: 120000 });
    } catch (e) {
      log(`  Error: npm install failed — ${e.message}`);
      return false;
    }

    // Post-install
    if (toolDef.install.postInstall) {
      log(`  Running: ${toolDef.install.postInstall}`);
      try {
        execSync(toolDef.install.postInstall, { stdio: "inherit", timeout: 120000 });
      } catch (e) {
        log(`  Warning: post-install step failed — ${e.message}`);
      }
    }

    return true;
  }

  if (toolDef.install.method === "pip") {
    log(`  Running: pip install ${toolDef.install.package}`);
    try {
      execSync(`pip install ${toolDef.install.package}`, { stdio: "inherit", timeout: 120000 });
      return true;
    } catch (e) {
      log(`  Error: pip install failed — ${e.message}`);
      return false;
    }
  }

  if (toolDef.install.method === "binary") {
    log(`  Manual installation required:`);
    log(`  ${toolDef.install.instructions}`);
    return false;
  }

  log(`  Unknown install method: ${toolDef.install.method}`);
  return false;
}

// --- Install to Project (link) ---

function installToProject(wiRoot, toolId, toolDef) {
  const projectTools = loadProjectTools(wiRoot);
  const registry = loadRegistry();

  // Check if available on system
  const systemInfo = registry.tools[toolId];
  if (!systemInfo || !systemInfo.found) {
    log(`${toolDef.name} not found on system.`);
    return { needsSystemInstall: true };
  }

  // Add to project tools.json
  projectTools.installed[toolId] = {
    name: toolDef.name,
    category: toolDef.category,
    location: systemInfo.location,
    linkedAt: new Date().toISOString(),
    invoke: toolDef.invoke || {},
  };

  saveProjectTools(wiRoot, projectTools);
  log(`${toolDef.name} linked to project.`);
  return { needsSystemInstall: false, success: true };
}

// --- Uninstall from Project (unlink) ---

function uninstallFromProject(wiRoot, toolId) {
  const projectTools = loadProjectTools(wiRoot);

  if (!projectTools.installed[toolId]) {
    log(`${toolId} is not installed in this project.`);
    return false;
  }

  const name = projectTools.installed[toolId].name;
  delete projectTools.installed[toolId];
  saveProjectTools(wiRoot, projectTools);
  log(`${name} unlinked from project.`);
  return true;
}

// --- Interactive UI ---

function showToolsInteractive(wiRoot, projectRoot, projectType) {
  const catalog = loadCatalog();
  const detections = detectAllTools(projectRoot, projectType);
  const projectTools = loadProjectTools(wiRoot);

  // Group by category
  const categories = {};
  for (const [toolId, info] of Object.entries(detections)) {
    if (!categories[info.category]) categories[info.category] = [];

    const isInstalled = !!projectTools.installed[toolId];
    categories[info.category].push({
      id: toolId,
      name: info.name,
      description: info.description,
      onSystem: info.found,
      systemLocation: info.location,
      inProject: isInstalled,
    });
  }

  // Display
  const allItems = [];
  let idx = 1;

  console.log(`\nTools for project [${projectType || "unknown"}]\n`);

  for (const [category, tools] of Object.entries(categories)) {
    const label = category.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    console.log(`${label}:`);

    for (const tool of tools) {
      let status, action;

      if (tool.inProject) {
        status = "installed";
        action = "[uninstall]";
      } else if (tool.onSystem) {
        status = "available";
        action = "[install]";
      } else {
        status = "not on system";
        action = "[install to system + project]";
      }

      console.log(`  ${String(idx).padStart(2)}. ${tool.name.padEnd(22)} ${status.padEnd(18)} ${action}`);
      allItems.push({ idx, ...tool });
      idx++;
    }
    console.log();
  }

  return allItems;
}

async function runInteractive(wiRoot, projectRoot, projectType) {
  const catalog = loadCatalog();
  const items = showToolsInteractive(wiRoot, projectRoot, projectType);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const ask = () => {
    rl.question("Enter number to toggle, or 'q' to exit: ", async (answer) => {
      const trimmed = answer.trim().toLowerCase();

      if (trimmed === "q" || trimmed === "quit" || trimmed === "exit") {
        rl.close();
        return;
      }

      const num = parseInt(trimmed, 10);
      const item = items.find((i) => i.idx === num);

      if (!item) {
        console.log("Invalid selection.");
        ask();
        return;
      }

      const toolDef = catalog[item.id];

      if (item.inProject) {
        // Uninstall from project
        uninstallFromProject(wiRoot, item.id);
      } else if (item.onSystem) {
        // Install to project (link)
        installToProject(wiRoot, item.id, toolDef);
      } else {
        // Need to install to system first
        console.log(`\n${item.name} is not on the system. Installing...`);
        const sysResult = installToSystem(item.id, toolDef);

        if (sysResult) {
          // Update registry
          const registry = loadRegistry();
          registry.tools[item.id] = {
            found: true,
            location: toolDef.install.method === "npm" ? "npm-global" : toolDef.install.method,
            lastChecked: new Date().toISOString(),
          };
          saveRegistry(registry);

          // Now link to project
          installToProject(wiRoot, item.id, toolDef);
        } else {
          console.log("System install failed. Cannot link to project.");
        }
      }

      // Refresh display
      console.log();
      const newItems = showToolsInteractive(wiRoot, projectRoot, projectType);
      items.length = 0;
      items.push(...newItems);
      ask();
    });
  };

  ask();
}

// --- Get Project Type ---

function getProjectType(wiRoot) {
  const graphPath = path.join(wiRoot, "project-graph.json");
  const graph = readJson(graphPath);
  return graph?.project?.type || null;
}

function getProjectRoot(wiRoot) {
  // Walk up from wiRoot to find project root
  // .workitems/ sits in project root, so go up one or two levels
  let dir = path.dirname(wiRoot);
  if (path.basename(dir) === ".workitems") {
    dir = path.dirname(dir);
  }
  return dir;
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const wiRoot = args[0];

  if (!wiRoot) {
    console.log("Usage:");
    console.log("  node tools-manager.js <wi-root>                    Interactive tool manager");
    console.log("  node tools-manager.js <wi-root> --install <tool>   Install tool to project");
    console.log("  node tools-manager.js <wi-root> --uninstall <tool> Uninstall tool from project");
    console.log("  node tools-manager.js <wi-root> --detect           Detect all tools on system");
    process.exit(1);
  }

  const absWiRoot = path.resolve(wiRoot);
  const projectType = getProjectType(absWiRoot) || args.find((a) => a !== wiRoot && !a.startsWith("-"));
  const projectRoot = getProjectRoot(absWiRoot);

  if (args.includes("--detect")) {
    console.log("Detecting tools on system...\n");
    const results = detectAllTools(projectRoot, projectType);
    for (const [id, info] of Object.entries(results)) {
      const status = info.found ? `found (${info.location})` : "not found";
      console.log(`  ${info.name.padEnd(22)} ${status}`);
    }
    console.log("\nDetection complete. Registry updated.");
  } else if (args.includes("--install")) {
    const toolId = args[args.indexOf("--install") + 1];
    if (!toolId) {
      console.log("Error: specify tool name. e.g., --install playwright");
      process.exit(1);
    }
    const catalog = loadCatalog();
    const toolDef = catalog[toolId];
    if (!toolDef) {
      console.log(`Unknown tool: ${toolId}`);
      console.log(`Available: ${Object.keys(catalog).join(", ")}`);
      process.exit(1);
    }

    // Detect first
    const detection = detectToolOnSystem(toolId, toolDef, projectRoot);
    if (!detection.found) {
      console.log(`${toolDef.name} not found on system. Installing...`);
      const ok = installToSystem(toolId, toolDef);
      if (!ok) {
        console.log("System install failed.");
        process.exit(2);
      }
      // Update registry
      const registry = loadRegistry();
      registry.tools[toolId] = {
        found: true,
        location: toolDef.install.method === "npm" ? "npm-global" : toolDef.install.method,
        lastChecked: new Date().toISOString(),
      };
      saveRegistry(registry);
    }

    installToProject(absWiRoot, toolId, toolDef);
  } else if (args.includes("--uninstall")) {
    const toolId = args[args.indexOf("--uninstall") + 1];
    if (!toolId) {
      console.log("Error: specify tool name.");
      process.exit(1);
    }
    uninstallFromProject(absWiRoot, toolId);
  } else {
    // Interactive mode
    runInteractive(absWiRoot, projectRoot, projectType);
  }
}

module.exports = {
  loadCatalog,
  loadRegistry,
  saveRegistry,
  loadProjectTools,
  saveProjectTools,
  detectToolOnSystem,
  detectAllTools,
  installToSystem,
  installToProject,
  uninstallFromProject,
  getProjectType,
};
