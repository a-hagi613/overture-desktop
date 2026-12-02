/**
 * The Inbox, forwarding address and apply email (Overture `src/web/lib/inbox-api.ts`). The desktop app does not host
 * a mailbox yet, so the inbox surface is switched off (`web/src/lib/desktop-features.ts`) and every loader answers
 * the typed `unavailable` result instead of an empty inbox. Shapes are Overture's, so the copied pages compile and
 * render their own load-failed card.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { SurfaceUnavailableError } from "./desktop-features.ts";

const CLASSIFICATIONS = [
  "ack",
  "code",
  "rejection",
  "screening",
  "interview",
  "offer",
  "other",
] as const;

const attachmentSchema = z.object({
  bytes: z.number(),
  filename: z.string(),
  id: z.string(),
  mime: z.string(),
});

export const threadRowSchema = z.object({
  applicationId: z.string().nullable(),
  classification: z.enum(CLASSIFICATIONS).nullable(),
  company: z.string(),
  id: z.string(),
  lastMessageAt: z.number(),
  needsChecking: z.boolean(),
  snippet: z.string(),
  subject: z.string(),
  title: z.string().nullable(),
  unread: z.boolean(),
});

export type InboxThreadRow = z.infer<typeof threadRowSchema>;

const threadsResponseSchema = z.object({
  alias: z.string().nullable(),
  counts: z.object({
    all: z.number(),
    needsChecking: z.number(),
    unread: z.number(),
  }),
  loginEmail: z.string(),
  threads: z.array(threadRowSchema),
});

export type InboxThreadsResponse = z.infer<typeof threadsResponseSchema>;

const messageSchema = z.object({
  attachments: z.array(attachmentSchema),
  auth: z.enum(["pass", "fail", "none"]),
  classification: z.enum(CLASSIFICATIONS).nullable(),
  copyStatus: z
    .enum(["pending", "sent", "failed", "bounced", "skipped"])
    .nullable(),
  createdAt: z.number(),
  direction: z.enum(["in", "out"]),
  from: z.string(),
  id: z.string(),
  readAt: z.number().nullable(),
  subject: z.string(),
  text: z.string(),
});

export type InboxMessage = z.infer<typeof messageSchema>;

const threadResponseSchema = z.object({
  messages: z.array(messageSchema),
  thread: threadRowSchema,
});

export type InboxThreadResponse = z.infer<typeof threadResponseSchema>;

const mailboxSchema = z.object({
  address: z.string(),
  firstForwardedAt: z.number().nullable(),
  forwardingWorks: z.boolean(),
});

export type Mailbox = z.infer<typeof mailboxSchema>;

const applyEmailSchema = z.object({
  applyAddress: z.string().nullable(),
  personalEmail: z.string(),
  usePersonalEmail: z.boolean(),
});

export type ApplyEmail = z.infer<typeof applyEmailSchema>;

const readResponseSchema = z.object({ id: z.string(), readAt: z.number() });

/**
 * @returns The inbox threads and counts, or the typed `unavailable` result, thrown before any request.
 */
export async function loadThreads(): Promise<InboxThreadsResponse> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

export function useThreads() {
  return useQuery({
    queryKey: ["threads"],
    queryFn: loadThreads,
    retry: false,
  });
}

/**
 * @param _id The thread to load.
 * @returns The thread and its messages, or the typed `unavailable` result, thrown before any request.
 */
export async function loadThread(_id: string): Promise<InboxThreadResponse> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

export function useThread(id: string | null) {
  return useQuery({
    enabled: id !== null,
    queryFn: async () => loadThread(id ?? ""),
    queryKey: ["thread", id],
    retry: false,
  });
}

/**
 * @param _id The message to mark read.
 * @returns The message's new read time, or the typed `unavailable` result, thrown before any request.
 */
export async function markMessageRead(
  _id: string,
): Promise<z.infer<typeof readResponseSchema>> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

export function useMarkRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: markMessageRead,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["threads"] }),
        queryClient.invalidateQueries({ queryKey: ["thread"] }),
        queryClient.invalidateQueries({ queryKey: ["nav"] }),
        queryClient.invalidateQueries({ queryKey: ["home"] }),
      ]);
    },
  });
}

/**
 * @returns The forwarding address and whether it works, or the typed `unavailable` result, thrown before any
 * request.
 */
export async function loadMailbox(): Promise<Mailbox> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

export function useMailbox() {
  return useQuery({
    queryFn: loadMailbox,
    queryKey: ["mailbox"],
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  });
}

/**
 * @returns The apply-email settings, or the typed `unavailable` result, thrown before any request.
 */
export async function loadApplyEmail(): Promise<ApplyEmail> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

/**
 * @param _usePersonalEmail Whether applications use the personal address.
 * @returns The saved settings, or the typed `unavailable` result, thrown before any request.
 */
export async function saveApplyEmail(
  _usePersonalEmail: boolean,
): Promise<ApplyEmail> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("inbox");
}

export function useApplyEmail() {
  return useQuery({
    queryFn: loadApplyEmail,
    queryKey: ["apply-email"],
    retry: false,
  });
}

export function useSaveApplyEmail() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: saveApplyEmail,
    onSuccess: (saved) => {
      queryClient.setQueryData(["apply-email"], saved);
      void queryClient.invalidateQueries({ queryKey: ["profile-facts"] });
    },
  });
}

/**
 * The route the engine would serve an attachment from. The inbox surface is switched off, so the download is
 * unreachable, but the copied message block still needs the string it puts in its link.
 * @param id The attachment id.
 * @returns The attachment's route.
 */
export function attachmentHref(id: string) {
  return `/api/attachments/${encodeURIComponent(id)}`;
}
