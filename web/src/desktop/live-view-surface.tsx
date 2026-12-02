/**
 * The desktop Live view's markup (issue #182, `docs/SPEC.md` §10.6).
 *
 * It is the old desktop panel (`git show 493a56a:web/src/components/live-view/live-view-panel.tsx`) composed from
 * copied Overture primitives: `PageHeader`, `Card` + `PanelHeader`, `Badge`, `Button` and `Input`. Frames come from
 * the engine's `/api/v1/live` socket (`web/src/lib/live-socket.ts`); a click is mapped to the page's own pixels by
 * `web/src/lib/live-view-point.ts` and never guessed when the frame's size is unknown.
 */

import { useRef, useState } from "react";
import type { MouseEvent } from "react";

import { PageHeader } from "../components/page-header.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody } from "../components/ui/ds.ts";
import { Input } from "../components/ui/input.tsx";
import { PanelHeader } from "../components/ui/panel-header.tsx";
import type { PagePoint } from "../lib/live-view-point.ts";
import { liveViewPoint } from "../lib/live-view-point.ts";
import { liveCopy } from "./copy.ts";
import type { LiveViewState } from "./live-view-state.ts";

/** The viewport the apply browser reserves; the frame's real size is read from the image itself. */
const VIEWPORT = { height: 900, width: 1280 };

function statusBadge(state: LiveViewState) {
  if (state.ended) {
    return <Badge variant="need">{liveCopy.statusEnded}</Badge>;
  }

  if (state.takenOver) {
    return <Badge variant="signal">{liveCopy.statusTakenOver}</Badge>;
  }

  if (state.frame === null) {
    return null;
  }

  return <Badge variant="ok">{liveCopy.statusLive}</Badge>;
}

/**
 * The Live view once the socket has reported something.
 * @param props The application, the socket state and the person's actions.
 * @param props.applicationId The application whose page streams, or null when the route has none.
 * @param props.state The frames and wheel state the socket reported.
 * @param props.onFrameClick Sends one mapped click to the page.
 * @param props.onHandBack Hands the wheel back to the engine.
 * @param props.onSendText Sends text the person typed.
 * @param props.onTakeOver Asks the engine for the wheel.
 * @returns The composed Live view.
 */
export function LiveViewSurface({
  applicationId,
  state,
  onFrameClick,
  onHandBack,
  onSendText,
  onTakeOver,
}: {
  applicationId: string | null;
  state: LiveViewState;
  onFrameClick: (point: PagePoint) => void;
  onHandBack: () => void;
  onSendText: (text: string) => void;
  onTakeOver: () => void;
}) {
  const image = useRef<HTMLImageElement | null>(null);
  const [text, setText] = useState("");

  const clickFrame = (event: MouseEvent<HTMLButtonElement>): void => {
    if (!state.takenOver) {
      return;
    }

    const frame = image.current;

    if (frame === null || frame.naturalWidth <= 0 || frame.naturalHeight <= 0) {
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
      pageHeight: frame.naturalHeight,
      pageWidth: frame.naturalWidth,
      top: bounds.top,
    });

    if (point !== null) {
      onFrameClick(point);
    }
  };

  const sendText = (): void => {
    if (!state.takenOver || text === "") {
      return;
    }

    onSendText(text);
    setText("");
  };

  const renderFrame = () => {
    if (state.frame === null) {
      return (
        <output className={`${dsBody} block`}>
          {state.ended ? liveCopy.offline : liveCopy.waiting}
        </output>
      );
    }

    return (
      <Button
        ariaLabel={liveCopy.clickLabel}
        className="h-auto w-full p-0"
        disabled={!state.takenOver}
        onClick={clickFrame}
        variant="ghost"
      >
        <img
          alt={liveCopy.heading}
          className="max-h-96 w-full rounded-md border border-border object-contain"
          data-testid="live-frame"
          height={VIEWPORT.height}
          ref={image}
          src={`data:image/jpeg;base64,${state.frame}`}
          width={VIEWPORT.width}
        />
      </Button>
    );
  };

  const renderControls = () => {
    if (applicationId === null) {
      return null;
    }

    if (state.ended) {
      // Without a frame the waiting note already says the page is closed.
      return state.frame === null ? null : (
        <output className={`${dsBody} block`}>{liveCopy.offline}</output>
      );
    }

    if (state.takenOver) {
      return (
        <div className="space-y-2">
          <p className={dsBody}>{liveCopy.holding}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ariaLabel={liveCopy.typeLabel}
              autoComplete="off"
              className="w-auto flex-1"
              name="live-view-text"
              onChange={(event) => {
                setText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  sendText();
                }
              }}
              placeholder={liveCopy.typePlaceholder}
              value={text}
            />
            <Button onClick={sendText} size="sm" variant="secondary">
              {liveCopy.sendText}
            </Button>
          </div>
          <Button onClick={onHandBack} size="sm">
            {liveCopy.handBack}
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-2">
        <p className={dsBody}>{liveCopy.hint}</p>
        <Button onClick={onTakeOver} size="sm" variant="secondary">
          {liveCopy.takeOver}
        </Button>
      </div>
    );
  };

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader lead={liveCopy.lead} titleNode={liveCopy.heading} />

      <Card ariaLabelledBy="live-view" className="mt-3 overflow-hidden">
        <PanelHeader
          badge={statusBadge(state)}
          subtitle={liveCopy.hint}
          title={liveCopy.heading}
          titleId="live-view"
        />
        <div className="space-y-3 px-4 py-4 sm:px-5">
          {applicationId === null ? (
            <p className={dsBody}>{liveCopy.noApplication}</p>
          ) : (
            <>
              {renderFrame()}
              {renderControls()}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
