/**
 * /workitem --summary Handler v1.0.0
 *
 * Renders project-graph.json and conventions.json as human-readable terminal output.
 *
 * Usage:
 *   node summary.js <wi-root>
 */

const fs = require("fs");
const path = require("path");

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function line(char = "-", len = 60) {
  return char.repeat(len);
}

function summary(wiRoot) {
  const graph = readJson(path.join(wiRoot, "project-graph.json"));
  const conventions = readJson(path.join(wiRoot, "conventions.json"));

  if (!graph) {
    console.log("Error: project-graph.json not found. Run --init first.");
    process.exit(2);
  }

  // --- Project Info ---
  console.log(line("="));
  console.log("  PROJECT SUMMARY");
  console.log(line("="));
  console.log();
  console.log(`  Name:       ${graph.project.name}`);
  console.log(`  Type:       ${graph.project.type}`);
  console.log(`  Language:   ${graph.project.language}`);
  console.log(`  Framework:  ${graph.project.framework}`);
  console.log(`  Runtime:    ${graph.project.runtime}`);

  // --- Entry Points ---
  if (graph.entry_points && graph.entry_points.length > 0) {
    console.log();
    console.log(line("-"));
    console.log("  ENTRY POINTS");
    console.log(line("-"));
    for (const ep of graph.entry_points) {
      console.log(`    ${ep}`);
    }
  }

  // --- Modules ---
  if (graph.modules && graph.modules.length > 0) {
    console.log();
    console.log(line("-"));
    console.log(`  MODULES (${graph.modules.length})`);
    console.log(line("-"));

    for (const mod of graph.modules) {
      console.log();
      console.log(`    ${mod.name}/`);
      console.log(`      Path:    ${mod.path}`);
      console.log(`      Purpose: ${mod.purpose}`);

      if (mod.key_files && mod.key_files.length > 0) {
        console.log(`      Files:`);
        for (const kf of mod.key_files) {
          console.log(`        ${kf.role.padEnd(14)} ${kf.path}`);
        }
      }

      if (mod.depends_on && mod.depends_on.length > 0) {
        console.log(`      Depends:  ${mod.depends_on.join(", ")}`);
      }
    }
  }

  // --- Layers ---
  if (graph.layers && Object.keys(graph.layers).length > 0) {
    console.log();
    console.log(line("-"));
    console.log("  LAYERS");
    console.log(line("-"));
    for (const [layer, pattern] of Object.entries(graph.layers)) {
      console.log(`    ${layer.padEnd(16)} ${pattern}`);
    }
  }

  // --- Testing ---
  if (graph.testing) {
    console.log();
    console.log(line("-"));
    console.log("  TESTING");
    console.log(line("-"));

    if (graph.testing.frameworks && graph.testing.frameworks.length > 0) {
      console.log(`    Frameworks: ${graph.testing.frameworks.map((f) => f.name).join(", ")}`);
      for (const fw of graph.testing.frameworks) {
        if (fw.config) console.log(`      ${fw.name} config: ${fw.config}`);
      }
    } else {
      console.log("    No test frameworks detected.");
    }

    if (graph.testing.unit_pattern) {
      console.log(`    Unit tests:        ${graph.testing.unit_pattern}`);
    }
    if (graph.testing.integration_pattern) {
      console.log(`    Integration tests: ${graph.testing.integration_pattern}`);
    }
  }

  // --- External Dependencies ---
  if (graph.dependencies && Object.keys(graph.dependencies).length > 0) {
    const deps = Object.entries(graph.dependencies);
    console.log();
    console.log(line("-"));
    console.log(`  EXTERNAL DEPENDENCIES (${deps.length})`);
    console.log(line("-"));

    // Group by purpose keyword
    const grouped = {};
    for (const [name, info] of deps) {
      const purpose = info.purpose || "other";
      if (!grouped[purpose]) grouped[purpose] = [];
      grouped[purpose].push(name);
    }

    for (const [purpose, names] of Object.entries(grouped)) {
      if (purpose === "project dependency" && names.length > 10) {
        console.log(`    ${purpose}: ${names.length} packages`);
      } else {
        console.log(`    ${purpose}:`);
        for (const name of names) {
          console.log(`      - ${name}`);
        }
      }
    }
  }

  // --- Conventions ---
  if (conventions) {
    console.log();
    console.log(line("="));
    console.log("  CONVENTIONS");
    console.log(line("="));

    if (conventions.naming && Object.keys(conventions.naming).length > 0) {
      console.log();
      console.log("  Naming:");
      for (const [what, style] of Object.entries(conventions.naming)) {
        console.log(`    ${what.padEnd(14)} ${style}`);
      }
    }

    if (conventions.patterns && Object.keys(conventions.patterns).length > 0) {
      console.log();
      console.log("  File Patterns:");
      for (const [role, pattern] of Object.entries(conventions.patterns)) {
        console.log(`    ${role.padEnd(14)} ${pattern}`);
      }
    }

    if (conventions.module_structure && conventions.module_structure.length > 0) {
      console.log();
      console.log(`  Module Structure: ${conventions.module_structure.join(" > ")}`);
    }

    if (conventions.imports && Object.keys(conventions.imports).length > 0) {
      console.log();
      console.log("  Imports:");
      for (const [key, val] of Object.entries(conventions.imports)) {
        console.log(`    ${key.padEnd(14)} ${val}`);
      }
    }

    const singleFields = ["exports", "error_handling", "api_response", "comments"];
    const relevantFields = singleFields.filter(
      (f) => conventions[f] && conventions[f] !== "unknown"
    );

    if (relevantFields.length > 0) {
      console.log();
      console.log("  Code Style:");
      for (const field of relevantFields) {
        const label = field.replace(/_/g, " ");
        console.log(`    ${label.padEnd(18)} ${conventions[field]}`);
      }
    }

    if (conventions.placement && Object.keys(conventions.placement).length > 0) {
      console.log();
      console.log("  Placement:");
      for (const [what, where] of Object.entries(conventions.placement)) {
        console.log(`    ${what.padEnd(16)} ${where}`);
      }
    }
  }

  console.log();
  console.log(line("="));
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const wiRoot = args[0];

  if (!wiRoot) {
    console.log("Usage: node summary.js <wi-root>");
    process.exit(1);
  }

  summary(path.resolve(wiRoot));
}

module.exports = { summary };
