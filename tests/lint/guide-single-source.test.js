'use strict';

// Each guide topic is emitted from one `<topic>.md` (#555); 3.0 removed the
// workspace modes that once chose between `<topic>.aware.md` and
// `<topic>.agnostic.md` (#552). A variant file left in the content directory
// would ship in the package without any guard reading it, so it is refused
// here rather than on every emit.

const fs = require('fs');
const path = require('path');

const { TOPICS, guideSourceFile } = require('../../src/guide/emitter');

const CONTENT_DIR = path.resolve(__dirname, '../../src/guide/content');
const RETIRED_VARIANT = /\.(aware|agnostic)\.md$/;

describe('guide content has one source per topic', () => {
  test('there are topics (the guard is not vacuous)', () => {
    expect(Object.keys(TOPICS).length).toBeGreaterThan(0);
  });

  test.each(Object.keys(TOPICS))('%s is emitted from <topic>.md in the content directory', (topic) => {
    const file = guideSourceFile(topic);
    expect(file).toBe(path.join(CONTENT_DIR, `${topic}.md`));
    expect(fs.existsSync(file)).toBe(true);
  });

  test('no retired .aware.md or .agnostic.md variant is left', () => {
    const leftovers = fs.readdirSync(CONTENT_DIR).filter((name) => RETIRED_VARIANT.test(name));
    expect(leftovers).toEqual([]);
  });
});
