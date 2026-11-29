// Word-level diff between her text and the corrected text (for colouring what changed).
const norm = (w) => w.toLowerCase().replace(/[^a-z0-9']/g, '');

export function wordDiff(a, b) {
  const A = String(a || '').split(/\s+/).filter(Boolean);
  const B = String(b || '').split(/\s+/).filter(Boolean);
  const n = A.length;
  const m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i][j] = norm(A[i]) === norm(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const mine = []; // her words: { w, del }
  const fixed = []; // corrected words: { w, ins }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (norm(A[i]) === norm(B[j])) {
      mine.push({ w: A[i] });
      fixed.push({ w: B[j], ins: A[i] !== B[j] && norm(A[i]) !== norm(B[j]) });
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) mine.push({ w: A[i++], del: true });
    else fixed.push({ w: B[j++], ins: true });
  }
  while (i < n) mine.push({ w: A[i++], del: true });
  while (j < m) fixed.push({ w: B[j++], ins: true });
  return { mine, fixed, changed: mine.some((x) => x.del) || fixed.some((x) => x.ins) };
}

// Last sentence of a text (what she reads aloud after adding it).
export function lastSentence(text) {
  const parts = String(text || '').trim().match(/[^.!?]+[.!?]*/g) || [];
  return (parts.at(-1) || '').trim();
}
