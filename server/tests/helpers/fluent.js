/** A Mongoose-style chainable query stub: every builder method returns itself; awaiting or .lean() yields `value`. */
export function fluent(value) {
  const q = {};
  for (const m of ['select', 'sort', 'skip', 'limit', 'populate']) q[m] = () => q;
  q.lean = async () => value;
  q.then = (res, rej) => Promise.resolve(value).then(res, rej);
  return q;
}
