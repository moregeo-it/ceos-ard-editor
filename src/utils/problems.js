/** Errors first, then warnings, each in the order the check reported them. */
export function sortProblems(problems = []) {
  return [
    ...problems.filter((problem) => problem.severity === 'error'),
    ...problems.filter((problem) => problem.severity !== 'error'),
  ];
}

export function countProblems(problems = []) {
  const errors = problems.filter((problem) => problem.severity === 'error').length;
  return { errors, warnings: problems.length - errors };
}

/** The editor path of a problem's file (with a leading `/`), or null. */
export function problemPath(problem) {
  return problem.file ? `/${problem.file.replace(/^\//, '')}` : null;
}

/** Where a problem is, as shown to users, e.g. `pfs/SR/document.yaml:3:1` or `PFS SR`. */
export function problemLocation(problem, pfsLabel = 'PFS') {
  if (problem.file) {
    return [problem.file.replace(/^\//, ''), problem.line, problem.line && problem.column]
      .filter(Boolean)
      .join(':');
  }
  if (problem.pfs) {
    return `${pfsLabel} ${problem.pfs}`;
  }
  return '';
}

/** Whether two selections contain the same items, in any order. */
export function sameSelection(a = [], b = []) {
  if (a.length !== b.length) {
    return false;
  }
  const sorted = [...b].sort();
  return [...a].sort().every((item, i) => item === sorted[i]);
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/**
 * The offset of a 1-based line and column in a CodeMirror document, clamped to it, and the end of
 * the range to mark: up to the end of the line.
 */
export function documentRange(doc, line, column) {
  const docLine = doc.line(clamp(Math.trunc(line) || 1, 1, doc.lines));
  const offset = clamp(Math.trunc(column) || 1, 1, docLine.length + 1) - 1;
  return { from: docLine.from + offset, to: docLine.to };
}

/** A CodeMirror diagnostic of a problem of the document's file; without a line, on the first. */
export function toDiagnostic(problem, doc, source = 'Build') {
  const { from, to } = documentRange(doc, problem.line, problem.column);
  return {
    from,
    to,
    severity: problem.severity === 'error' ? 'error' : 'warning',
    source,
    message: problem.message,
  };
}
