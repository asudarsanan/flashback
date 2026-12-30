import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FORBIDDEN_PATTERNS = [
  { regex: /\beval\s*\(/, reason: 'eval() violates MV3 CSP' },
  { regex: /\bnew\s+Function\s*\(/, reason: 'new Function() violates MV3 CSP' },
  { regex: /setTimeout\s*\(\s*['"`]/, reason: 'string setTimeout() violates MV3 CSP' },
  { regex: /setInterval\s*\(\s*['"`]/, reason: 'string setInterval() violates MV3 CSP' },
];

const RUNTIME_FILES = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (
      rel.startsWith('node_modules') ||
      rel.startsWith('dist') ||
      rel.startsWith('.git') ||
      rel.startsWith('tests') ||
      rel.startsWith('scripts') ||
      rel.startsWith('docs')
    ) {
      continue;
    }
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.name.endsWith('.js')) {
      RUNTIME_FILES.push(full);
    }
  }
}

walk(ROOT);

const errors = [];

// 1. Version consistency
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
if (pkg.version !== manifest.version) {
  errors.push(`Version mismatch: package.json=${pkg.version}, manifest.json=${manifest.version}`);
}

// 2. Manifest safety checks
if (manifest.manifest_version !== 3) {
  errors.push(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}
const allPermissions = [
  ...(manifest.permissions || []),
  ...(manifest.host_permissions || []),
];
if (allPermissions.includes('<all_urls>')) {
  errors.push('Forbidden <all_urls> in required permissions or host_permissions');
}
if (manifest.content_scripts && manifest.content_scripts.length > 0) {
  errors.push('Unexpected static content_scripts; use on-demand activeTab + scripting');
}
if (!(manifest.permissions || []).includes('tabGroups')) {
  errors.push('Missing required "tabGroups" permission in manifest.json');
}
for (const iconGroup of [manifest.icons, manifest.action?.default_icon]) {
  if (!iconGroup || typeof iconGroup !== 'object') continue;
  for (const [size, rel] of Object.entries(iconGroup)) {
    if (!fs.existsSync(path.join(ROOT, rel))) {
      errors.push(`Missing manifest icon (${size}px): ${rel}`);
    }
  }
}
if (Array.isArray(manifest.web_accessible_resources)) {
  for (const war of manifest.web_accessible_resources) {
    if (war.use_dynamic_url) {
      errors.push('web_accessible_resources must not set use_dynamic_url (breaks static extension URLs)');
    }
    for (const res of war.resources || []) {
      if (!fs.existsSync(path.join(ROOT, res))) {
        errors.push(`Missing web_accessible_resource: ${res}`);
      }
    }
  }
}

// Verify all local <script src> and <link href> references in HTML pages exist
for (const htmlFile of ['popup.html', 'options.html', 'onboarding.html']) {
  const htmlPath = path.join(ROOT, htmlFile);
  if (!fs.existsSync(htmlPath)) continue;
  const html = fs.readFileSync(htmlPath, 'utf8');
  for (const match of html.matchAll(/\b(?:src|href)=["']([^"'#?]+)["']/g)) {
    const ref = match[1];
    if (/^(?:https?:|data:|mailto:|javascript:)/i.test(ref)) continue;
    if (!fs.existsSync(path.join(ROOT, ref))) {
      errors.push(`${htmlFile}: missing referenced asset "${ref}"`);
    }
  }
}

// 3. CSP / syntax checks across runtime JS files
for (const file of RUNTIME_FILES) {
  const rel = path.relative(ROOT, file);
  const src = fs.readFileSync(file, 'utf8');
  for (const { regex, reason } of FORBIDDEN_PATTERNS) {
    if (regex.test(src)) {
      errors.push(`${rel}: ${reason}`);
    }
  }
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`${rel}: syntax error\n${err.stderr?.toString() || err.message}`);
  }
}

// 4. Required files check
const required = [
  'LICENSE',
  'README.md',
  'manifest.json',
  'background.js',
  'popup.html',
  'popup.js',
  'onboarding.html',
  'onboarding.js',
  'options.html',
  'options.js',
  'docs/privacy-policy.html',
  'docs/store-listing.md',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
];
for (const rel of required) {
  if (!fs.existsSync(path.join(ROOT, rel))) {
    errors.push(`Missing required file: ${rel}`);
  }
}

if (errors.length > 0) {
  console.error('Check failed:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`Check passed (${RUNTIME_FILES.length} runtime JS files, v${manifest.version}).`);
