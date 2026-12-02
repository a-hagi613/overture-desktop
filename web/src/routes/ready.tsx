import { useQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";

import { PageHeader } from "../components/page-header.tsx";
import { ReadyConfirmDialog } from "../components/ready-confirm-dialog.tsx";
import type { ReadyConfirmTarget } from "../components/ready-confirm-dialog.tsx";
import { ReadyInspectDrawer } from "../components/ready-inspect-drawer.tsx";
import type { ReadyDrawerCard } from "../components/ready-inspect-drawer.tsx";
import { ReadyStatus } from "../components/ready-status.tsx";
import { ReadyTable } from "../components/ready-table.tsx";
import type { ReadyRowCard } from "../components/ready-table-row.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody, dsCardTitle } from "../components/ui/ds.ts";
import { MetricStrip } from "../components/ui/metric-strip.tsx";
import type { MetricStripItem } from "../components/ui/metric-strip.tsx";
import {
  cardAnswers,
  getApplication,
  getToday,
  listApplications,
  rejectApplication,
} from "../lib/p7-api.ts";
import type { ReviewAnswer } from "../lib/review-card.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import {
  applicationKeys,
  isStaleApproval,
  useApprove,
  useEditAnswers,
  useReadyQueue,
  useReject,
} from "../lib/review-queries.ts";
import { readySections } from "../lib/ready-view.ts";

const copy = reviewCopy.ready;

/** How long a skip waits before it is sent, so Undo can take it back (Overture uses the same window). */
const SKIP_DELAY_MS = 5000;

/** The reason the engine records for a skip from Ready. */
const SKIP_REASON = "Skipped from Ready";

function drawerCardFor(row: ReadyRowCard): ReadyDrawerCard {
  return {
    answers: row.detail === null ? [] : cardAnswers(row.detail),
    approvable: row.sections?.emptyRequired === 0,
    sections: row.sections,
    summary: row.summary,
  };
}

/**
 * The Ready screen: every application waiting for the person's approval, as Overture's approval table (Overture
 * `src/web/routes/ready.tsx`, `0f52307d`). Nothing is sent until the person approves it in the confirmation; the
 * answers are the engine's, never invented here (`docs/SPEC.md` §2, §9).
 * @returns The Ready screen.
 */
export function ReadyRoute() {
  const queryClient = useQueryClient();
  const ready = useReadyQueue();

  const approvedQuery = useQuery({
    queryKey: applicationKeys.list("approved"),
    queryFn: async () => listApplications("approved"),
  });

  const today = useQuery({ queryKey: ["today"], queryFn: getToday });
  const approve = useApprove();
  const editAnswers = useEditAnswers();
  const reject = useReject();

  const headingRef = useRef<HTMLHeadingElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const inspectedId = searchParams.get("application");

  const [confirmTarget, setConfirmTarget] = useState<ReadyConfirmTarget | null>(
    null,
  );

  const [editing, setEditing] = useState<{
    applicationId: string;
    fieldId: string;
  } | null>(null);

  const [draft, setDraft] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [removedIds, setRemovedIds] = useState<readonly string[]>([]);

  const skipTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const summaries = ready.data ?? [];

  const detailQueries = useQueries({
    queries: summaries.map((summary) => ({
      queryKey: applicationKeys.detail(summary.id),
      queryFn: async () => getApplication(summary.id),
    })),
  });

  const labels = { coverLetter: copy.coverLetterLabel, whyUs: copy.whyUsLabel };

  const rows: ReadyRowCard[] = summaries
    .map((summary, index) => {
      const detail = detailQueries[index]?.data ?? null;

      return {
        detail,
        sections: detail === null ? null : readySections(detail, labels),
        summary,
      };
    })
    .filter((row) => !removedIds.includes(row.summary.id));

  const inspectedIndex =
    inspectedId === null
      ? -1
      : rows.findIndex((row) => row.summary.id === inspectedId);

  const inspectedRow =
    inspectedIndex >= 0 ? (rows.at(inspectedIndex) ?? null) : null;

  const activeRow = inspectedRow ?? rows.at(0) ?? null;

  const setInspectedId = (id: string | null) => {
    const next = new URLSearchParams(searchParams);

    if (id === null) {
      next.delete("application");
    } else {
      next.set("application", id);
    }

    setSearchParams(next, { replace: true });
  };

  const inspectRow = (row: ReadyRowCard) => {
    setInspectedId(row.summary.id);
    setExpanded(false);
    setEditing(null);
  };

  const stepDrawer = (delta: number) => {
    if (rows.length <= 1 || inspectedIndex < 0) {
      return;
    }

    const next = rows.at((inspectedIndex + delta + rows.length) % rows.length);

    if (next !== undefined) {
      inspectRow(next);
    }
  };

  // Skip hides the row at once and sends the reject after SKIP_DELAY_MS; Undo cancels the send (Overture's withdraw window).
  const restoreRow = (id: string) => {
    setRemovedIds((current) => current.filter((removed) => removed !== id));
  };

  const skipRow = (row: ReadyRowCard) => {
    const { company, id } = row.summary;

    const existing = skipTimers.current.get(id);

    if (existing !== undefined) {
      globalThis.clearTimeout(existing);
    }

    if (inspectedId === id) {
      setInspectedId(null);
    }

    setRemovedIds((current) =>
      current.includes(id) ? current : [...current, id],
    );

    const timer = globalThis.setTimeout(() => {
      skipTimers.current.delete(id);

      reject.mutate(
        { id, reason: SKIP_REASON },
        {
          onError: () => {
            restoreRow(id);
            toast.error(copy.toast.failed);
          },
        },
      );
    }, SKIP_DELAY_MS);

    skipTimers.current.set(id, timer);

    toast.success(copy.toast.skippedCompany(company), {
      action: {
        label: copy.undo,
        onClick: () => {
          const pending = skipTimers.current.get(id);

          if (pending !== undefined) {
            globalThis.clearTimeout(pending);
            skipTimers.current.delete(id);
          }

          restoreRow(id);
        },
      },
    });
  };

  // Leaving the screen sends the skips still inside their Undo window, as Overture does.
  useEffect(() => {
    const timers = skipTimers.current;

    return () => {
      for (const [id, timer] of timers) {
        globalThis.clearTimeout(timer);
        void (async () => {
          try {
            await rejectApplication(id, SKIP_REASON);
          } catch {
            // The screen is gone; there is nothing to show.
          }
        })();
      }

      timers.clear();
    };
  }, []);

  const requestApprove = (row: ReadyRowCard) => {
    if (
      row.detail === null ||
      row.sections === null ||
      row.sections.emptyRequired > 0
    ) {
      return;
    }

    setConfirmTarget({
      company: row.summary.company,
      id: row.summary.id,
      title: row.summary.title,
    });
  };

  const requestEdit = (row: ReadyRowCard) => {
    if (row.detail === null) {
      return;
    }

    const answers = cardAnswers(row.detail).filter(
      (answer) => answer.fieldType !== "file",
    );

    const target =
      answers.find((answer) => answer.source === "writing") ??
      answers.at(0) ??
      null;

    if (target === null) {
      return;
    }

    setInspectedId(row.summary.id);
    setEditing({ applicationId: row.summary.id, fieldId: target.fieldId });
    setDraft(target.value);
  };

  const executeConfirm = () => {
    if (confirmTarget === null) {
      return;
    }

    const row = rows.find(
      (candidate) => candidate.summary.id === confirmTarget.id,
    );

    const detail = row?.detail ?? null;

    setConfirmTarget(null);

    if (detail === null) {
      toast.error(copy.toast.failed);

      return;
    }

    if (inspectedId === confirmTarget.id) {
      setInspectedId(null);
    }

    approve.mutate(detail, {
      onError: (error) => {
        toast.error(
          isStaleApproval(error) ? copy.toast.planChanged : copy.toast.failed,
        );
      },
      onSuccess: () => {
        toast.success(copy.toast.sentTo(confirmTarget.company));
        void queryClient.invalidateQueries({ queryKey: ["today"] });
      },
    });
  };

  const saveAnswer = (answer: ReviewAnswer) => {
    if (editing === null) {
      return;
    }

    editAnswers.mutate(
      {
        edits: [{ fieldId: answer.fieldId, remember: false, value: draft }],
        id: editing.applicationId,
      },
      {
        onError: () => {
          toast.error(copy.toast.failed);
        },
        onSuccess: () => {
          setEditing(null);
          toast.success(copy.toast.saved);
        },
      },
    );
  };

  const busy = approve.isPending || editAnswers.isPending;

  // The shortcut handler reads the latest state on every key press, so it never acts on a stale card.
  const handleShortcut = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }

    const { target } = event;

    if (
      target instanceof HTMLElement &&
      target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
      ) !== null
    ) {
      return;
    }

    if (
      confirmTarget !== null ||
      editing !== null ||
      busy ||
      activeRow === null
    ) {
      return;
    }

    const key = event.key.toLowerCase();

    if (key === "arrowleft" && inspectedRow !== null && rows.length > 1) {
      event.preventDefault();
      stepDrawer(-1);
    } else if (
      key === "arrowright" &&
      inspectedRow !== null &&
      rows.length > 1
    ) {
      event.preventDefault();
      stepDrawer(1);
    } else if (key === "a") {
      event.preventDefault();
      requestApprove(activeRow);
    } else if (key === "e") {
      event.preventDefault();
      requestEdit(activeRow);
    } else if (key === "s") {
      event.preventDefault();
      skipRow(activeRow);
    }
  };

  const shortcutRef = useRef(handleShortcut);

  useEffect(() => {
    shortcutRef.current = handleShortcut;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      shortcutRef.current(event);
    };

    globalThis.addEventListener("keydown", onKeyDown);

    return () => {
      globalThis.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const retry = () => {
    void ready.refetch();
  };

  const metricItems: MetricStripItem[] = [
    {
      id: "pending",
      label: copy.pendingLabel,
      unit: copy.pendingUnit(rows.length),
      value: String(rows.length),
    },
    {
      id: "scheduled",
      badge:
        (approvedQuery.data?.length ?? 0) > 0 ? (
          <Badge className="tabular-nums" variant="ok">
            {copy.scheduledCount(approvedQuery.data?.length ?? 0)}
          </Badge>
        ) : undefined,
      label: copy.scheduledLabel,
      unit: copy.scheduledUnit,
      value: String(approvedQuery.data?.length ?? 0),
    },
  ];

  const dailyCap = today.data?.dailyCap ?? null;

  if (dailyCap !== null && today.data !== undefined) {
    const used = today.data.usedToday;
    metricItems.push({
      detail: copy.sentToday(used, dailyCap),
      id: "daily-limit",
      label: copy.dailyLimitLabel,
      progress:
        dailyCap === 0 ? 0 : Math.min(100, Math.round((used / dailyCap) * 100)),
      value: `${String(used)} / ${String(dailyCap)}`,
    });
  }

  const inspectedDrawer =
    inspectedRow === null ? null : drawerCardFor(inspectedRow);

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader
        headingRef={headingRef}
        titleNode={`${copy.titlePlain} ${copy.titleItalic}`}
      />

      {ready.isError && ready.data !== undefined ? (
        <ReadyStatus busy={ready.isFetching} onRetry={retry} variant="stale" />
      ) : null}

      {ready.data === undefined ? null : (
        <MetricStrip
          ariaLabel={copy.summaryAria}
          className="mt-3"
          items={metricItems}
        />
      )}

      {ready.isPending ? <ReadyStatus variant="loading" /> : null}

      {ready.isError && ready.data === undefined ? (
        <ReadyStatus busy={ready.isFetching} onRetry={retry} variant="failed" />
      ) : null}

      {ready.isSuccess && rows.length === 0 ? (
        <Card className="mt-3 flex flex-1 flex-col items-center justify-center p-6 text-center">
          <h2 className={dsCardTitle}>{copy.emptyTitle}</h2>
          <p className={`${dsBody} mt-1.5`}>{copy.emptyBody}</p>
        </Card>
      ) : null}

      {rows.length === 0 ? null : (
        <ReadyTable
          activeId={inspectedRow?.summary.id ?? null}
          cards={rows}
          onApprove={requestApprove}
          onInspect={inspectRow}
          onSkip={skipRow}
        />
      )}

      <ReadyInspectDrawer
        card={inspectedDrawer}
        count={rows.length}
        draft={draft}
        editing={
          editing !== null &&
          inspectedRow !== null &&
          editing.applicationId === inspectedRow.summary.id
            ? editing.fieldId
            : null
        }
        expanded={expanded}
        index={Math.max(0, inspectedIndex)}
        onApprove={() => {
          if (inspectedRow !== null) {
            requestApprove(inspectedRow);
          }
        }}
        onCancelEdit={() => {
          setEditing(null);
        }}
        onChangeDraft={setDraft}
        onClose={() => {
          setInspectedId(null);
          setEditing(null);
        }}
        onEdit={(answer) => {
          if (inspectedRow !== null) {
            setEditing({
              applicationId: inspectedRow.summary.id,
              fieldId: answer.fieldId,
            });
            setDraft(answer.value);
          }
        }}
        onSkip={() => {
          if (inspectedRow !== null) {
            skipRow(inspectedRow);
          }
        }}
        onEditFirst={() => {
          if (inspectedRow !== null) {
            requestEdit(inspectedRow);
          }
        }}
        onNext={() => {
          stepDrawer(1);
        }}
        onPrev={() => {
          stepDrawer(-1);
        }}
        onSave={saveAnswer}
        onToggle={() => {
          setExpanded((current) => !current);
        }}
        saving={editAnswers.isPending}
      />

      <ReadyConfirmDialog
        busy={approve.isPending}
        onCancel={() => {
          setConfirmTarget(null);
        }}
        onConfirm={executeConfirm}
        target={confirmTarget}
      />
    </div>
  );
}
