import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import type { LiveClientMessage } from "@overture/shared";

import { reviewCopy } from "../../lib/review-copy.ts";
import { openLiveSocket } from "../../lib/live-socket.ts";
import { liveViewPoint } from "../../lib/live-view-point.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";

/** The viewport the apply browser reserves; the actual frame size comes from the image itself. */
const VIEWPORT = { height: 900, width: 1280 };

/** The application whose page is streaming. */
export interface LiveViewPanelProps {
  applicationId: string;
}

/**
 * The Live view (`docs/SPEC.md` §10.6). Frames stream only while this panel is mounted. The user can take the
 * wheel from the executor, click and type into the page, then hand it back; the executor waits while the session
 * is the user's.
 * @param props The application whose page is streaming.
 * @param props.applicationId The application id.
 * @returns The panel.
 */
export function LiveViewPanel({ applicationId }: LiveViewPanelProps) {
  const [frame, setFrame] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [takenOver, setTakenOver] = useState(false);
  const [text, setText] = useState("");
  const socket = useRef<ReturnType<typeof openLiveSocket> | null>(null);
  const frameImage = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const opened = openLiveSocket((message) => {
      if (message.type === "frame") {
        setFrame(message.jpeg);
        setEnded(false);
      }

      if (message.type === "take-over") {
        setTakenOver(true);
      }

      if (message.type === "hand-back") {
        setTakenOver(false);
      }

      if (message.type === "ended") {
        setEnded(true);
        setTakenOver(false);
      }
    });

    socket.current = opened;

    return () => {
      socket.current = null;
      opened.close();
    };
  }, []);

  const send = (message: LiveClientMessage): void => {
    socket.current?.send(message);
  };

  const clickFrame = (event: MouseEvent<HTMLButtonElement>): void => {
    if (!takenOver) {
      return;
    }

    const image = frameImage.current;

    if (image === null || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      // Without the frame's own size the click cannot be placed truthfully; never guess during a live submit.
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();

    const point = liveViewPoint({
      boxHeight: bounds.height,
      boxWidth: bounds.width,
      clickX: event.clientX,
      clickY: event.clientY,
      left: bounds.left,
      pageHeight: image.naturalHeight,
      pageWidth: image.naturalWidth,
      top: bounds.top,
    });

    if (point === null) {
      return;
    }

    send({
      event: { action: "click", button: "left", type: "pointer", ...point },
      type: "input",
    });
  };

  const sendText = (): void => {
    if (!takenOver || text === "") {
      return;
    }

    send({ event: { text, type: "text" }, type: "input" });
    setText("");
  };

  const renderControls = (): ReactNode => {
    if (frame === null) {
      return null;
    }

    if (takenOver) {
      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {reviewCopy.live.holding}
          </p>
          <div className="flex gap-2">
            <input
              aria-label={reviewCopy.live.typeLabel}
              autoComplete="off"
              className="min-h-9 flex-1 rounded-md border border-input bg-card px-3 text-sm"
              name="live-view-text"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  sendText();
                }
              }}
              placeholder={reviewCopy.live.typePlaceholder}
              spellCheck={false}
              value={text}
            />
            <Button onClick={sendText} size="sm" variant="secondary">
              {reviewCopy.live.sendText}
            </Button>
          </div>
          <Button
            onClick={() => {
              send({ applicationId, type: "hand-back" });
              setTakenOver(false);
            }}
            size="sm"
          >
            {reviewCopy.live.handBack}
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{reviewCopy.live.hint}</p>
        <Button
          onClick={() => {
            send({ applicationId, type: "take-over" });
          }}
          size="sm"
          variant="secondary"
        >
          {reviewCopy.live.takeOver}
        </Button>
      </div>
    );
  };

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
        <button
          aria-label={reviewCopy.live.clickLabel}
          className="block w-full cursor-crosshair border-0 bg-transparent p-0 focus-visible:ring-2 focus-visible:ring-foreground focus-visible:outline-none"
          disabled={!takenOver}
          onClick={clickFrame}
          type="button"
        >
          <img
            alt={reviewCopy.live.heading}
            className="max-h-[420px] w-full rounded-md border border-border object-contain"
            data-testid="live-frame"
            height={VIEWPORT.height}
            ref={frameImage}
            src={`data:image/jpeg;base64,${frame}`}
            width={VIEWPORT.width}
          />
        </button>
      )}
      {renderControls()}
    </Card>
  );
}
