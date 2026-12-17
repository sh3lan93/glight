'use strict';

// The generate guide checks existing coverage before it records (#539): it
// runs `glight scenario list --match` and asks the user before recording a
// flow a saved scenario already covers. The instruction lives in the pulled
// guide and in the skill invariants; both must keep naming a verb and a flag
// the CLI really has, so the guide cannot teach a command that is gone.

const fs = require('fs');
const path = require('path');

const { guideSource } = require('../helpers/guide-sources');
const { surface, ROOT } = require('../../scripts/cli-surface-baseline');

const VERB = 'glight scenario list';
const FLAG = '--match';
const INVARIANTS = path.join(__dirname, '..', '..', 'src', 'guide', 'content', 'generate.invariants.md');

describe('generate guide checks existing coverage before recording (#539)', () => {
  const { emit } = guideSource('generate');
  const guide = emit();

  it('runs the coverage list, narrowed by --match', () => {
    expect(guide).toContain(`${VERB} ${FLAG}`);
  });

  it('runs it before recording and asks the user when a scenario covers the flow', () => {
    const section = guide.slice(guide.indexOf('### Check existing coverage'), guide.indexOf('### Reuse subscenarios'));
    expect(section).toContain('**Before you record**');
    expect(section).toContain(VERB);
    expect(section).toMatch(/ask whether to record/);
    expect(section).toMatch(/subscenario/);
  });

  it('the coverage check comes before the subscenario reuse section', () => {
    const check = guide.indexOf('### Check existing coverage');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(guide.indexOf('### Reuse subscenarios'));
  });

  it('the skill invariants carry the check too', () => {
    expect(fs.readFileSync(INVARIANTS, 'utf8')).toContain(`${VERB} ${FLAG}`);
  });

  it('the verb and flag the guide names exist on the CLI', () => {
    const cmd = surface()[`${ROOT} scenario list`];
    expect(cmd).toBeDefined();
    expect(cmd.options).toHaveProperty(FLAG);
  });
});
