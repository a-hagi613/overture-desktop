import { Navigate } from "react-router";

/**
 * `/profile/details` is Overture's Saved answers page under another name, so the old path opens it.
 * @returns A redirect to `/profile/answers`.
 */
export function ProfileDetailsRoute() {
  return <Navigate replace to="/profile/answers" />;
}
