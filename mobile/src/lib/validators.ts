/** Client-side mirrors of the backend's account rules (server stays the authority). */

/** Backend `passwordRule`: 10-128 characters, at least one letter and one digit. */
export function passwordProblem(pw: string): string | undefined {
  if (pw.length < 10) return 'Password must be at least 10 characters';
  if (pw.length > 128) return 'Password must be at most 128 characters';
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain letters and digits';
  return undefined;
}

/** Normalises a user-typed API address: adds http(s) scheme if missing and the /api/v1 suffix when it is just a host. */
export function normalizeServerUrl(input: string): string {
  let u = input.trim().replace(/\/+$/, '');
  if (!u) return u;
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (!/\/api\/v\d+$/.test(u)) u = `${u}/api/v1`;
  return u;
}
