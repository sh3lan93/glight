'use strict';

// #574: the setup pass is optional and works in a fresh project. Every surface
// that tells an agent how to run it — the pulled guide, its invariants, and the
// command and skill `glight init` installs from them — must say to run
// `glight setup` first (it is idempotent) and must never claim the workspace
// already exists. The guide must also say the pass is optional and what it adds
// over generate's own app-ID step.

const { guideSource } = require('../helpers/guide-sources');
const { requireSection } = require('./markdown');
const { readInvariants, renderSkill } = require('../../src/init/skill-renderer');
const { planHost } = require('../../src/init/host-plan');
const { SKILL_META } = require('../../src/init/skill-meta');

const RUN_SETUP_FIRST = /run `glight setup` first/i;
const STALE_PREMISE = /already (created|scaffolded|done)|re-scaffold/i;

function surfaces() {
  const claudeSetupCommand = planHost('claude').files.find((f) => /setup\.md$/.test(f.rel) && !/SKILL\.md$/.test(f.rel));
  if (!claudeSetupCommand) throw new Error('no claude setup command in the host plan');
  return [
    ['emitted setup guide', guideSource('setup').emit()],
    ['setup invariants', readInvariants('setup')],
    ['setup skill', renderSkill('setup').content],
    ['claude setup command', claudeSetupCommand.content],
  ];
}

describe('setup is an optional pass that runs `glight setup` first (#574)', () => {
  for (const [name, text] of surfaces()) {
    it(`${name} says to run \`glight setup\` first and that it is idempotent`, () => {
      expect(text).toMatch(RUN_SETUP_FIRST);
      expect(text).toMatch(/idempotent/i);
    });

    // `glight setup` in a subdirectory of an existing workspace answers `ok`
    // and only a `hint` says the new workspace shadows the ancestor's, so the
    // agent must run it from the project root and stop on any hint, not only
    // on a failure.
    it(`${name} runs it from the project root and stops on a hint`, () => {
      expect(text).toMatch(/from the project root/i);
      expect(text).toMatch(/any `hint`/i);
    });

    it(`${name} does not claim the workspace already exists`, () => {
      expect(text).not.toMatch(STALE_PREMISE);
    });
  }

  it('the setup guide says the pass is optional and what it adds over generate', () => {
    const out = guideSource('setup').emit();
    expect(out).toMatch(/optional/i);
    expect(out).toMatch(/generate[^.]*app ID/i);
  });

  // The claim above is only true while generate keeps its app-ID step (#573),
  // so the two guides cannot disagree: the generate guide must still open with
  // a section that persists the app ID.
  it("the generate guide keeps the app-ID step the setup guide relies on", () => {
    const generate = guideSource('generate').emit();
    const section = requireSection(generate, '## App ID first', 'generate.md');
    expect(section).toContain('glight config get');
    expect(section).toContain('glight config set');
  });

  it('the setup skill description calls it optional', () => {
    expect(SKILL_META.setup.description).toMatch(/optional/i);
  });
});
