/**
 * The desktop Live view route (issue #182, `docs/SPEC.md` §10.6).
 *
 * The route names the application whose page streams, `?applicationId=…`. The engine's `/api/v1/live` socket sends
 * frames only while this page is mounted, and the person can take the wheel from there.
 */

import { useSearchParams } from "react-router";

import { useLiveView } from "./live-view.ts";
import { LiveViewSurface } from "./live-view-surface.tsx";

/**
 * The Live view page.
 * @returns The Live view for the application named in the query string, or a plain note when none is named.
 */
export function LivePage() {
  const [params] = useSearchParams();
  const named = params.get("applicationId");
  const applicationId = named === null || named === "" ? null : named;
  const live = useLiveView({ applicationId });

  return (
    <LiveViewSurface
      applicationId={applicationId}
      onFrameClick={(point) => {
        live.sendClick(point);
      }}
      onHandBack={() => {
        live.handBack();
      }}
      onSendText={(text) => {
        live.sendText(text);
      }}
      onTakeOver={() => {
        live.takeOver();
      }}
      state={live.state}
    />
  );
}
