/**
 * Project Scanner v1.0.0
 *
 * Scans a project directory and produces:
 *   - project-graph.json  (modules, key files, relationships, layers, dependencies)
 *   - conventions.json    (naming, patterns, imports, error handling, etc.)
 *
 * Usage:
 *   node project-scanner.js <project-root> [--output <dir>]
 *
 * Designed to be called by the --init orchestrator.
 */

const fs = require("fs");
const path = require("path");

// --- Detection Profiles ---

const FRAMEWORK_SIGNATURES = {
  // Node.js / JavaScript
  nestjs: {
    files: ["nest-cli.json", "src/main.ts"],
    deps: ["@nestjs/core"],
    type: "service",
    language: "typescript",
    runtime: "node",
  },
  express: {
    deps: ["express"],
    type: "service",
    language: "javascript",
    runtime: "node",
  },
  fastify: {
    deps: ["fastify"],
    type: "service",
    language: "javascript",
    runtime: "node",
  },
  nextjs: {
    files: ["next.config.js", "next.config.mjs", "next.config.ts"],
    deps: ["next"],
    type: "client",
    language: "typescript",
    runtime: "node",
  },
  react: {
    deps: ["react", "react-dom"],
    type: "client",
    language: "javascript",
    runtime: "node",
  },
  angular: {
    files: ["angular.json"],
    deps: ["@angular/core"],
    type: "client",
    language: "typescript",
    runtime: "node",
  },
  vue: {
    deps: ["vue"],
    type: "client",
    language: "javascript",
    runtime: "node",
  },
  // Python
  django: {
    files: ["manage.py"],
    deps: ["django"],
    type: "service",
    language: "python",
    runtime: "python",
  },
  flask: {
    deps: ["flask"],
    type: "service",
    language: "python",
    runtime: "python",
  },
  fastapi: {
    deps: ["fastapi"],
    type: "api",
    language: "python",
    runtime: "python",
  },
  // Go
  go: {
    files: ["go.mod"],
    type: "service",
    language: "go",
    runtime: "go",
  },
  // Rust
  rust: {
    files: ["Cargo.toml"],
    type: "service",
    language: "rust",
    runtime: "rust",
  },
};

const TEST_FRAMEWORK_SIGNATURES = {
  jest: { deps: ["jest", "ts-jest"], config: ["jest.config.js", "jest.config.ts", "jest.config.mjs"] },
  vitest: { deps: ["vitest"], config: ["vitest.config.js", "vitest.config.ts"] },
  mocha: { deps: ["mocha"], config: [".mocharc.yml", ".mocharc.json"] },
  playwright: { deps: ["@playwright/test"], config: ["playwright.config.ts", "playwright.config.js"] },
  cypress: { deps: ["cypress"], config: ["cypress.config.js", "cypress.config.ts"] },
  pytest: { deps: ["pytest"], config: ["pytest.ini", "pyproject.toml"] },
  gotest: { files: ["*_test.go"] },
};

const NAMING_PATTERNS = {
  "kebab-case": /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/,
  camelCase: /^[a-z][a-zA-Z0-9]*$/,
  PascalCase: /^[A-Z][a-zA-Z0-9]*$/,
  snake_case: /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/,
  UPPER_SNAKE_CASE: /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/,
};

// --- Helpers ---

function fileExists(rootDir, relativePath) {
  return fs.existsSync(path.join(rootDir, relativePath));
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function listDir(dirPath, opts = {}) {
  const { recursive = false, filesOnly = true, dirsOnly = false } = opts;
  const results = [];

  if (!fs.existsSync(dirPath)) return results;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);

    // Skip common non-project dirs
    if (
      entry.isDirectory() &&
      [
        "node_modules", ".git", ".workitems", "dist", "build", ".next",
        ".nuxt", "__pycache__", ".venv", "venv", "target", ".idea", ".vscode",
        "coverage", ".cache",
        // Claude Code config and the Workitem distribution clone are not project modules
        ".claude", ".workitem-distribution",
      ].includes(entry.name)
    ) {
      continue;
    }

    if (entry.isDirectory()) {
      if (dirsOnly || !filesOnly) results.push(fullPath);
      if (recursive) results.push(...listDir(fullPath, opts));
    } else if (entry.isFile()) {
      if (filesOnly || !dirsOnly) results.push(fullPath);
    }
  }

  return results;
}

function getFileExtension(filePath) {
  return path.extname(filePath).toLowerCase();
}

function getFileNameWithoutExt(filePath) {
  return path.basename(filePath, path.extname(filePath));
}

function detectNamingPattern(name) {
  for (const [pattern, regex] of Object.entries(NAMING_PATTERNS)) {
    if (regex.test(name)) return pattern;
  }
  return "unknown";
}

// --- Project Detection ---

function detectPackageManager(rootDir) {
  if (fileExists(rootDir, "pnpm-lock.yaml")) return "pnpm";
  if (fileExists(rootDir, "yarn.lock")) return "yarn";
  if (fileExists(rootDir, "bun.lockb")) return "bun";
  if (fileExists(rootDir, "package-lock.json")) return "npm";
  if (fileExists(rootDir, "package.json")) return "npm";
  return null;
}

function detectMonorepo(rootDir) {
  // Check for common monorepo patterns
  const pkg = readJsonSafe(path.join(rootDir, "package.json"));
  if (pkg && pkg.workspaces) {
    return { type: "workspaces", config: pkg.workspaces };
  }

  if (fileExists(rootDir, "pnpm-workspace.yaml")) {
    return { type: "pnpm-workspace" };
  }

  if (fileExists(rootDir, "lerna.json")) {
    return { type: "lerna" };
  }

  // Check for common multi-project folders
  const multiProjectDirs = ["packages", "apps", "services", "libs"];
  for (const dir of multiProjectDirs) {
    const dirPath = path.join(rootDir, dir);
    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
      const subDirs = listDir(dirPath, { dirsOnly: true, filesOnly: false });
      const hasSubProjects = subDirs.some((d) =>
        fileExists(d, "package.json") || fileExists(d, "go.mod") || fileExists(d, "Cargo.toml")
      );
      if (hasSubProjects) {
        return { type: "directory-based", root: dir };
      }
    }
  }

  return null;
}

function detectFramework(rootDir) {
  const pkg = readJsonSafe(path.join(rootDir, "package.json"));
  const allDeps = pkg
    ? {
        ...pkg.dependencies,
        ...pkg.devDependencies,
      }
    : {};

  for (const [name, sig] of Object.entries(FRAMEWORK_SIGNATURES)) {
    // Check file signatures
    if (sig.files) {
      const hasFile = sig.files.some((f) => fileExists(rootDir, f));
      if (hasFile) {
        return {
          name,
          ...sig,
          language: detectLanguage(rootDir, sig.language),
        };
      }
    }

    // Check dependency signatures
    if (sig.deps) {
      const hasDep = sig.deps.some((d) => d in allDeps);
      if (hasDep) {
        return {
          name,
          ...sig,
          language: detectLanguage(rootDir, sig.language),
        };
      }
    }
  }

  // Fallback: detect by file extensions
  return detectByFileExtensions(rootDir);
}

function detectLanguage(rootDir, hint) {
  if (hint === "javascript" || hint === "typescript") {
    // Check for TypeScript
    if (
      fileExists(rootDir, "tsconfig.json") ||
      fileExists(rootDir, "tsconfig.base.json")
    ) {
      return "typescript";
    }
    return hint;
  }
  return hint;
}

function detectByFileExtensions(rootDir) {
  const files = listDir(rootDir, { recursive: true });
  const extCounts = {};

  for (const f of files.slice(0, 500)) {
    const ext = getFileExtension(f);
    if (ext) extCounts[ext] = (extCounts[ext] || 0) + 1;
  }

  if (extCounts[".ts"] > (extCounts[".js"] || 0)) {
    return { name: "unknown", type: "unknown", language: "typescript", runtime: "node" };
  }
  if (extCounts[".js"]) {
    return { name: "unknown", type: "unknown", language: "javascript", runtime: "node" };
  }
  if (extCounts[".py"]) {
    return { name: "unknown", type: "unknown", language: "python", runtime: "python" };
  }
  if (extCounts[".go"]) {
    return { name: "unknown", type: "unknown", language: "go", runtime: "go" };
  }
  if (extCounts[".rs"]) {
    return { name: "unknown", type: "unknown", language: "rust", runtime: "rust" };
  }

  return { name: "unknown", type: "unknown", language: "unknown", runtime: "unknown" };
}

function detectTestFramework(rootDir) {
  const pkg = readJsonSafe(path.join(rootDir, "package.json"));
  const allDeps = pkg ? { ...pkg.dependencies, ...pkg.devDependencies } : {};
  const detected = [];

  for (const [name, sig] of Object.entries(TEST_FRAMEWORK_SIGNATURES)) {
    if (sig.deps && sig.deps.some((d) => d in allDeps)) {
      const config = sig.config
        ? sig.config.find((c) => fileExists(rootDir, c))
        : null;
      detected.push({ name, config: config || null });
    }
    if (sig.config && sig.config.some((c) => fileExists(rootDir, c))) {
      if (!detected.find((d) => d.name === name)) {
        const config = sig.config.find((c) => fileExists(rootDir, c));
        detected.push({ name, config });
      }
    }
  }

  return detected;
}

// --- Module Scanning ---

function scanModules(rootDir, framework) {
  const modules = [];
  const srcDir = findSourceRoot(rootDir);
  if (!srcDir) return modules;

  const topLevelDirs = listDir(srcDir, { dirsOnly: true, filesOnly: false });

  for (const dirPath of topLevelDirs) {
    const dirName = path.basename(dirPath);
    const files = listDir(dirPath, { recursive: true });
    const keyFiles = identifyKeyFiles(files, dirPath, framework);
    const purpose = inferModulePurpose(dirName, keyFiles);

    modules.push({
      name: dirName,
      path: path.relative(rootDir, dirPath).replace(/\\/g, "/"),
      purpose,
      key_files: keyFiles.map((kf) => ({
        path: path.relative(rootDir, kf.path).replace(/\\/g, "/"),
        role: kf.role,
      })),
    });
  }

  return modules;
}

function findSourceRoot(rootDir) {
  const candidates = ["src", "app", "lib", "source", "server", "client"];
  for (const candidate of candidates) {
    const candidatePath = path.join(rootDir, candidate);
    if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isDirectory()) {
      return candidatePath;
    }
  }
  return rootDir;
}

function identifyKeyFiles(files, moduleDir, framework) {
  const keyFiles = [];
  const rolePatterns = {
    controller: /\.(controller|route|router)\.(ts|js|py)$/,
    service: /\.(service|usecase|handler)\.(ts|js|py)$/,
    module: /\.module\.(ts|js)$/,
    model: /\.(model|entity|schema)\.(ts|js|py)$/,
    dto: /\.dto\.(ts|js)$/,
    repository: /\.(repository|repo|dal)\.(ts|js|py)$/,
    middleware: /\.middleware\.(ts|js)$/,
    guard: /\.guard\.(ts|js)$/,
    interceptor: /\.interceptor\.(ts|js)$/,
    config: /\.(config|configuration)\.(ts|js|py)$/,
    index: /^index\.(ts|js)$/,
  };

  for (const filePath of files) {
    const fileName = path.basename(filePath);
    for (const [role, pattern] of Object.entries(rolePatterns)) {
      if (pattern.test(fileName)) {
        keyFiles.push({ path: filePath, role });
        break;
      }
    }
  }

  return keyFiles;
}

function inferModulePurpose(dirName, keyFiles) {
  const purposeMap = {
    auth: "authentication and authorization",
    user: "user management",
    users: "user management",
    config: "application configuration",
    common: "shared utilities and helpers",
    shared: "shared utilities and helpers",
    utils: "utility functions",
    middleware: "request middleware",
    guards: "route guards",
    interceptors: "request/response interceptors",
    database: "database connection and setup",
    db: "database connection and setup",
    mail: "email services",
    notification: "notification services",
    payment: "payment processing",
    upload: "file upload handling",
    api: "API endpoints",
    core: "core application logic",
  };

  const lower = dirName.toLowerCase();
  if (purposeMap[lower]) return purposeMap[lower];

  // Infer from key files
  const roles = keyFiles.map((kf) => kf.role);
  if (roles.includes("controller") && roles.includes("service")) {
    return `${dirName} module`;
  }
  if (roles.includes("model")) return `${dirName} data model`;
  if (roles.includes("config")) return `${dirName} configuration`;

  return `${dirName} module`;
}

function detectModuleDependencies(rootDir, modules) {
  for (const mod of modules) {
    mod.depends_on = [];
    const modFiles = mod.key_files.map((kf) => path.join(rootDir, kf.path));

    for (const filePath of modFiles) {
      if (!fs.existsSync(filePath)) continue;

      try {
        const content = fs.readFileSync(filePath, "utf-8");
        const importLines = content.match(
          /(?:import|from|require)\s*[('"]([^'"]+)['"]/g
        );

        if (importLines) {
          for (const imp of importLines) {
            const pathMatch = imp.match(/['"](\.\.?\/[^'"]+|@[^'"]+)['"]/);
            if (pathMatch) {
              const importPath = pathMatch[1];
              for (const otherMod of modules) {
                if (otherMod.name === mod.name) continue;
                if (
                  importPath.includes(otherMod.name) ||
                  importPath.includes(`/${otherMod.name}/`)
                ) {
                  if (!mod.depends_on.includes(otherMod.name)) {
                    mod.depends_on.push(otherMod.name);
                  }
                }
              }
            }
          }
        }
      } catch {
        // Skip files that can't be read
      }
    }
  }
}

// --- Layer Detection ---

function detectLayers(rootDir, framework) {
  const layers = {};
  const srcDir = findSourceRoot(rootDir);
  const relSrc = path.relative(rootDir, srcDir).replace(/\\/g, "/");
  const prefix = relSrc ? `${relSrc}/` : "";

  const layerPatterns = {
    routes: [`${prefix}**/*.controller.{ts,js}`, `${prefix}**/*.route.{ts,js}`, `${prefix}**/routes/**`],
    services: [`${prefix}**/*.service.{ts,js}`, `${prefix}**/services/**`],
    models: [`${prefix}**/*.entity.{ts,js}`, `${prefix}**/*.model.{ts,js}`, `${prefix}**/models/**`],
    repositories: [`${prefix}**/*.repository.{ts,js}`, `${prefix}**/repositories/**`],
    middleware: [`${prefix}**/*.middleware.{ts,js}`, `${prefix}**/middleware/**`],
    config: [`${prefix}config/**`, `${prefix}**/*.config.{ts,js}`],
    dto: [`${prefix}**/*.dto.{ts,js}`, `${prefix}**/dto/**`],
  };

  const files = listDir(srcDir, { recursive: true });

  for (const [layer, patterns] of Object.entries(layerPatterns)) {
    const hasFiles = files.some((f) => {
      const rel = path.relative(rootDir, f).replace(/\\/g, "/");
      return patterns.some((p) => {
        // Simple glob match
        const regex = new RegExp(
          "^" +
            p
              .replace(/\./g, "\\.")
              .replace(/\*\*/g, ".*")
              .replace(/\*/g, "[^/]*")
              .replace(/\{([^}]+)\}/g, (_, alts) => `(${alts.replace(/,/g, "|")})`) +
            "$"
        );
        return regex.test(rel);
      });
    });

    if (hasFiles) {
      // Use the first matching pattern
      layers[layer] = patterns[0];
    }
  }

  return Object.keys(layers).length > 0 ? layers : null;
}

// --- Entry Point Detection ---

function detectEntryPoints(rootDir, framework) {
  const candidates = [
    "src/main.ts",
    "src/main.js",
    "src/index.ts",
    "src/index.js",
    "src/app.ts",
    "src/app.js",
    "src/server.ts",
    "src/server.js",
    "src/app.module.ts",
    "app/main.ts",
    "app/main.js",
    "main.ts",
    "main.js",
    "index.ts",
    "index.js",
    "manage.py",
    "app.py",
    "main.py",
    "main.go",
    "cmd/main.go",
    "src/main.rs",
  ];

  return candidates.filter((c) => fileExists(rootDir, c));
}

// --- External Dependency Mapping ---

function mapExternalDependencies(rootDir) {
  const pkg = readJsonSafe(path.join(rootDir, "package.json"));
  if (!pkg || !pkg.dependencies) return {};

  const deps = {};
  const purposeMap = {
    // Web frameworks
    express: "HTTP server framework",
    fastify: "HTTP server framework",
    "@nestjs/core": "modular server framework",
    next: "React SSR framework",
    nuxt: "Vue SSR framework",
    // Database
    typeorm: "ORM, database access",
    prisma: "ORM, database access",
    "@prisma/client": "Prisma database client",
    sequelize: "ORM, database access",
    mongoose: "MongoDB ODM",
    knex: "SQL query builder",
    // Auth
    passport: "authentication strategies",
    jsonwebtoken: "JWT token handling",
    bcrypt: "password hashing",
    bcryptjs: "password hashing",
    // Validation
    "class-validator": "DTO validation",
    "class-transformer": "object transformation",
    joi: "schema validation",
    zod: "schema validation",
    yup: "schema validation",
    // State management
    redux: "state management",
    "@reduxjs/toolkit": "Redux toolkit",
    zustand: "state management",
    mobx: "state management",
    // HTTP clients
    axios: "HTTP client",
    "node-fetch": "HTTP client",
    // Logging
    winston: "logging",
    pino: "logging",
    // Queue / messaging
    bullmq: "job queue",
    amqplib: "RabbitMQ client",
    ioredis: "Redis client",
    // File handling
    multer: "file upload middleware",
    // Email
    nodemailer: "email sending",
    // Testing
    jest: "unit testing",
    vitest: "unit testing",
    "@playwright/test": "E2E testing",
    cypress: "E2E testing",
    supertest: "HTTP testing",
  };

  for (const dep of Object.keys(pkg.dependencies)) {
    if (purposeMap[dep]) {
      deps[dep] = { purpose: purposeMap[dep] };
    } else if (!dep.startsWith("@types/")) {
      deps[dep] = { purpose: "project dependency" };
    }
  }

  return deps;
}

// --- Conventions Detection ---

function detectConventions(rootDir, framework) {
  const conventions = {
    naming: {},
    patterns: {},
    module_structure: [],
    imports: {},
    exports: "unknown",
    error_handling: "unknown",
    api_response: "unknown",
    placement: {},
    comments: "unknown",
  };

  const srcDir = findSourceRoot(rootDir);
  const files = listDir(srcDir, { recursive: true }).slice(0, 200);

  // Detect file naming convention
  const fileNames = files
    .map((f) => getFileNameWithoutExt(f))
    .filter((n) => !n.startsWith(".") && n !== "index");

  const namingCounts = {};
  for (const name of fileNames) {
    // Strip role suffixes before detecting pattern
    const baseName = name
      .replace(/\.(controller|service|module|entity|model|dto|spec|test|guard|middleware|interceptor|repository|route|router)$/, "");
    if (baseName) {
      const pattern = detectNamingPattern(baseName);
      namingCounts[pattern] = (namingCounts[pattern] || 0) + 1;
    }
  }

  conventions.naming.files = Object.entries(namingCounts)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || "unknown";

  // Detect class/function naming from code
  const sampleFiles = files
    .filter((f) => /\.(ts|js)$/.test(f))
    .slice(0, 30);

  const classNames = [];
  const functionNames = [];
  const variableNames = [];
  const constantNames = [];

  for (const filePath of sampleFiles) {
    try {
      const content = fs.readFileSync(filePath, "utf-8");

      // Classes
      const classes = content.match(/class\s+([A-Za-z_]\w*)/g);
      if (classes) {
        classNames.push(...classes.map((c) => c.replace("class ", "")));
      }

      // Functions
      const funcs = content.match(
        /(?:function|const|let|var)\s+([a-zA-Z_]\w*)\s*(?:=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>|\()/g
      );
      if (funcs) {
        const names = funcs.map((f) =>
          f.match(/(?:function|const|let|var)\s+([a-zA-Z_]\w*)/)?.[1]
        ).filter(Boolean);
        functionNames.push(...names);
      }

      // Constants (UPPER_SNAKE)
      const consts = content.match(/(?:const|export const)\s+([A-Z][A-Z0-9_]+)\s*=/g);
      if (consts) {
        constantNames.push(
          ...consts.map((c) => c.match(/\s+([A-Z][A-Z0-9_]+)/)?.[1]).filter(Boolean)
        );
      }

      // Detect export style
      if (content.includes("export default")) {
        conventions.exports =
          conventions.exports === "named" ? "mixed" : "default";
      } else if (content.includes("export {") || content.includes("export const") || content.includes("export class")) {
        conventions.exports =
          conventions.exports === "default" ? "mixed" : "named";
      }

      // Detect error handling
      if (content.includes("throw new HttpException") || content.includes("throw new NotFoundException")) {
        conventions.error_handling = "throw HttpException";
      } else if (content.includes("throw new Error")) {
        conventions.error_handling = "throw Error";
      } else if (content.match(/return\s*\{\s*(?:success|error|ok)/)) {
        conventions.error_handling = "return result object";
      }

      // Detect API response shape
      const responseMatch = content.match(
        /return\s*\{\s*(success|data|message|error|status|ok|result)\s*[,:]/
      );
      if (responseMatch) {
        conventions.api_response = `{ ${responseMatch[1]}, ... }`;
      }

      // Detect comment style
      if (content.includes("/**")) {
        conventions.comments = "jsdoc";
      } else if (content.match(/\/\/\s/)) {
        if (conventions.comments === "unknown") conventions.comments = "inline";
      }
    } catch {
      // Skip unreadable files
    }
  }

  // Determine naming conventions
  if (classNames.length > 0) {
    conventions.naming.classes = detectMajorityPattern(classNames);
  }
  if (functionNames.length > 0) {
    conventions.naming.functions = detectMajorityPattern(functionNames);
  }
  if (constantNames.length > 0) {
    conventions.naming.constants = "UPPER_SNAKE_CASE";
  }

  // Detect file patterns
  const roleExtensions = {};
  for (const filePath of files) {
    const fileName = path.basename(filePath);
    const roleMatch = fileName.match(
      /\.(\w+)\.(ts|js|py)$/
    );
    if (roleMatch) {
      const role = roleMatch[1];
      const ext = roleMatch[2];
      if (!roleExtensions[role]) roleExtensions[role] = ext;
    }
  }

  for (const [role, ext] of Object.entries(roleExtensions)) {
    conventions.patterns[role] = `{name}.${role}.${ext}`;
  }

  // Detect module structure (order of file types in modules)
  const firstModule = listDir(srcDir, { dirsOnly: true, filesOnly: false })[0];
  if (firstModule) {
    const moduleFiles = listDir(firstModule, { filesOnly: true });
    const roles = moduleFiles
      .map((f) => {
        const match = path.basename(f).match(/\.(\w+)\.(ts|js|py)$/);
        return match ? match[1] : null;
      })
      .filter(Boolean);
    conventions.module_structure = [...new Set(roles)];
  }

  // Detect import style
  for (const filePath of sampleFiles.slice(0, 10)) {
    try {
      const content = fs.readFileSync(filePath, "utf-8");
      if (content.includes("@src/") || content.includes("@/")) {
        conventions.imports.style = "absolute";
        const aliasMatch = content.match(/from\s+['"](@\w*)\//);
        if (aliasMatch) conventions.imports.alias = `${aliasMatch[1]}/`;
      } else if (content.match(/from\s+['"]\.\.\//)) {
        conventions.imports.style = "relative";
      }
    } catch {
      // Skip
    }
  }

  // Detect placement
  const srcRelative = path.relative(rootDir, srcDir).replace(/\\/g, "/");
  conventions.placement = {
    source_root: srcRelative || ".",
  };

  const commonDirs = ["common", "shared", "utils", "helpers", "lib"];
  for (const dir of commonDirs) {
    if (fs.existsSync(path.join(srcDir, dir))) {
      conventions.placement.shared = `${srcRelative}/${dir}`;
      break;
    }
  }

  const constDirs = ["constants", "const", "enums"];
  for (const dir of constDirs) {
    if (fs.existsSync(path.join(srcDir, dir))) {
      conventions.placement.constants = `${srcRelative}/${dir}`;
      break;
    }
  }

  return conventions;
}

function detectMajorityPattern(names) {
  const counts = {};
  for (const name of names) {
    const pattern = detectNamingPattern(name);
    counts[pattern] = (counts[pattern] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "unknown";
}

// --- Build Project Graph ---

function buildProjectGraph(rootDir) {
  const projectName = path.basename(rootDir);

  console.log(`  Detecting framework...`);
  const framework = detectFramework(rootDir);

  console.log(`  Detected: ${framework.name} (${framework.language}/${framework.runtime})`);

  console.log(`  Scanning modules...`);
  const modules = scanModules(rootDir, framework);

  console.log(`  Detecting module dependencies...`);
  detectModuleDependencies(rootDir, modules);

  console.log(`  Detecting layers...`);
  const layers = detectLayers(rootDir, framework);

  console.log(`  Finding entry points...`);
  const entryPoints = detectEntryPoints(rootDir, framework);

  console.log(`  Mapping external dependencies...`);
  const dependencies = mapExternalDependencies(rootDir);

  console.log(`  Detecting test setup...`);
  const testing = detectTestFramework(rootDir);

  const graph = {
    project: {
      name: projectName,
      type: framework.type,
      language: framework.language,
      framework: framework.name,
      runtime: framework.runtime,
    },
    modules: modules.map((m) => ({
      name: m.name,
      path: m.path,
      purpose: m.purpose,
      key_files: m.key_files,
      depends_on: m.depends_on,
    })),
    entry_points: entryPoints,
    layers: layers,
    testing: {
      frameworks: testing,
      unit_pattern: detectTestPattern(rootDir, "unit"),
      integration_pattern: detectTestPattern(rootDir, "integration"),
    },
    dependencies,
  };

  return graph;
}

function detectTestPattern(rootDir, type) {
  const patterns = {
    unit: [
      "src/**/*.spec.ts",
      "src/**/*.spec.js",
      "src/**/*.test.ts",
      "src/**/*.test.js",
      "__tests__/**",
      "tests/unit/**",
    ],
    integration: [
      "test/**/*.e2e-spec.ts",
      "test/**/*.e2e-spec.js",
      "tests/integration/**",
      "e2e/**",
    ],
  };

  const candidates = patterns[type] || [];
  for (const pattern of candidates) {
    // Check if any files match this pattern (simple check)
    const basePart = pattern.split("*")[0];
    if (basePart && fs.existsSync(path.join(rootDir, basePart))) {
      return pattern;
    }
  }
  return null;
}

// --- Main ---

function scan(rootDir, outputDir) {
  console.log(`Scanning project: ${rootDir}\n`);

  // Check for monorepo
  console.log("Checking for monorepo structure...");
  const monorepo = detectMonorepo(rootDir);

  if (monorepo) {
    console.log(`  Monorepo detected: ${monorepo.type}\n`);
    return { monorepo, rootDir };
  }

  console.log("  Single repo detected.\n");

  // Build project graph
  console.log("Building project graph...");
  const graph = buildProjectGraph(rootDir);

  // Detect conventions
  console.log("\nDetecting conventions...");
  const conventions = detectConventions(rootDir, graph.project);
  console.log("  Conventions detected.\n");

  // Write outputs
  if (outputDir) {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const graphPath = path.join(outputDir, "project-graph.json");
    fs.writeFileSync(graphPath, JSON.stringify(graph, null, 2));
    console.log(`  Wrote: ${graphPath}`);

    const convPath = path.join(outputDir, "conventions.json");
    fs.writeFileSync(convPath, JSON.stringify(conventions, null, 2));
    console.log(`  Wrote: ${convPath}`);
  }

  return { graph, conventions };
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const rootDir = args.find((a) => !a.startsWith("-"));
  const outputIdx = args.indexOf("--output");
  const outputDir = outputIdx !== -1 ? args[outputIdx + 1] : null;

  if (!rootDir) {
    console.log("Usage: node project-scanner.js <project-root> [--output <dir>]");
    process.exit(1);
  }

  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot)) {
    console.error(`Directory not found: ${absRoot}`);
    process.exit(1);
  }

  const result = scan(absRoot, outputDir);

  if (!outputDir) {
    console.log("\n--- Project Graph ---");
    console.log(JSON.stringify(result.graph, null, 2));
    console.log("\n--- Conventions ---");
    console.log(JSON.stringify(result.conventions, null, 2));
  }

  console.log("\nScan complete.");
}

module.exports = { scan, buildProjectGraph, detectConventions, detectMonorepo, detectFramework };
