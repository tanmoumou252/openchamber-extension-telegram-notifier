#!/usr/bin/env node
/**
 * Checks that scripts/guest-check.mjs is a real gate.
 *
 * A validator that only ever says "ok" is worse than none, because it teaches
 * you to trust it. Each case here breaks the package in a way that has actually
 * happened during this extension's development and asserts the script refuses.
 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repo, 'scripts/guest-check.mjs');
const modules = path.join(repo, 'node_modules');

/**
 * The check script needs the host's real manifest parser, and that parser
 * imports `zod`. Rather than hand-listing packages, copy the SDK together with
 * whatever its own manifest declares, into one shared base directory. Each
 * scratch package then sits *inside* that base, so the script's upward walk
 * finds `node_modules` the way it would in a real install.
 */
const base = await mkdtemp(path.join(os.tmpdir(), 'tg-check-'));

async function copyDeps(name) {
  const from = path.join(modules, name);
  const to = path.join(base, 'node_modules', name);
  try {
    await cp(from, to, { recursive: true });
  } catch {
    return false;
  }
  const manifest = JSON.parse(await readFile(path.join(from, 'package.json'), 'utf8'));
  for (const dep of Object.keys(manifest.dependencies ?? {})) {
    await copyDeps(dep);
  }
  return true;
}

const parserAvailable = await copyDeps(path.join('@openchamber', 'sdk'));

test.after(() => rm(base, { recursive: true, force: true }));

/** Copy the package into a scratch dir under the shared base and run the check. */
const withPackage = async (mutate) => {
  const work = await mkdtemp(path.join(base, 'pkg-'));
  await cp(repo, work, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith('node_modules'),
  });
  await mutate(work);
  const run = spawnSync(process.execPath, [script, work], { encoding: 'utf8' });
  await rm(work, { recursive: true, force: true });
  return { work, status: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
};

const skip = parserAvailable ? false : 'run npm install first';

const manifest = async (work) => JSON.parse(await readFile(path.join(work, 'package.json'), 'utf8'));
const writeManifest = async (work, value) =>
  writeFile(path.join(work, 'package.json'), JSON.stringify(value, null, 2), 'utf8');

test('the shipped package passes', async () => {
  const { status, out } = await withPackage(async () => {});
  assert.equal(status, 0, out);
});

test('an unknown contributes block is refused, not silently dropped', { skip }, async () => {
  // The host parser accepts `settings`, returns ok, and the feature never exists.
  const { status, out } = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.settings = { botToken: { type: 'string' } };
    await writeManifest(work, value);
  });
  assert.equal(status, 1);
  assert.match(out, /contributes\.settings/);
  assert.match(out, /never reaches the app/);
});

test('a missing service bundle is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    await rm(path.join(work, 'service/main.js'), { force: true });
  });
  assert.equal(status, 1);
  assert.match(out, /service\/main\.js is missing/);
});

test('a panel that loads TypeScript is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    const file = path.join(work, 'panel/index.html');
    const html = await readFile(file, 'utf8');
    await writeFile(file, html.replace('./main.js', './main.ts'), 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /Load the bundled \.js file/);
});

test('an ESM panel bundle is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    await writeFile(path.join(work, 'panel/main.js'), "import x from 'y';\nexport default x;\n", 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /needs an IIFE bundle/);
});

test('a banner comment before a real export is still refused', async () => {
  // The classic-script parser must see the real export declaration, not be
  // confused by the banner comment above it.
  const { status, out } = await withPackage(async (work) => {
    await writeFile(path.join(work, 'panel/main.js'), '// Built with care\nexport default {};\n', 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /needs an IIFE bundle/);
});

test('a comment mentioning export is not mistaken for module syntax', async () => {
  // A multiline IIFE comment whose line begins with "export " is comment
  // text, not a module declaration; the keyword-regex approach false-positived
  // on exactly this shape.
  const { status, out } = await withPackage(async (work) => {
    await writeFile(
      path.join(work, 'panel/main.js'),
      '(() => {\n  /*\nexport everything here\n  */\n  const a = 1;\n})();\n',
      'utf8',
    );
  });
  assert.equal(status, 0, out);
});

test('a panel icon naming a missing file is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.panel.icon = 'absent.svg';
    await writeManifest(work, value);
  });
  assert.equal(status, 1);
  assert.match(out, /absent\.svg is missing/);
});

test('an unbundled SDK import in the service is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    await writeFile(
      path.join(work, 'service/main.js'),
      "import { createServiceHost } from '@openchamber/sdk';\nprocess.env.OPENCHAMBER_SERVICE_PORT;\n",
      'utf8',
    );
  });
  assert.equal(status, 1);
  assert.match(out, /still imports @openchamber\/sdk/);
});

test('a CommonJS SDK require in the service is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    await writeFile(
      path.join(work, 'service/main.js'),
      "const { createServiceHost } = require('@openchamber/sdk');\nprocess.env.OPENCHAMBER_SERVICE_PORT;\n",
      'utf8',
    );
  });
  assert.equal(status, 1);
  assert.match(out, /still imports @openchamber\/sdk/);
});

test('a compact ESM panel bundle is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    await writeFile(path.join(work, 'panel/main.js'), 'const a=1;export{a};', 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /needs an IIFE bundle/);
});

test('the toolchain needed by npm run typecheck is declared', async () => {
  const pkg = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
  assert.ok(pkg.devDependencies.typescript, 'typescript must be a devDependency for typecheck');
  assert.ok(pkg.devDependencies['@types/node'], '@types/node must be a devDependency for tsconfig types');
});

test('a missing top-level icon is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.icon = 'absent-top.svg';
    await writeManifest(work, value);
  });
  assert.equal(status, 1);
  assert.match(out, /absent-top\.svg is missing/);
});

test('a manifest icon path with leading whitespace is checked as the SDK normalizes it', async () => {
  const { status, out } = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.panel.icon = ' icon.svg';
    await writeManifest(work, value);
  });
  assert.equal(status, 0, out);
});

test('whitespace-padded paths are normalized even when the SDK parser is unavailable', async () => {
  // An isolated scratch dir with no node_modules ancestor forces the
  // fallback validation path (no zod trim).
  const isolated = await mkdtemp(path.join(os.tmpdir(), 'tg-nosdk-'));
  try {
    await cp(repo, isolated, {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith('node_modules'),
    });
    const value = JSON.parse(await readFile(path.join(isolated, 'package.json'), 'utf8'));
    value.openchamber.contributes.panel.icon = ' icon.svg';
    await writeFile(path.join(isolated, 'package.json'), JSON.stringify(value, null, 2), 'utf8');
    // Run a copy of the script inside the isolated dir so neither its upward
    // walk nor createRequire(import.meta.url) can reach the repo's SDK.
    await cp(script, path.join(isolated, 'guest-check.mjs'));
    const run = spawnSync(process.execPath, [path.join(isolated, 'guest-check.mjs'), isolated], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${run.stdout ?? ''}${run.stderr ?? ''}`);
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
});

test('uppercase SCRIPT SRC references are detected', async () => {
  const { status, out } = await withPackage(async (work) => {
    const file = path.join(work, 'panel/index.html');
    const html = await readFile(file, 'utf8');
    await writeFile(file, html.replace(/<script src="\.\/main\.js"/i, '<SCRIPT SRC="./main.ts"'), 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /Load the bundled \.js file/);
});

test('script references with a query string are checked as file paths', async () => {
  const { status, out } = await withPackage(async (work) => {
    const file = path.join(work, 'panel/index.html');
    const html = await readFile(file, 'utf8');
    await writeFile(file, html.replace('./main.js', './main.js?v=1#hash'), 'utf8');
  });
  assert.equal(status, 0, out);
});

test('an ESM panel bundle referenced with a query string is refused', async () => {
  const { status, out } = await withPackage(async (work) => {
    const file = path.join(work, 'panel/index.html');
    const html = await readFile(file, 'utf8');
    await writeFile(file, html.replace('./main.js', './main.js?v=1#hash'), 'utf8');
    await writeFile(path.join(work, 'panel/main.js'), "import x from 'y';\nexport default x;\n", 'utf8');
  });
  assert.equal(status, 1);
  assert.match(out, /needs an IIFE bundle/);
});

test('panel.name does not count as a declared HTML entry, and .HTML entries are checked', async () => {
  const byName = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.panel.name = 'Missing.html';
    await writeManifest(work, value);
  });
  assert.equal(byName.status, 0, byName.out);

  const upper = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.panel.entry = 'panel/absent.HTML';
    await writeManifest(work, value);
  });
  assert.equal(upper.status, 1, upper.out);
  assert.match(upper.out, /absent\.HTML is missing/);
});

test('a declared entry with a non-.html extension is existence-checked, not skipped', async () => {
  // The `.html` filter decides which entries get script-scanned, not which
  // get an existence check: a declared entry pointing at a missing file must
  // be refused whatever its extension.
  const { status, out } = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.panel.entry = 'panel/ui.htm';
    await writeManifest(work, value);
  });
  assert.equal(status, 1, out);
  assert.match(out, /ui\.htm is missing/);
});

test('the fallback rejects a version longer than the host 64-character cap', async () => {
  // Isolated tree with no node_modules ancestor: the SDK parser is unavailable,
  // so the fallback semver check is the one under test. The host schema caps
  // the trimmed version at 64 characters; a valid-semver-shape but overlength
  // version must be refused, an ordinary one accepted.
  const runIsolated = async (version) => {
    const isolated = await mkdtemp(path.join(os.tmpdir(), 'tg-semver-len-'));
    try {
      await cp(repo, isolated, {
        recursive: true,
        filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith('node_modules'),
      });
      const value = JSON.parse(await readFile(path.join(isolated, 'package.json'), 'utf8'));
      value.version = version;
      await writeFile(path.join(isolated, 'package.json'), JSON.stringify(value, null, 2), 'utf8');
      await cp(script, path.join(isolated, 'guest-check.mjs'));
      const run = spawnSync(process.execPath, [path.join(isolated, 'guest-check.mjs'), isolated], { encoding: 'utf8' });
      return { status: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
    } finally {
      await rm(isolated, { recursive: true, force: true });
    }
  };
  const overlong = await runIsolated(`1.0.0-${'a'.repeat(61)}`); // semver shape, 67 chars
  assert.equal(overlong.status, 1, overlong.out);
  assert.match(overlong.out, /semver/i);
  const ordinary = await runIsolated('1.0.0');
  assert.equal(ordinary.status, 0, ordinary.out);
});

test('script-like text inside an HTML comment is ignored', async () => {
  // The scans must be HTML-comment aware: a commented-out script tag is not
  // a real reference and must not produce a missing-file problem.
  const { status, out } = await withPackage(async (work) => {
    const file = path.join(work, 'panel/index.html');
    const html = await readFile(file, 'utf8');
    await writeFile(file, `${html}\n<!-- <script src="./commented-out.js"></script> -->\n`, 'utf8');
  });
  assert.equal(status, 0, out);
});

test('an unquoted or space-padded script src is still checked', async () => {
  // HTML allows unquoted src values and whitespace around '='; a scanner that
  // only matches strictly quoted `src="..."` silently skips those references.
  const unquoted = await withPackage(async (work) => {
    const htmlPath = path.join(work, 'panel/index.html');
    const html = await readFile(htmlPath, 'utf8');
    await writeFile(htmlPath, `${html}\n<script src=./absent-unquoted.js></script>\n`, 'utf8');
  });
  assert.equal(unquoted.status, 1, unquoted.out);
  assert.match(unquoted.out, /absent-unquoted\.js/);

  const padded = await withPackage(async (work) => {
    const htmlPath = path.join(work, 'panel/index.html');
    const html = await readFile(htmlPath, 'utf8');
    await writeFile(htmlPath, `${html}\n<script src = "./absent-padded.js"></script>\n`, 'utf8');
  });
  assert.equal(padded.status, 1, padded.out);
  assert.match(padded.out, /absent-padded\.js/);
});

test('a quoted attribute value containing > or src= text does not break src selection', async () => {
  // A scanner that does not consume quoted values whole either ends the tag
  // early at a '>' inside a value or picks 'src=' text inside a value as the
  // attribute. Both shapes must still select the real src and ignore decoys.
  const decoy = await withPackage(async (work) => {
    const htmlPath = path.join(work, 'panel/index.html');
    const html = await readFile(htmlPath, 'utf8');
    await writeFile(
      htmlPath,
      `${html}\n<script data-x=" src=evil.js " src="./absent-real.js"></script>\n`,
      'utf8',
    );
  });
  assert.equal(decoy.status, 1, decoy.out);
  assert.match(decoy.out, /absent-real\.js/);
  assert.ok(!decoy.out.includes('evil.js'), 'the quoted decoy must not be selected as src');

  const blocked = await withPackage(async (work) => {
    const htmlPath = path.join(work, 'panel/index.html');
    const html = await readFile(htmlPath, 'utf8');
    await writeFile(
      htmlPath,
      `${html}\n<script data-note="a > b" src="./absent-blocked.js"></script>\n`,
      'utf8',
    );
  });
  assert.equal(blocked.status, 1, blocked.out);
  assert.match(blocked.out, /absent-blocked\.js/);
});

test('a declared provider logo is checked on disk (svg or png, not svg-only)', async () => {
  const missing = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.providerLogos = { openrouter: 'logos/absent.svg' };
    await writeManifest(work, value);
  });
  assert.equal(missing.status, 1, missing.out);
  assert.match(missing.out, /absent\.svg is missing/);

  const empty = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.providerLogos = { openrouter: 'logos/empty.svg' };
    await writeManifest(work, value);
    await mkdir(path.join(work, 'logos'), { recursive: true });
    await writeFile(path.join(work, 'logos/empty.svg'), '', 'utf8');
  });
  assert.equal(empty.status, 1, empty.out);
  assert.match(empty.out, /empty\.svg is empty/);

  const oversized = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.providerLogos = { openrouter: 'logos/big.svg' };
    await writeManifest(work, value);
    await mkdir(path.join(work, 'logos'), { recursive: true });
    await writeFile(path.join(work, 'logos/big.svg'), 'a'.repeat(1024 * 1024 + 1), 'utf8');
  });
  assert.equal(oversized.status, 1, oversized.out);
  assert.match(oversized.out, /big\.svg exceeds/);

  // A .png logo passes: the identity-icon svg-only filter must not apply here.
  const png = await withPackage(async (work) => {
    const value = await manifest(work);
    value.openchamber.contributes.providerLogos = { openrouter: 'logos/logo.png' };
    await writeManifest(work, value);
    await mkdir(path.join(work, 'logos'), { recursive: true });
    await writeFile(path.join(work, 'logos/logo.png'), 'not-really-a-png', 'utf8');
  });
  assert.equal(png.status, 0, png.out);
});

test('the fallback rejects a provider logo that is not .svg or .png', async () => {
  // With the SDK present its parser refuses .gif logos first, so the fallback
  // path can only be observed in an isolated tree without node_modules. The
  // host installer enforces .svg/.png (isGuestProviderLogoPath); guest-check
  // must mirror that instead of passing a logo the host would reject.
  const isolated = await mkdtemp(path.join(os.tmpdir(), 'tg-logo-ext-'));
  try {
    await cp(repo, isolated, {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith('node_modules'),
    });
    const value = JSON.parse(await readFile(path.join(isolated, 'package.json'), 'utf8'));
    value.openchamber.contributes.providerLogos = { openrouter: 'logos/logo.gif' };
    await writeFile(path.join(isolated, 'package.json'), JSON.stringify(value, null, 2), 'utf8');
    await mkdir(path.join(isolated, 'logos'), { recursive: true });
    await writeFile(path.join(isolated, 'logos/logo.gif'), 'GIF89a', 'utf8');
    await cp(script, path.join(isolated, 'guest-check.mjs'));
    const run = spawnSync(process.execPath, [path.join(isolated, 'guest-check.mjs'), isolated], { encoding: 'utf8' });
    assert.equal(run.status, 1, `${run.stdout ?? ''}${run.stderr ?? ''}`);
    assert.match(`${run.stdout ?? ''}${run.stderr ?? ''}`, /logo\.gif/);
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
});

test('a manifest without a semver version is refused even when the SDK parser is unavailable', async () => {
  // Isolate the script in a tree with no node_modules ancestor (the pattern of
  // the whitespace test above) so the fallback path — no SDK parser — is the
  // one actually exercised, as the title claims.
  const isolated = await mkdtemp(path.join(os.tmpdir(), 'tg-nosdk-semver-'));
  try {
    await cp(repo, isolated, {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith('node_modules'),
    });
    const value = JSON.parse(await readFile(path.join(isolated, 'package.json'), 'utf8'));
    delete value.version;
    await writeFile(path.join(isolated, 'package.json'), JSON.stringify(value, null, 2), 'utf8');
    await cp(script, path.join(isolated, 'guest-check.mjs'));
    const run = spawnSync(process.execPath, [path.join(isolated, 'guest-check.mjs'), isolated], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    // Pin the exact refusal message: a looser /version/ match would pass on
    // any output that merely mentions the word.
    assert.match(`${run.stdout ?? ''}${run.stderr ?? ''}`, /version must be semver like 1\.0\.0\./);
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
});
