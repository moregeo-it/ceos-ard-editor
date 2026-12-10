import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Text } from '@codemirror/state';
import {
  countProblems,
  documentRange,
  problemLocation,
  problemPath,
  sameSelection,
  sortProblems,
  toDiagnostic,
} from '../../src/utils/problems.js';

// Lines start at 0, 6 and 7; the second one is empty
const doc = Text.of(['title', '', 'id: SR']);

const error = { severity: 'error', message: 'Unknown PFS' };
const warning = { severity: 'warning', message: 'Deprecated' };

test('sorts errors before warnings and keeps their order', () => {
  const second = { ...error, message: 'Second' };
  assert.deepEqual(sortProblems([warning, error, second]), [error, second, warning]);
  assert.deepEqual(sortProblems(undefined), []);
});

test('counts errors and warnings', () => {
  assert.deepEqual(countProblems([warning, error, warning]), { errors: 1, warnings: 2 });
  assert.deepEqual(countProblems(undefined), { errors: 0, warnings: 0 });
});

test('turns the file into an editor path', () => {
  assert.equal(problemPath({ file: 'pfs/SR/document.yaml' }), '/pfs/SR/document.yaml');
  assert.equal(problemPath({ pfs: 'SR' }), null);
});

test('describes the location', () => {
  assert.equal(problemLocation({ file: 'a.yaml', line: 3, column: 2 }), 'a.yaml:3:2');
  assert.equal(problemLocation({ file: 'a.yaml', line: 3 }), 'a.yaml:3');
  assert.equal(problemLocation({ file: 'a.yaml', column: 2 }), 'a.yaml');
  assert.equal(problemLocation({ pfs: 'SR' }, 'PFS'), 'PFS SR');
  assert.equal(problemLocation({}), '');
});

test('compares selections in any order', () => {
  assert.ok(sameSelection(['SR', 'ST'], ['ST', 'SR']));
  assert.ok(!sameSelection(['SR'], ['SR', 'ST']));
  assert.ok(!sameSelection(['SR'], ['ST']));
  assert.ok(!sameSelection(undefined, ['SR']));
});

test('maps line and column to the document', () => {
  assert.deepEqual(documentRange(doc, 3, 5), { from: 11, to: 13 });
  assert.deepEqual(documentRange(doc, 1, undefined), { from: 0, to: 5 });
  assert.deepEqual(documentRange(doc, 2, 1), { from: 6, to: 6 });
});

test('clamps line and column to the document', () => {
  assert.deepEqual(documentRange(doc, 99, 1), { from: 7, to: 13 });
  assert.deepEqual(documentRange(doc, 0, 1), { from: 0, to: 5 });
  assert.deepEqual(documentRange(doc, 1, 99), { from: 5, to: 5 });
  assert.deepEqual(documentRange(doc, 2, 4), { from: 6, to: 6 });
});

test('turns a problem into a diagnostic', () => {
  assert.deepEqual(toDiagnostic({ ...error, file: 'a.yaml', line: 3, column: 1 }, doc), {
    from: 7,
    to: 13,
    severity: 'error',
    source: 'Build',
    message: 'Unknown PFS',
  });
  assert.equal(toDiagnostic({ ...warning, file: 'a.yaml', line: 1 }, doc).severity, 'warning');
});

test('puts a problem without a line on the first line', () => {
  const diagnostic = toDiagnostic({ ...error, file: 'a.yaml' }, doc);
  assert.equal(diagnostic.from, 0);
  assert.equal(diagnostic.to, 5);
});
