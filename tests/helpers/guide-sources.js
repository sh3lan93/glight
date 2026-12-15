'use strict';

// The content files a guide topic is emitted from, for tests (#555). Built on
// the emitter's own resolver, guideSourceFiles(), so whether a topic is one
// `<topic>.md` or the aware/agnostic pair is decided in one place: a test that
// loops over guideSources(topic) keeps working when a topic's two variant
// files are replaced by a single file.
//
// Each source is { name, file, variant, mode, text, emit() }:
//   name    the file's base name (`execute.agnostic.md`, `execute.md`)
//   file    its absolute path
//   variant 'single' | 'aware' | 'agnostic'
//   mode    the mode that emits it ('platform-aware' for aware; a single file
//           is emitted in every mode, and is held to the agnostic standard)
//   text    the raw template, placeholders unfilled
//   emit()  emitGuide(topic, { mode }) — the interpolated guide

const fs = require('fs');
const path = require('path');

const { emitGuide, guideSourceFiles } = require('../../src/guide/emitter');

const MODE_OF = {
  single: 'platform-agnostic',
  aware: 'platform-aware',
  agnostic: 'platform-agnostic',
};

function guideSources(topic) {
  return guideSourceFiles(topic).map(({ variant, file }) => {
    const mode = MODE_OF[variant];
    return {
      name: path.basename(file),
      file,
      variant,
      mode,
      text: fs.readFileSync(file, 'utf8'),
      emit: () => emitGuide(topic, { mode }),
    };
  });
}

module.exports = { guideSources };
