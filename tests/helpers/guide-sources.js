'use strict';

// The content files a guide topic is emitted from, for tests (#555). Built on
// the emitter's own resolver, guideSourceFiles(), so which file a topic is
// read from is decided in one place. Since 3.0 that is one `<topic>.md`
// (#552).
//
// Each source is { name, file, text, emit() }:
//   name    the file's base name (`execute.md`)
//   file    its absolute path
//   text    the raw template, placeholders unfilled
//   emit()  emitGuide(topic) — the interpolated guide

const fs = require('fs');
const path = require('path');

const { emitGuide, guideSourceFiles } = require('../../src/guide/emitter');

function guideSources(topic) {
  return guideSourceFiles(topic).map(({ file }) => ({
    name: path.basename(file),
    file,
    text: fs.readFileSync(file, 'utf8'),
    emit: () => emitGuide(topic),
  }));
}

module.exports = { guideSources };
