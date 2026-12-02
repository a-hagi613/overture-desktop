import { useEffect, useState } from "react";

import { reviewCopy } from "../../lib/review-copy.ts";
import { openLiveSocket } from "../../lib/live-socket.ts";
import { Card } from "../ui/card.tsx";

/**
 * View-only Live view (`docs/SPEC.md` §10.6). The socket opens only while this panel is mounted, so nothing streams
 * when the panel is closed. Take-over controls arrive in P9.
 * @returns The panel.
 */
export function LiveViewPanel() {
  const [frame, setFrame] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const socket = openLiveSocket((message) => {
      if (message.type === "frame") {
        setFrame(message.jpeg);
        setEnded(false);
      }

      if (message.type === "ended") {
        setEnded(true);
      }
    });

    return () => socket.close();
  }, []);

  return (
    <Card
      ariaLabelledBy="live-view-title"
      className="space-y-3 p-4"
      testId="live-view"
    >
      <h2 className="text-sm font-medium" id="live-view-title">
        {reviewCopy.live.heading}
      </h2>
      {frame === null ? (
        <p className="text-sm text-muted-foreground">
          {ended ? reviewCopy.live.offline : reviewCopy.live.waiting}
        </p>
      ) : (
        <img
          alt={reviewCopy.live.heading}
          className="w-full rounded-md border border-border"
          data-testid="live-frame"
          src={`data:image/jpeg;base64,${frame}`}
        />
      )}
      <p className="text-xs text-muted-foreground">
        {reviewCopy.live.viewOnly}
      </p>
    </Card>
  );
}
