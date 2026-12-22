'use strict';

// The MCP registry lists `glight mcp` from two files that must agree (#600):
// package.json, which npm publishes and the registry reads `mcpName` from to
// verify that the package belongs to the server, and the root server.json,
// which `mcp-publisher publish` sends. A release bump edits package.json; a
// server.json left one version behind would point the registry at an older
// package. scripts/sync-branch.js moves both on a re-sync, and this guard
// fails the build when they drift:
//
//   a. server.json `name` is package.json `mcpName`.
//   b. Its npm package entry names this package and its version, and the
//      top-level version is the same one.
//   c. server.json validates against the registry schema its `$schema` names,
//      read from a copy kept under tests/fixtures/mcp-registry/ so the test
//      runs offline. A new schema date means a new copy beside the old one.
//   d. The entry starts a verb the CLI registers, through a bin npx can find
//      by the package's own name.

const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');

const REPO_ROOT = path.join(__dirname, '..', '..');
const SCHEMA_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'mcp-registry');

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const server = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'server.json'), 'utf8'));

const npmEntries = (server.packages || []).filter((p) => p.registryType === 'npm');

// The vendored copy whose own $id is the URL server.json names.
function vendoredSchema(url) {
  for (const file of fs.readdirSync(SCHEMA_DIR)) {
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, file), 'utf8'));
    if (schema.$id === url) return schema;
  }
  return null;
}

describe('server.json agrees with package.json (#600)', () => {
  test('a. server.json name is package.json mcpName', () => {
    expect(typeof pkg.mcpName).toBe('string');
    expect(server.name).toBe(pkg.mcpName);
  });

  test('b. one npm entry names this package, at this version', () => {
    expect(npmEntries).toHaveLength(1);
    expect(npmEntries[0].identifier).toBe(pkg.name);
    expect(npmEntries[0].version).toBe(pkg.version);
    expect(server.version).toBe(pkg.version);
  });

  test('c. server.json validates against the vendored registry schema it names', () => {
    const schema = vendoredSchema(server.$schema);
    if (!schema) {
      throw new Error(
        `no copy of ${server.$schema} in tests/fixtures/mcp-registry/: download it there`,
      );
    }
    // The registry schema carries OpenAPI's `example` keyword and uri formats;
    // strict mode would reject the first, and format checks are left to
    // `mcp-publisher validate`.
    const validate = new Ajv({ strict: false, validateFormats: false, allErrors: true })
      .compile(schema);
    const valid = validate(server);
    expect(validate.errors || []).toEqual([]);
    expect(valid).toBe(true);
  });

  test('d. the entry starts a registered verb through the package-named bin', () => {
    const { buildProgram } = require('../../src/cli');
    const verbs = buildProgram().commands.map((c) => c.name());
    const args = npmEntries[0].packageArguments || [];
    expect(args.length).toBeGreaterThan(0);
    expect(args[0].type).toBe('positional');
    expect(verbs).toContain(args[0].value);
    expect(npmEntries[0].transport).toEqual({ type: 'stdio' });
    expect(Object.keys(pkg.bin || {})).toContain(pkg.name);
  });
});
