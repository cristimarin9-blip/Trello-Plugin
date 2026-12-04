// Text differences for the description history: line by line first, then word by word
// inside changed lines, so a small edit to a long description shows as a few marked words.

/** Longest-common-subsequence diff of two arrays. Returns [{ op: 'eq'|'del'|'add', value }]. */
export function diffArrays(a, b) {
  const n = a.length;
  const m = b.length;
  // Trim the common start and end first: descriptions usually change in one place.
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start += 1;
  let endA = n;
  let endB = m;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const rows = A.length + 1;
  const cols = B.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = A.length - 1; i >= 0; i -= 1) {
    for (let j = B.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] = A[i] === B[j] ? table[(i + 1) * cols + j + 1] + 1 : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }
  const out = a.slice(0, start).map((value) => ({ op: 'eq', value }));
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push({ op: 'eq', value: A[i] }); i += 1; j += 1; }
    else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) { out.push({ op: 'del', value: A[i] }); i += 1; }
    else { out.push({ op: 'add', value: B[j] }); j += 1; }
  }
  while (i < A.length) { out.push({ op: 'del', value: A[i] }); i += 1; }
  while (j < B.length) { out.push({ op: 'add', value: B[j] }); j += 1; }
  for (const value of a.slice(endA)) out.push({ op: 'eq', value });
  return out;
}

const words = (text) => text.match(/\s+|[^\s]+/g) || [];

/**
 * Lines of a description diff: [{ type: 'eq'|'change', parts?: [{ op, text }], text? }].
 * A run of removed and added lines becomes one 'change' line with word-level parts.
 */
export function diffText(before, after) {
  const ops = diffArrays(String(before || '').split('\n'), String(after || '').split('\n'));
  const lines = [];
  for (let k = 0; k < ops.length;) {
    if (ops[k].op === 'eq') { lines.push({ type: 'eq', text: ops[k].value }); k += 1; continue; }
    const del = [];
    const add = [];
    while (k < ops.length && ops[k].op !== 'eq') { (ops[k].op === 'del' ? del : add).push(ops[k].value); k += 1; }
    const parts = diffArrays(words(del.join('\n')), words(add.join('\n'))).map((p) => ({ op: p.op, text: p.value }));
    // Join neighbouring parts of the same kind so the marks read as phrases.
    const merged = [];
    for (const p of parts) {
      const last = merged[merged.length - 1];
      if (last && last.op === p.op) last.text += p.text; else merged.push({ ...p });
    }
    lines.push({ type: 'change', parts: merged });
  }
  return lines;
}

/** Words added and removed, for a one-line summary. */
export function diffStats(lines) {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type !== 'change') continue;
    for (const p of l.parts) {
      const n = (p.text.match(/[^\s]+/g) || []).length;
      if (p.op === 'add') added += n;
      if (p.op === 'del') removed += n;
    }
  }
  return { added, removed };
}

/**
 * Description versions from Trello "updateCard:desc" actions (any order) and the current
 * description. Each version: { id, at, who, before, after }, newest first. The text after
 * a save is taken from the next newer save's "before" (or the current description), so it
 * is right even when Trello leaves the new text out of the action.
 */
export function descriptionVersions(actions, currentDesc) {
  const list = (actions || []).filter((a) => a && a.data && a.data.old && 'desc' in a.data.old)
    .sort((x, y) => new Date(y.date) - new Date(x.date));
  let after = String(currentDesc ?? '');
  return list.map((a) => {
    const before = String(a.data.old.desc ?? '');
    const version = { id: a.id, at: new Date(a.date).getTime(), who: (a.memberCreator && a.memberCreator.fullName) || 'Someone', before, after };
    after = before;
    return version;
  });
}
