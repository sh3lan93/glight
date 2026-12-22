const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  nextVersion,
  mergeChangelog,
  mergePackageJson,
  mergeServerJson,
  HandMerge,
  sync,
  main,
} = require('../../scripts/sync-branch');
const { decide } = require('../../scripts/version-gate');

const changelog = (...sections) =>
  `# Changelog\n\nIntro.\n\n---\n\n${sections.map(([v, body]) => `## [${v}]\n\n${body}\n\n---\n\n`).join('')}`;

describe('nextVersion', () => {
  test('keeps the branch version when it is ahead of base and free', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.38.0', theirs: '0.37.1', tags: [] })).toBe('0.38.0');
  });

  test('re-applies a patch bump on top of a base that took the same version', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.37.1', theirs: '0.37.1', tags: [] })).toBe('0.37.2');
  });

  test('re-applies a minor bump on top of a base that moved past it', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.38.0', theirs: '0.38.1', tags: [] })).toBe('0.39.0');
  });

  test('skips a version that is not free', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.37.1', theirs: '0.37.1', tags: ['v0.37.2'] })).toBe('0.37.3');
  });

  test('a kept version that is not free is renumbered', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.38.0', theirs: '0.37.1', tags: ['v0.38.0'] })).toBe('0.39.0');
  });

  // #369 review: 0.40.15 is untagged and ahead of main's 0.40.13, but v0.40.16
  // shipped, so the gate would reject it. Free means what the gate accepts.
  test('free is the gate\'s rule: an untagged version below the highest tag is not kept', () => {
    const tags = ['v0.40.12', 'v0.40.14', 'v0.40.16'];
    expect(nextVersion({ ancestor: '0.40.12', ours: '0.40.15', theirs: '0.40.13', tags })).toBe('0.40.17');
  });

  test('every version it picks is one the gate accepts', () => {
    const tags = ['v0.40.12', 'v0.40.14', 'v0.40.16'];
    const picked = nextVersion({ ancestor: '0.40.12', ours: '0.40.15', theirs: '0.40.13', tags });
    expect(decide(picked, tags).decision).toBe('ahead');
  });

  // #369 review: a patch bump can never step past an rc on the next minor, so
  // probing patch after patch looped forever. It is computed now, with no loop.
  test('a patch bump below a higher-minor rc tag is left to a human, not probed forever', () => {
    const tags = ['v0.40.19', 'v0.41.0-rc.1'];
    const call = () => nextVersion({ ancestor: '0.40.18', ours: '0.40.19', theirs: '0.40.19', tags });
    expect(call).toThrow(HandMerge);
    expect(call).toThrow(/v0\.41\.0-rc\.1/);
  });

  test('a patch bump below a higher-major tag is left to a human', () => {
    const tags = ['v0.40.19', 'v1.0.0'];
    expect(() => nextVersion({ ancestor: '0.40.18', ours: '0.40.19', theirs: '0.40.19', tags })).toThrow(HandMerge);
  });

  // The gate orders 0.41.0 above 0.41.0-rc.1, so graduating the rc line is a
  // version it accepts; sync picks it rather than skipping to 0.42.0.
  test('a minor bump past a same-minor rc tag graduates it', () => {
    const tags = ['v0.40.19', 'v0.41.0-rc.1'];
    expect(nextVersion({ ancestor: '0.40.18', ours: '0.41.0', theirs: '0.40.19', tags })).toBe('0.41.0');
  });

  test('a minor bump lands one minor above a higher-minor tag', () => {
    const tags = ['v0.40.19', 'v0.42.0'];
    expect(nextVersion({ ancestor: '0.40.18', ours: '0.41.0', theirs: '0.40.19', tags })).toBe('0.43.0');
  });

  test('a branch that never bumped follows the base', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.37.0', theirs: '0.37.4', tags: [] })).toBe('0.37.4');
  });

  test('keeps an rc that is ahead of the base', () => {
    expect(nextVersion({ ancestor: '0.37.0', ours: '0.38.0-rc.2', theirs: '0.37.1', tags: [] })).toBe('0.38.0-rc.2');
  });

  test('refuses to invent a number for an rc the base overtook', () => {
    expect(() => nextVersion({ ancestor: '0.37.0', ours: '0.38.0-rc.2', theirs: '0.38.0', tags: [] })).toThrow(HandMerge);
  });
});

describe('mergeChangelog', () => {
  const ancestor = changelog(['0.37.0', 'old']);

  test('renumbers the branch section and puts it above the base sections', () => {
    const ours = changelog(['0.37.1', '- mine'], ['0.37.0', 'old']);
    const theirs = changelog(['0.37.1', '- landed'], ['0.37.0', 'old']);
    expect(mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.37.1', newVersion: '0.37.2' })).toBe(
      changelog(['0.37.2', '- mine'], ['0.37.1', '- landed'], ['0.37.0', 'old']),
    );
  });

  test('rewrites the version inside the renumbered section, not elsewhere', () => {
    const ours = changelog(['0.37.1', 'npm i -g glight-cli@0.37.1'], ['0.37.0', 'old']);
    const theirs = changelog(['0.37.1', 'see 0.37.1'], ['0.37.0', 'old']);
    const out = mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.37.1', newVersion: '0.37.2' });
    expect(out).toContain('glight-cli@0.37.2');
    expect(out).toContain('see 0.37.1');
  });

  test('keeps sections that share sub-headings intact', () => {
    const ours = changelog(['0.38.0', '### Changed\n\n- mine'], ['0.37.0', 'old']);
    const theirs = changelog(['0.37.1', '### Changed\n\n- landed'], ['0.37.0', 'old']);
    expect(mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.38.0', newVersion: '0.38.0' })).toBe(
      changelog(['0.38.0', '### Changed\n\n- mine'], ['0.37.1', '### Changed\n\n- landed'], ['0.37.0', 'old']),
    );
  });

  test('keeps an edit to an old section made on one side only', () => {
    const ours = changelog(['0.37.1', '- mine'], ['0.37.0', 'corrected']);
    const theirs = changelog(['0.37.0', 'old']);
    expect(mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.37.1', newVersion: '0.37.1' })).toBe(
      changelog(['0.37.1', '- mine'], ['0.37.0', 'corrected']),
    );
  });

  test('hands back an old section both sides rewrote', () => {
    const ours = changelog(['0.37.0', 'mine']);
    const theirs = changelog(['0.37.0', 'landed']);
    expect(() => mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.37.0', newVersion: '0.37.0' })).toThrow(HandMerge);
  });

  test('hands back an [Unreleased] section on both sides', () => {
    const ours = changelog(['Unreleased', 'mine'], ['0.37.0', 'old']);
    const theirs = changelog(['Unreleased', 'landed'], ['0.37.0', 'old']);
    expect(() => mergeChangelog({ ancestor, ours, theirs, oursVersion: '0.37.0', newVersion: '0.37.0' })).toThrow(HandMerge);
  });
});

describe('mergePackageJson', () => {
  const pkg = (version, extra = {}) => `${JSON.stringify({ name: 'x', version, ...extra }, null, 2)}\n`;

  test('sets the version when only versions differ', () => {
    expect(JSON.parse(mergePackageJson({
      ancestor: pkg('1.0.0'), ours: pkg('1.0.1'), theirs: pkg('1.0.1'), newVersion: '1.0.2',
    })).version).toBe('1.0.2');
  });

  test('keeps a dependency added on one side', () => {
    const out = JSON.parse(mergePackageJson({
      ancestor: pkg('1.0.0'), ours: pkg('1.0.1', { dependencies: { a: '1' } }), theirs: pkg('1.0.1'), newVersion: '1.0.2',
    }));
    expect(out).toEqual({ name: 'x', version: '1.0.2', dependencies: { a: '1' } });
  });

  test('keeps a dependency added on the base side only', () => {
    const out = JSON.parse(mergePackageJson({
      ancestor: pkg('1.0.0'), ours: pkg('1.0.1'), theirs: pkg('1.0.1', { dependencies: { b: '1' } }), newVersion: '1.0.2',
    }));
    expect(out).toEqual({ name: 'x', version: '1.0.2', dependencies: { b: '1' } });
  });

  test('hands back real changes on both sides', () => {
    expect(() => mergePackageJson({
      ancestor: pkg('1.0.0'),
      ours: pkg('1.0.1', { dependencies: { a: '1' } }),
      theirs: pkg('1.0.1', { dependencies: { b: '1' } }),
      newVersion: '1.0.2',
    })).toThrow(HandMerge);
  });
});

// server.json: MCP registry metadata whose top-level version and every
// packages[].version must equal package.json's.
const serverJson = (version, extra = {}) => `${JSON.stringify({
  $schema: 'https://example.com/server.schema.json',
  name: 'io.github.example/x',
  description: 'base',
  version,
  packages: [{ registryType: 'npm', identifier: 'x', version, transport: { type: 'stdio' } }],
  ...extra,
}, null, 2)}\n`;

describe('mergeServerJson', () => {
  test('sets the top-level and every package version when only versions differ', () => {
    const out = mergeServerJson({
      ancestor: serverJson('1.0.0'), ours: serverJson('1.0.1'), theirs: serverJson('1.0.1'), newVersion: '1.0.2',
    });
    expect(out).toBe(serverJson('1.0.2'));
  });

  test('keeps an edit made on one side only', () => {
    const out = mergeServerJson({
      ancestor: serverJson('1.0.0'),
      ours: serverJson('1.0.1', { description: 'mine' }),
      theirs: serverJson('1.0.1'),
      newVersion: '1.0.2',
    });
    expect(out).toBe(serverJson('1.0.2', { description: 'mine' }));
  });

  test('keeps an edit made on the base side only', () => {
    const out = mergeServerJson({
      ancestor: serverJson('1.0.0'),
      ours: serverJson('1.0.1'),
      theirs: serverJson('1.0.1', { description: 'landed' }),
      newVersion: '1.0.2',
    });
    expect(out).toBe(serverJson('1.0.2', { description: 'landed' }));
  });

  test('hands back edits beyond the version on both sides', () => {
    expect(() => mergeServerJson({
      ancestor: serverJson('1.0.0'),
      ours: serverJson('1.0.1', { description: 'mine' }),
      theirs: serverJson('1.0.1', { description: 'landed' }),
      newVersion: '1.0.2',
    })).toThrow(HandMerge);
  });

  test('a file only the branch has gets the new version', () => {
    expect(mergeServerJson({ ancestor: null, ours: serverJson('1.0.1'), theirs: null, newVersion: '1.0.2' }))
      .toBe(serverJson('1.0.2'));
  });

  test('a file deleted on one side is handed back', () => {
    expect(() => mergeServerJson({
      ancestor: serverJson('1.0.0'), ours: null, theirs: serverJson('1.0.1'), newVersion: '1.0.2',
    })).toThrow(HandMerge);
  });
});

describe('sync over real git repositories', () => {
  let dir;
  let quiet;

  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (file, text) => fs.writeFileSync(path.join(dir, file), text);
  const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
  const pkg = (version) => `${JSON.stringify({ name: 'x', version }, null, 2)}\n`;
  const lock = (version) => `${JSON.stringify({ name: 'x', version, packages: { '': { version } } }, null, 2)}\n`;

  // Stands in for `npm install --package-lock-only`: rewrites the lockfile from
  // package.json, which is the only effect the sync depends on.
  const npm = ({ cwd }) => {
    const { version } = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    fs.writeFileSync(path.join(cwd, 'package-lock.json'), lock(version));
  };

  const release = (version, entries) => {
    write('package.json', pkg(version));
    write('package-lock.json', lock(version));
    write('CHANGELOG.md', changelog(...entries));
  };
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-branch-'));
    quiet = { log: () => {}, error: () => {} };
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    git('config', 'commit.gpgsign', 'false');
    release('0.37.0', [['0.37.0', 'old']]);
    write('src.txt', 'a\n');
    commit('base');
    git('tag', 'v0.37.0');
    git('checkout', '-q', '-b', 'feature');
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const landOnMain = (fn) => {
    git('checkout', '-q', 'main');
    fn();
    commit('landed');
    git('checkout', '-q', 'feature');
  };

  const bothBumpTo0371 = () => {
    release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
    commit('mine');
    landOnMain(() => release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]));
  };

  const run = (over = {}) => sync({ cwd: dir, base: 'main', fetch: false, npm, ...quiet, ...over });

  test('same-version bumps: renumbers all three files and commits the merge', () => {
    bothBumpTo0371();
    expect(run()).toMatchObject({ status: 'synced', version: '0.37.2' });

    expect(JSON.parse(read('package.json')).version).toBe('0.37.2');
    expect(JSON.parse(read('package-lock.json')).version).toBe('0.37.2');
    expect(read('CHANGELOG.md')).toBe(
      changelog(['0.37.2', '- mine'], ['0.37.1', '- landed'], ['0.37.0', 'old']),
    );
    expect(git('status', '--porcelain')).toBe('');
    expect(git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3);
  });

  test('different bumps conflict in all three files and still resolve', () => {
    release('0.38.0', [['0.38.0', '### Changed\n\n- mine'], ['0.37.0', 'old']]);
    commit('mine');
    landOnMain(() => release('0.37.1', [['0.37.1', '### Changed\n\n- landed'], ['0.37.0', 'old']]));

    expect(run()).toMatchObject({ status: 'synced', version: '0.38.0' });
    expect(read('CHANGELOG.md')).toBe(changelog(
      ['0.38.0', '### Changed\n\n- mine'],
      ['0.37.1', '### Changed\n\n- landed'],
      ['0.37.0', 'old'],
    ));
  });

  test('a real conflict is left for a human, with the bookkeeping already resolved', () => {
    bothBumpTo0371();
    write('src.txt', 'mine\n');
    commit('mine src');
    landOnMain(() => write('src.txt', 'landed\n'));

    expect(run()).toMatchObject({ status: 'conflicts', remaining: ['src.txt'], version: '0.37.2' });
    expect(git('diff', '--name-only', '--diff-filter=U')).toBe('src.txt');
    expect(JSON.parse(read('package.json')).version).toBe('0.37.2');
    expect(read('CHANGELOG.md')).not.toContain('<<<<<<<');
    git('rev-parse', '--verify', 'MERGE_HEAD');
  });

  // A free version is one the version gate would accept: not merely untagged,
  // but greater than the highest release tag (#369).
  test('renumbers past the highest release tag, not just past tagged versions', () => {
    bothBumpTo0371();
    git('tag', 'v0.37.3', 'main');
    expect(run()).toMatchObject({ status: 'synced', version: '0.37.4' });
    expect(JSON.parse(read('package.json')).version).toBe('0.37.4');
  });

  test('a patch bump below a higher-minor rc tag leaves the version for a human', () => {
    bothBumpTo0371();
    git('tag', 'v0.38.0-rc.1', 'main');
    const lines = [];
    expect(run({ log: (line) => lines.push(line) })).toMatchObject({ status: 'conflicts' });
    expect(lines.join('\n')).toMatch(/left for you: version \(.*v0\.38\.0-rc\.1/);
    git('rev-parse', '--verify', 'MERGE_HEAD');
  });

  test('a branch with no bump adopts the base version without renumbering', () => {
    write('src.txt', 'mine\n');
    commit('mine');
    landOnMain(() => release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]));

    expect(run()).toMatchObject({ status: 'synced', version: '0.37.1' });
    expect(read('CHANGELOG.md')).toBe(changelog(['0.37.1', '- landed'], ['0.37.0', 'old']));
    expect(read('src.txt')).toBe('mine\n');
  });

  describe('server.json', () => {
    const versionsOf = () => {
      const server = JSON.parse(read('server.json'));
      return [server.version, ...server.packages.map((p) => p.version)];
    };
    const withServer = (version, extra) => write('server.json', serverJson(version, extra));

    beforeEach(() => {
      git('checkout', '-q', 'main');
      withServer('0.37.0');
      commit('add server.json');
      git('checkout', '-q', 'feature');
      git('merge', '-q', '--ff-only', 'main');
    });

    test('a renumbered version is written to both of its version fields', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      withServer('0.37.1', { description: 'mine' });
      commit('mine');
      landOnMain(() => {
        release('0.37.2', [['0.37.2', '- landed'], ['0.37.0', 'old']]);
        withServer('0.37.2');
      });

      expect(run()).toMatchObject({ status: 'synced', version: '0.37.3' });
      expect(versionsOf()).toEqual(['0.37.3', '0.37.3']);
      expect(read('server.json')).toBe(serverJson('0.37.3', { description: 'mine' }));
      expect(git('status', '--porcelain')).toBe('');
    });

    test('same-version bumps merge cleanly and server.json follows the renumber', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      withServer('0.37.1');
      commit('mine');
      landOnMain(() => {
        release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]);
        withServer('0.37.1');
      });

      expect(run()).toMatchObject({ status: 'synced', version: '0.37.2' });
      expect(versionsOf()).toEqual(['0.37.2', '0.37.2']);
      expect(git('show', 'HEAD:server.json')).toBe(serverJson('0.37.2').trim());
    });

    test('edits beyond the version on both sides are left as a conflict', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      withServer('0.37.1', { description: 'mine' });
      commit('mine');
      landOnMain(() => {
        release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]);
        withServer('0.37.1', { description: 'landed' });
      });

      const lines = [];
      expect(run({ log: (line) => lines.push(line) }))
        .toMatchObject({ status: 'conflicts', remaining: ['server.json'], version: '0.37.2' });
      expect(lines.join('\n')).toMatch(/left for you: server\.json/);
      expect(JSON.parse(read('package.json')).version).toBe('0.37.2');
    });

    test('edits on different lines of both sides stop the sync, even when git merges them', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      withServer('0.37.1', { websiteUrl: 'https://example.com/mine' });
      commit('mine');
      landOnMain(() => {
        release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]);
        write('server.json', serverJson('0.37.1').replace('server.schema.json', 'landed.schema.json'));
      });

      const head = git('rev-parse', 'HEAD');
      const lines = [];
      expect(run({ log: (line) => lines.push(line) }))
        .toMatchObject({ status: 'conflicts', remaining: ['server.json'], version: '0.37.2' });
      expect(lines.join('\n')).toMatch(/left for you: server\.json/);
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(git('rev-parse', '-q', '--verify', 'MERGE_HEAD')).not.toBe('');
    });

    test('a server.json deleted on main only stops the sync', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      commit('mine');
      landOnMain(() => {
        release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]);
        fs.rmSync(path.join(dir, 'server.json'));
      });

      const head = git('rev-parse', 'HEAD');
      expect(run({ log: () => {} }))
        .toMatchObject({ status: 'conflicts', remaining: ['server.json'], version: '0.37.2' });
      expect(git('rev-parse', 'HEAD')).toBe(head);
    });

    test('a server.json deleted on both sides stays deleted', () => {
      release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
      fs.rmSync(path.join(dir, 'server.json'));
      commit('mine');
      landOnMain(() => {
        release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]);
        fs.rmSync(path.join(dir, 'server.json'));
      });

      const lines = [];
      expect(run({ log: (line) => lines.push(line) })).toMatchObject({ status: 'synced', version: '0.37.2' });
      expect(lines.join('\n')).not.toMatch(/left for you/);
      expect(fs.existsSync(path.join(dir, 'server.json'))).toBe(false);
      expect(git('status', '--porcelain')).toBe('');
    });
  });

  test('a server.json only the branch has gets the settled version', () => {
    release('0.37.1', [['0.37.1', '- mine'], ['0.37.0', 'old']]);
    write('server.json', serverJson('0.37.1'));
    commit('mine');
    landOnMain(() => release('0.37.1', [['0.37.1', '- landed'], ['0.37.0', 'old']]));

    expect(run()).toMatchObject({ status: 'synced', version: '0.37.2' });
    expect(read('server.json')).toBe(serverJson('0.37.2'));
    expect(git('status', '--porcelain')).toBe('');
  });

  test('a repository with no server.json syncs as before and gains none', () => {
    bothBumpTo0371();
    expect(run()).toMatchObject({ status: 'synced', version: '0.37.2' });
    expect(fs.existsSync(path.join(dir, 'server.json'))).toBe(false);
  });

  test('already up to date is a no-op', () => {
    const before = git('rev-parse', 'HEAD');
    expect(run()).toMatchObject({ status: 'up-to-date' });
    expect(git('rev-parse', 'HEAD')).toBe(before);
  });

  test('refuses a dirty tree before touching anything', () => {
    bothBumpTo0371();
    write('src.txt', 'uncommitted\n');
    const before = git('rev-parse', 'HEAD');
    expect(() => run()).toThrow(/uncommitted/);
    expect(git('rev-parse', 'HEAD')).toBe(before);
    expect(read('src.txt')).toBe('uncommitted\n');
  });

  test('refuses to run on the base branch', () => {
    git('checkout', '-q', 'main');
    expect(() => run()).toThrow(/branch/);
  });

  test('main() exits 1 when a real conflict leaves the merge open', () => {
    write('src.txt', 'mine\n');
    commit('mine src');
    landOnMain(() => write('src.txt', 'landed\n'));
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      expect(main(['--base', 'main', '--no-fetch'], { npm, ...quiet })).toBe(1);
    } finally {
      process.chdir(cwd);
    }
  });

  test('main() maps outcomes to exit codes', () => {
    bothBumpTo0371();
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      expect(main(['--base', 'main', '--no-fetch'], { npm, ...quiet })).toBe(0);
      expect(main(['--nonsense'], { npm, ...quiet })).toBe(2);
    } finally {
      process.chdir(cwd);
    }
  });
});
