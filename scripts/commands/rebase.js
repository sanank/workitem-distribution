/**
 * /workitem --rebase Handler v1.0.0
 *
 * Diffs the current project state against the stored project-graph.json.
 * Patches differences for known structure. Flags structural changes for --init.
 *
 * Usage:
 *   node rebase.js <project-root> <wi-root>
 */

const fs = require("fs");
const path = require("path");
const { buildProjectGraph, detectConventions, detectMonorepo } = require("../scanner/project-scanner");

// --- Helpers ---

function log(msg, indent = 0) {
  console.log(`${"  ".repeat(indent)}${msg}`);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

// --- Diff Logic ---

function diffModules(oldModules, newModules) {
  const oldMap = new Map(oldModules.map((m) => [m.name, m]));
  const newMap = new Map(newModules.map((m) => [m.name, m]));

  const added = [];
  const removed = [];
  const changed = [];

  for (const [name, mod] of newMap) {
    if (!oldMap.has(name)) {
      added.push(mod);
    } else {
      const oldMod = oldMap.get(name);
      const changes = diffModule(oldMod, mod);
      if (changes.length > 0) {
        changed.push({ name, changes });
      }
    }
  }

  for (const [name] of oldMap) {
    if (!newMap.has(name)) {
      removed.push(oldMap.get(name));
    }
  }

  return { added, removed, changed };
}

function diffModule(oldMod, newMod) {
  const changes = [];

  // Check key files
  const oldFiles = new Set(oldMod.key_files.map((f) => f.path));
  const newFiles = new Set(newMod.key_files.map((f) => f.path));

  for (const f of newFiles) {
    if (!oldFiles.has(f)) changes.push({ type: "file_added", path: f });
  }
  for (const f of oldFiles) {
    if (!newFiles.has(f)) changes.push({ type: "file_removed", path: f });
  }

  // Check dependencies
  const oldDeps = new Set(oldMod.depends_on || []);
  const newDeps = new Set(newMod.depends_on || []);

  for (const d of newDeps) {
    if (!oldDeps.has(d)) changes.push({ type: "dep_added", module: d });
  }
  for (const d of oldDeps) {
    if (!newDeps.has(d)) changes.push({ type: "dep_removed", module: d });
  }

  // Check purpose
  if (oldMod.purpose !== newMod.purpose) {
    changes.push({ type: "purpose_changed", from: oldMod.purpose, to: newMod.purpose });
  }

  return changes;
}

function diffEntryPoints(oldEntries, newEntries) {
  const added = newEntries.filter((e) => !oldEntries.includes(e));
  const removed = oldEntries.filter((e) => !newEntries.includes(e));
  return { added, removed };
}

function diffDependencies(oldDeps, newDeps) {
  const oldKeys = new Set(Object.keys(oldDeps || {}));
  const newKeys = new Set(Object.keys(newDeps || {}));

  const added = [...newKeys].filter((k) => !oldKeys.has(k));
  const removed = [...oldKeys].filter((k) => !newKeys.has(k));

  return { added, removed };
}

function diffLayers(oldLayers, newLayers) {
  const changes = [];
  const allKeys = new Set([
    ...Object.keys(oldLayers || {}),
    ...Object.keys(newLayers || {}),
  ]);

  for (const key of allKeys) {
    const oldVal = (oldLayers || {})[key];
    const newVal = (newLayers || {})[key];
    if (!oldVal && newVal) changes.push({ type: "added", layer: key, pattern: newVal });
    if (oldVal && !newVal) changes.push({ type: "removed", layer: key });
    if (oldVal && newVal && oldVal !== newVal) {
      changes.push({ type: "changed", layer: key, from: oldVal, to: newVal });
    }
  }

  return changes;
}

// --- Rebase ---

function rebase(projectRoot, wiRoot) {
  console.log("Workitem Rebase\n");

  // Read existing graph
  const graphPath = path.join(wiRoot, "project-graph.json");
  const oldGraph = readJson(graphPath);

  if (!oldGraph) {
    log("Error: project-graph.json not found. Run --init first.");
    process.exit(2);
  }

  // Check for new monorepo projects
  const monorepo = detectMonorepo(projectRoot);
  if (monorepo) {
    const searchDirs = ["packages", "apps", "services", "libs"];
    for (const dir of searchDirs) {
      const dirPath = path.join(projectRoot, dir);
      if (!fs.existsSync(dirPath)) continue;

      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const subPath = path.join(dirPath, entry.name);
        const hasProject =
          fs.existsSync(path.join(subPath, "package.json")) ||
          fs.existsSync(path.join(subPath, "go.mod")) ||
          fs.existsSync(path.join(subPath, "Cargo.toml"));

        if (hasProject) {
          const wiProjectPath = path.join(wiRoot, entry.name);
          if (!fs.existsSync(wiProjectPath)) {
            log(`[new-project] Package '${entry.name}' detected but not initialized.`);
            log(`  Run: /workitem --init to add it.\n`);
          }
        }
      }
    }
  }

  // Scan current state
  log("Scanning current project state...");
  const newGraph = buildProjectGraph(projectRoot);

  // Diff
  console.log("\n--- Diff Report ---\n");

  let totalChanges = 0;

  // Modules
  const moduleDiff = diffModules(oldGraph.modules || [], newGraph.modules || []);

  if (moduleDiff.added.length > 0) {
    log(`[+] Modules added: ${moduleDiff.added.length}`);
    for (const m of moduleDiff.added) {
      log(`  + ${m.name} (${m.purpose})`, 1);
    }
    totalChanges += moduleDiff.added.length;
  }

  if (moduleDiff.removed.length > 0) {
    log(`[-] Modules removed: ${moduleDiff.removed.length}`);
    for (const m of moduleDiff.removed) {
      log(`  - ${m.name}`, 1);
    }
    totalChanges += moduleDiff.removed.length;
  }

  if (moduleDiff.changed.length > 0) {
    log(`[~] Modules changed: ${moduleDiff.changed.length}`);
    for (const m of moduleDiff.changed) {
      log(`  ~ ${m.name}:`, 1);
      for (const c of m.changes) {
        switch (c.type) {
          case "file_added":
            log(`    + file: ${c.path}`, 1);
            break;
          case "file_removed":
            log(`    - file: ${c.path}`, 1);
            break;
          case "dep_added":
            log(`    + depends on: ${c.module}`, 1);
            break;
          case "dep_removed":
            log(`    - depends on: ${c.module}`, 1);
            break;
          case "purpose_changed":
            log(`    ~ purpose: "${c.from}" -> "${c.to}"`, 1);
            break;
        }
      }
    }
    totalChanges += moduleDiff.changed.length;
  }

  // Entry points
  const entryDiff = diffEntryPoints(
    oldGraph.entry_points || [],
    newGraph.entry_points || []
  );
  if (entryDiff.added.length > 0 || entryDiff.removed.length > 0) {
    log("[~] Entry points changed:");
    for (const e of entryDiff.added) log(`  + ${e}`, 1);
    for (const e of entryDiff.removed) log(`  - ${e}`, 1);
    totalChanges++;
  }

  // Layers
  const layerDiff = diffLayers(oldGraph.layers, newGraph.layers);
  if (layerDiff.length > 0) {
    log("[~] Layers changed:");
    for (const c of layerDiff) {
      if (c.type === "added") log(`  + ${c.layer}: ${c.pattern}`, 1);
      if (c.type === "removed") log(`  - ${c.layer}`, 1);
      if (c.type === "changed") log(`  ~ ${c.layer}: "${c.from}" -> "${c.to}"`, 1);
    }
    totalChanges++;
  }

  // External dependencies
  const depDiff = diffDependencies(oldGraph.dependencies, newGraph.dependencies);
  if (depDiff.added.length > 0 || depDiff.removed.length > 0) {
    log("[~] External dependencies changed:");
    for (const d of depDiff.added) {
      const purpose = newGraph.dependencies[d]?.purpose || "unknown";
      log(`  + ${d} (${purpose})`, 1);
    }
    for (const d of depDiff.removed) log(`  - ${d}`, 1);
    totalChanges++;
  }

  // Testing
  const oldTests = (oldGraph.testing?.frameworks || []).map((f) => f.name);
  const newTests = (newGraph.testing?.frameworks || []).map((f) => f.name);
  const testAdded = newTests.filter((t) => !oldTests.includes(t));
  const testRemoved = oldTests.filter((t) => !newTests.includes(t));
  if (testAdded.length > 0 || testRemoved.length > 0) {
    log("[~] Testing frameworks changed:");
    for (const t of testAdded) log(`  + ${t}`, 1);
    for (const t of testRemoved) log(`  - ${t}`, 1);
    totalChanges++;
  }

  // Summary and apply
  if (totalChanges === 0) {
    console.log("No changes detected. Project graph is up to date.");
    return { changed: false };
  }

  console.log(`\n${totalChanges} change(s) detected. Updating project graph...`);

  // Write updated graph
  fs.writeFileSync(graphPath, JSON.stringify(newGraph, null, 2));
  log("Updated: project-graph.json");

  // Re-detect conventions
  log("Re-detecting conventions...");
  const conventions = detectConventions(projectRoot, newGraph.project);
  const convPath = path.join(wiRoot, "conventions.json");
  fs.writeFileSync(convPath, JSON.stringify(conventions, null, 2));
  log("Updated: conventions.json");

  console.log("\nRebase complete.");
  return { changed: true, changes: totalChanges };
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const projectRoot = args[0];
  const wiRoot = args[1];

  if (!projectRoot || !wiRoot) {
    console.log("Usage: node rebase.js <project-root> <wi-root>");
    process.exit(1);
  }

  rebase(path.resolve(projectRoot), path.resolve(wiRoot));
}

module.exports = { rebase };
