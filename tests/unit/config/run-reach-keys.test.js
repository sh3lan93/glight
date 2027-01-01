'use strict';

// #619: `glight config set` writes the two reach keys of the run block with
// the type the config schema declares, and refuses a negative wait the way it
// refuses every other value the schema does not allow.

const fs = require('fs');
const path = require('path');

const { handleConfigSet } = require('../../../src/cli');
const { exitCodeFor } = require('../../../src/output/envelope');
const { tmpDir } = require('../../helpers/workspace-safety');

function project() {
  const root = tmpDir('glight-reach-keys-');
  fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), JSON.stringify({}));
  return root;
}

const stored = (root) => JSON.parse(fs.readFileSync(path.join(root, '.glight', 'config.json'), 'utf8'));

describe('config set run.auto_reach and run.reach_wait_ms', () => {
  it('stores run.auto_reach true as the boolean true', () => {
    const root = project();
    expect(handleConfigSet({ projectRoot: root }, 'run.auto_reach', 'true').exitKind).toBe('ok');
    expect(stored(root).run.auto_reach).toBe(true);
  });

  it('stores run.reach_wait_ms 0 as the number 0', () => {
    const root = project();
    expect(handleConfigSet({ projectRoot: root }, 'run.reach_wait_ms', '0').exitKind).toBe('ok');
    expect(stored(root).run.reach_wait_ms).toBe(0);
  });

  it('refuses run.reach_wait_ms -5 like any other schema refusal, and writes nothing', () => {
    const root = project();
    const r = handleConfigSet({ projectRoot: root }, 'run.reach_wait_ms', '-5');
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(exitCodeFor('invalid_input'));
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('invalid_input');
    expect(r.envelope.error.message).toMatch(/run\.reach_wait_ms/);
    expect(stored(root)).toEqual({});
  });

  it('refuses a run.auto_reach that is not a boolean', () => {
    const root = project();
    expect(handleConfigSet({ projectRoot: root }, 'run.auto_reach', 'yes').exitKind).toBe('invalid_input');
  });
});
