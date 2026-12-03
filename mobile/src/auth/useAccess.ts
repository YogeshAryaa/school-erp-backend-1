import { useAuth } from './AuthContext';

/** Permission helpers for the signed-in user. The server is the authority: hide what the user cannot do, but still handle 403. */
export function useAccess() {
  const { access } = useAuth();
  return access;
}
