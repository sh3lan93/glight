'use strict';

// The content file a guide topic is emitted from, for tests (#555). Built on
// the emitter's own resolver, guideSourceFile(), so which file a topic is read
// from is decided in one place. Since 3.0 a topic has one `<topic>.md` (#552).
//
// guideSource(topic) returns { name, file, text, emit() }:
//   name    the file's base name (`execute.md`)
//   file    its absolute path
//   text    the raw template, placeholders unfilled
//   emit()  emitGuide(topic) — the interpolated guide

const fs = require('fs');
const path = require('path');

const { emitGuide, guideSourceFile } = require('../../src/guide/emitter');

function guideSource(topic) {
  const file = guideSourceFile(topic);
  return {
    name: path.basename(file),
    file,
    text: fs.readFileSync(file, 'utf8'),
    emit: () => emitGuide(topic),
  };
}

module.exports = { guideSource };
