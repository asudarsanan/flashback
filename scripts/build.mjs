import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const CHROME_DIR = path.join(DIST, 'chrome');
const FIREFOX_DIR = path.join(DIST, 'firefox');

const INCLUDE_FILES = [
  'background.js',
  'popup.html',
  'popup.js',
  'onboarding.html',
  'onboarding.js',
  'options.html',
  'options.js',
  'LICENSE',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
];

const INCLUDE_DIRS = ['css', 'js'];

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dest);
    } else if (!entry.name.endsWith('.map')) {
      fs.copyFileSync(src, dest);
    }
  }
}

function copyCommon(targetDir) {
  for (const rel of INCLUDE_FILES) {
    const src = path.join(ROOT, rel);
    const dest = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  for (const relDir of INCLUDE_DIRS) {
    copyTree(path.join(ROOT, relDir), path.join(targetDir, relDir));
  }
}

function createFirefoxManifest(chromeManifest) {
  const ff = structuredClone(chromeManifest);
  // Firefox MV3 uses background.scripts instead of service_worker for ES modules compatibility
  ff.background = {
    scripts: ['background.js'],
    type: 'module',
  };
  // Chrome's favicon permission isn't recognized by Firefox
  ff.permissions = (ff.permissions || []).filter((p) => p !== 'favicon');
  // use_dynamic_url is Chromium-only
  if (Array.isArray(ff.web_accessible_resources)) {
    ff.web_accessible_resources = ff.web_accessible_resources.map(({ use_dynamic_url, ...rest }) => rest);
  }
  // Firefox reserves Ctrl+Shift+K for the Web Console; suggest Alt+K
  if (ff.commands?._execute_action?.suggested_key) {
    ff.commands._execute_action.suggested_key = {
      default: 'Alt+K',
      mac: 'MacCtrl+Shift+K',
    };
  }
  ff.browser_specific_settings = {
    gecko: {
      id: 'flashback@asudarsanan.github.io',
      // tabGroups permission landed in Firefox 139
      strict_min_version: '139.0',
    },
  };
  return ff;
}

function zipDir(srcDir, outFile) {
  // Use Python zipfile so builds work identically with or without the `zip` binary
  const py = `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(src):
        dirs.sort()
        for name in sorted(files):
            full = os.path.join(root, name)
            arc = os.path.relpath(full, src)
            zf.write(full, arc)
`;
  execFileSync('python3', ['-c', py, srcDir, outFile], { stdio: 'inherit' });
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = manifest.version;

resetDir(DIST);
resetDir(CHROME_DIR);
resetDir(FIREFOX_DIR);

// Build Chrome / Edge / Brave / Arc bundle
copyCommon(CHROME_DIR);
fs.writeFileSync(path.join(CHROME_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const chromeZip = path.join(DIST, `flashback-chrome-v${version}.zip`);
zipDir(CHROME_DIR, chromeZip);

// Build Firefox bundle
copyCommon(FIREFOX_DIR);
const ffManifest = createFirefoxManifest(manifest);
fs.writeFileSync(path.join(FIREFOX_DIR, 'manifest.json'), JSON.stringify(ffManifest, null, 2) + '\n');
const firefoxXpi = path.join(DIST, `flashback-firefox-v${version}.xpi`);
zipDir(FIREFOX_DIR, firefoxXpi);

const kb = (file) => (fs.statSync(file).size / 1024).toFixed(1);
console.log(`Built ${path.relative(ROOT, chromeZip)} (${kb(chromeZip)} KB)`);
console.log(`Built ${path.relative(ROOT, firefoxXpi)} (${kb(firefoxXpi)} KB)`);
