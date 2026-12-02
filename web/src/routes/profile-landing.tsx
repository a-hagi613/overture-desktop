import { Navigate } from "react-router";

import { ProfileHub } from "../components/profile-pages/profile-hub.tsx";
import { useMediaQuery } from "../lib/media-query.ts";

/**
 * `/profile`: on the desktop it opens Resume & Cover Letter, as Overture does; on a narrow screen it shows the
 * profile hub.
 * @returns The profile hub, or a redirect to `/profile/resume` on the desktop.
 */
export function ProfileLandingRoute() {
  const desktop = useMediaQuery("(min-width: 768px)");

  if (desktop) {
    return <Navigate replace to="/profile/resume" />;
  }

  return <ProfileHub />;
}
