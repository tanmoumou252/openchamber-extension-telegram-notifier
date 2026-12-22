#!/usr/bin/env node
/**
 * Offline stand-in for `bunx openchamber-guest-check`.
 * Uses the real manifest parser from @openchamber/sdk when it is installed, and
 * always runs the on-disk checks the host performs during install.
 */
import { access, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = resolve(process.argv[2] ?? '.');
const problems = [];
const warnings = [];

const exists = (target) => access(target).then(() => true, () => false);
// The host's manifest parser trims string paths via zod; mirror that on the
// fallback path where the SDK is unavailable so padded paths still resolve.
const trimPath = (value) => (typeof value === 'string' ? value.trim() : value);

const manifestPath = join(root, 'package.json');
if (!(await exists(manifestPath))) {
  console.error(`No package.json in ${root}.`);
  process.exit(1);
}
const manifestText = await readFile(manifestPath, 'utf8');
const manifest = JSON.parse(manifestText);
// The host requires a semver version on every path, including when the SDK
// parser is unavailable. Keep this check independent of parsed.ok. The host
// schema also caps the trimmed version at 64 characters (packageVersionSchema
// in the SDK), so mirror that bound here too.
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const trimmedVersion = typeof manifest.version === 'string' ? manifest.version.trim() : '';
if (!trimmedVersion || trimmedVersion.length > 64 || !SEMVER.test(trimmedVersion)) {
  console.error('package.json version must be semver like 1.0.0.');
  process.exit(1);
}
const contribution = manifest.openchamber;
if (!contribution) {
  console.error('package.json has no "openchamber" block.');
  process.exit(1);
}
const { contributes } = contribution;
let effectiveContributes = contributes;
let effectiveIcons = [contribution.icon, contributes.panel?.icon];
let parsedManifestIcon;

// 1) Real parser, when the SDK is available locally.
let parserUsed = false;

/**
 * Find the SDK's schema module the way Node finds dependencies: walk up from
 * the package, then try resolving from this script. A workspace or a parent
 * install therefore still validates.
 */
const findSchemas = async () => {
  let dir = root;
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = join(dir, 'node_modules', '@openchamber', 'sdk', 'dist', 'schemas.js');
    if (await exists(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    const require = createRequire(import.meta.url);
    return join(dirname(dirname(require.resolve('@openchamber/sdk'))), 'dist', 'schemas.js');
  } catch {
    return null;
  }
};

const schemasPath = await findSchemas();
if (schemasPath) {
  try {
    const schemas = await import(pathToFileURL(schemasPath).href);
    if (typeof schemas.parseManifestJson !== 'function') {
      throw new Error('parseManifestJson is not exported');
    }
    const parsed = schemas.parseManifestJson(manifestText);
    if (!parsed.ok) {
      console.error(`manifest: ${parsed.code}: ${parsed.message}`);
      process.exit(1);
    }
    parserUsed = true;
    effectiveContributes = parsed.manifest?.contributes ?? contributes;
    parsedManifestIcon = parsed.manifest?.icon;
    effectiveIcons = [parsedManifestIcon, effectiveContributes.panel?.icon].filter(
      (value) => typeof value === 'string',
    );
    // The host's parser accepts a manifest and then throws away anything it
    // does not know, still reporting success. That is how a whole feature can
    // ship dead: an early draft of this extension carried a
    // `contributes.settings` block that no version of the host ever read, and
    // validation passed. Compare what was sent against what came back.
    const dropped = collectDropped(contribution, parsed.manifest);
    for (const field of dropped.topLevel) {
      problems.push(`${field} is not a field the host recognises; it is parsed away and never reaches the app.`);
    }
    for (const field of dropped.nested) {
      warnings.push(`${field} was dropped by the host parser (unknown or invalid).`);
    }
  } catch (error) {
    warnings.push(`SDK schema validation failed to run: ${error.message}`);
  }
}
if (!parserUsed) {
  warnings.push('@openchamber/sdk not installed: skipped schema validation (run `npm install` first).');
}

/** Keys the submitted manifest has that the parsed one lost. */
function collectDropped(sent, received) {
  const topLevel = [];
  const nested = [];

  const walk = (a, b, trail, isSwitchLevel) => {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return;
    for (const [key, value] of Object.entries(a)) {
      const here = trail ? `${trail}.${key}` : key;
      const got = b && typeof b === 'object' ? b[key] : undefined;
      if (got === undefined) {
        // A direct child of `contributes` is a feature switch: losing it means
        // the feature is entirely absent, so that is an error. Anything deeper
        // may just be an optional detail the host pruned.
        (isSwitchLevel ? topLevel : nested).push(here);
        continue;
      }
      if (value && typeof value === 'object') {
        walk(value, got, here, key === 'contributes');
      }
    }
  };

  walk(sent, received, '', false);
  return { topLevel, nested };
}

// 2) Entries the host looks for on disk. Read only declared entry fields,
// never arbitrary strings like panel.name. Every declared entry gets an
// existence check whatever its extension; only `.html` entries are scanned for
// <script src>. The SDK parser enforces `.html` only on
// background/fileEditor/statusSection entries, not on panel.entry or
// page.entry, so this split is this script's own rule, independent of (not
// redundant with) parseManifestJson. trimPath/normalizeScript likewise stay:
// the SDK never parses HTML script sources, and trimPath is required on the
// SDK-absent path.
const declaredEntries = [];
const collectEntry = (value) => {
  const trimmed = trimPath(value);
  if (typeof trimmed === 'string' && trimmed) declaredEntries.push(trimmed);
};
collectEntry(effectiveContributes.panel?.entry);
collectEntry(effectiveContributes.page?.entry);
collectEntry(effectiveContributes.statusSection?.entry);
collectEntry(effectiveContributes.background?.entry);
if (effectiveContributes.attach && typeof effectiveContributes.attach === 'object') {
  collectEntry(effectiveContributes.attach.entry);
}
for (const editor of effectiveContributes.fileEditors ?? []) collectEntry(editor?.entry);
for (const block of effectiveContributes.blocks ?? []) collectEntry(block?.entry);
for (const entry of new Set(declaredEntries)) {
  if (!(await exists(join(root, entry)))) problems.push(`${entry} is missing.`);
}
const normalizeScript = (source) => source.split(/[?#]/, 1)[0];
// HTML comments can contain script-like text that is not a real reference;
// strip them (including an unterminated trailing comment) before scanning so
// neither script scan sees them. Quoted/unquoted attribute detection and
// uppercase tags are unaffected.
const stripHtmlComments = (html) => html.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
// Tokenize a <script> tag's attributes: a quoted value is consumed whole, so
// a value containing '>' or ' src=' text can neither end the tag early nor
// masquerade as the src attribute. Bare (unquoted) src values and whitespace
// around '=' stay supported. Query and fragment trimming stays in
// normalizeScript.
const SCRIPT_TAG = /<script((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'`=<>]+))?)*)\s*\/?\s*>/gi;
const scriptSrcOf = (tagAttrs) => {
  const attr = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let match;
  while ((match = attr.exec(tagAttrs))) {
    if (match[1].toLowerCase() === 'src') return match[2] ?? match[3] ?? match[4] ?? '';
  }
  return null;
};
// Compile the bundle as a classic script WITHOUT executing it: module syntax
// (top-level export/import declarations) is a SyntaxError in classic-script
// goal, while comment text that merely mentions export is not. This replaces
// a keyword regex that false-positived on comments and could miss unusual
// module forms.
const isModuleSyntax = (code) => {
  try {
    new vm.Script(code, { filename: 'panel-bundle.js' });
    return false;
  } catch (error) {
    return error instanceof SyntaxError;
  }
};
for (const page of new Set(declaredEntries.filter((entry) => entry.toLowerCase().endsWith('.html')))) {
  const pagePath = join(root, trimPath(page));
  if (!(await exists(pagePath))) continue;
  const html = stripHtmlComments(await readFile(pagePath, 'utf8'));
  for (const tag of html.matchAll(SCRIPT_TAG)) {
    const source = scriptSrcOf(tag[1]);
    if (!source || /^[a-z]+:/i.test(source)) continue;
    const script = join(dirname(pagePath), normalizeScript(source));
    if (normalizeScript(source).toLowerCase().endsWith('.ts')) problems.push(`${page} loads ${source}. Load the bundled .js file.`);
    else if (!(await exists(script))) problems.push(`${page} loads ${source}, which is not built yet. Run npm run build.`);
  }
}

  if (effectiveContributes.service) {
    const entry = trimPath(effectiveContributes.service.entry);
  const entryPath = join(root, entry);
  if (!(await exists(entryPath))) {
    problems.push(`${entry} is missing. Bundle it with \`npm run build:service\`.`);
  } else {
    const code = await readFile(entryPath, 'utf8');
    if (/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(?\s*)["']@openchamber\/sdk/.test(code)) problems.push(`${entry} still imports @openchamber/sdk. Bundle it.`);
    if (!code.includes('OPENCHAMBER_SERVICE_PORT')) problems.push(`${entry} never reads OPENCHAMBER_SERVICE_PORT.`);
  }
}

// The SDK accepts the icon either at the top level or in the legacy panel block.
  for (const icon of effectiveIcons) {
  const value = trimPath(icon);
  if (typeof value !== 'string' || !value.toLowerCase().endsWith('.svg')) continue;
  const iconPath = join(root, value);
  if (!(await exists(iconPath))) problems.push(`${value} is missing (icon names a file).`);
  else if ((await stat(iconPath)).size === 0) problems.push(`${value} is empty.`);
}

// contributes.providerLogos maps provider ids to asset files inside the
// package. The SDK allows .svg or .png here (the identity-icon svg-only
// filter does not apply), and caps each logo at GUEST_PROVIDER_LOGO_BYTES_MAX
// (1 MiB); mirror existence, non-emptiness and that cap on disk.
const PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
if (effectiveContributes.providerLogos && typeof effectiveContributes.providerLogos === 'object') {
  for (const value of Object.values(effectiveContributes.providerLogos)) {
    const logo = trimPath(value);
    if (typeof logo !== 'string' || !logo) continue;
    // The SDK restricts logo paths to .svg/.png (isGuestProviderLogoPath);
    // mirror it so the fallback does not pass a logo the host would reject.
    if (!/\.(?:svg|png)$/i.test(logo)) {
      problems.push(`${logo} is not a .svg or .png provider logo.`);
      continue;
    }
    const logoPath = join(root, logo);
    if (!(await exists(logoPath))) {
      problems.push(`${logo} is missing (provider logo names a file).`);
      continue;
    }
    const size = (await stat(logoPath)).size;
    if (size === 0) problems.push(`${logo} is empty.`);
    else if (size > PROVIDER_LOGO_BYTES_MAX) problems.push(`${logo} exceeds ${PROVIDER_LOGO_BYTES_MAX} bytes.`);
  }
}

// 3) A panel bundle must be an IIFE: the sandboxed iframe cannot load ESM.
  const panelEntry = trimPath(effectiveContributes.panel?.entry);
if (panelEntry) {
  const htmlPath = join(root, panelEntry);
  if (await exists(htmlPath)) {
    const html = stripHtmlComments(await readFile(htmlPath, 'utf8'));
    for (const tag of html.matchAll(SCRIPT_TAG)) {
      const rawSrc = scriptSrcOf(tag[1]);
      if (!rawSrc) continue;
      const source = normalizeScript(rawSrc);
      const scriptPath = join(root, dirname(panelEntry), source);
      if (!(await exists(scriptPath))) continue;
      const code = await readFile(scriptPath, 'utf8');
      if (isModuleSyntax(code)) problems.push(`${rawSrc} looks like ESM; the panel needs an IIFE bundle.`);
    }
  }
}

// 4) Never ship a built bundle older than its source.
for (const pair of [
  ['service/main.ts', 'service/main.js'],
  ['panel/main.ts', 'panel/main.js'],
]) {
  const [ts, js] = pair;
  if ((await exists(join(root, ts))) && (await exists(join(root, js)))) {
    const tsTime = (await stat(join(root, ts))).mtimeMs;
    const jsTime = (await stat(join(root, js))).mtimeMs;
    if (tsTime > jsTime) warnings.push(`${ts} is newer than ${js}. Run npm run build before committing.`);
  }
}

for (const warning of warnings) console.warn(`warning: ${warning}`);
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log(parserUsed ? 'Package is ready to add in Settings → Extensions.' : 'On-disk checks passed (schema validation skipped).');
