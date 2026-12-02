import { Navigate, useParams } from "react-router";

/**
 * `/applications/:id` is a deep link into the Tracker: it opens the application's sheet on the board
 * (`/board?application=<id>`).
 * @returns A redirect to the board with the sheet open.
 */
export function ApplicationDetailRoute() {
  const { id } = useParams();

  return (
    <Navigate
      replace
      to={`/board?application=${encodeURIComponent(id ?? "")}`}
    />
  );
}
