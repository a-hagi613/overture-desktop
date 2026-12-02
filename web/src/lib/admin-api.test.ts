import { describe, expect, test } from "bun:test";

import {
  AdminHttpError,
  ackAdminAlerts,
  adminRefusalCodeSchema,
  attemptOutcomeFilterSchema,
  cancelJob,
  createGrant,
  createInvite,
  fetchAdminAttemptLive,
  fetchAdminAttemptReplay,
  fetchAdminAttempts,
  fetchAdminLlmUsage,
  inviteWaitlistEntry,
  jobStatusFilterSchema,
  loadAdminAlerts,
  loadAdminAudit,
  loadAdminSession,
  loadAdminSupport,
  loadApplicationLookup,
  loadBillingReconciliation,
  loadBillingUser,
  loadBillingUsers,
  loadCatalog,
  loadDashboards,
  loadGrants,
  loadInvites,
  loadJobs,
  loadKillSwitches,
  loadMailHealth,
  loadMargin,
  loadOverview,
  loadPersonioProbe,
  loadProviderReport,
  loadSettings,
  loadSystem,
  loadUser,
  loadUserInsight,
  loadUsers,
  loadWaitlist,
  postRefund,
  reinstateUser,
  replyToSupportTicket,
  retryJob,
  revokeInvite,
  runLab,
  runLiveChecksNow,
  runPersonioProbe,
  runWalCheckpoint,
  saveSetting,
  setKillSwitch,
  supportStatusFilterSchema,
  suspendUser,
  updateSupportTicket,
} from "./admin-api.ts";
import { SurfaceUnavailableError } from "./desktop-features.ts";

const noArgsLoaders = [
  ["loadOverview", loadOverview],
  ["loadAdminAlerts", loadAdminAlerts],
  ["ackAdminAlerts", ackAdminAlerts],
  ["loadSettings", loadSettings],
  ["loadProviderReport", loadProviderReport],
  ["loadKillSwitches", loadKillSwitches],
  ["loadCatalog", loadCatalog],
  ["loadPersonioProbe", loadPersonioProbe],
  ["runPersonioProbe", runPersonioProbe],
  ["loadSystem", loadSystem],
  ["runWalCheckpoint", runWalCheckpoint],
  ["runLiveChecksNow", runLiveChecksNow],
  ["loadGrants", loadGrants],
  ["loadMargin", loadMargin],
  ["loadBillingReconciliation", loadBillingReconciliation],
  ["loadDashboards", loadDashboards],
  ["loadAdminSession", loadAdminSession],
  ["loadInvites", loadInvites],
  ["fetchAdminAttempts", fetchAdminAttempts],
  ["fetchAdminLlmUsage", fetchAdminLlmUsage],
] as const;

const argumentedLoaders = [
  ["loadAdminAudit", async () => loadAdminAudit({})],
  ["loadAdminSupport", async () => loadAdminSupport({ status: "open" })],
  [
    "updateSupportTicket",
    async () => updateSupportTicket("ticket-1", { status: "resolved" }),
  ],
  [
    "replyToSupportTicket",
    async () => replyToSupportTicket("ticket-1", "Hello."),
  ],
  ["loadApplicationLookup", async () => loadApplicationLookup("application-1")],
  ["loadJobs", async () => loadJobs({ status: "all", kind: "", limit: 10 })],
  ["retryJob", async () => retryJob("job-1")],
  ["cancelJob", async () => cancelJob("job-1")],
  [
    "runLab",
    async () => runLab(["greenhouse"], ["https://example.test/job"], 1),
  ],
  ["loadMailHealth", async () => loadMailHealth(7)],
  ["saveSetting", async () => saveSetting("signup", "on")],
  [
    "setKillSwitch",
    async () => setKillSwitch("global", "applies", true, "test"),
  ],
  ["loadBillingUsers", async () => loadBillingUsers("all", 1)],
  ["loadBillingUser", async () => loadBillingUser("user-1")],
  [
    "postRefund",
    async () =>
      postRefund({
        amountCents: null,
        grantId: "grant-1",
        idempotencyKey: "refund-1",
        note: "Test refund.",
        reason: "test",
      }),
  ],
  [
    "createGrant",
    async () => createGrant("fake@example.test", 10, null, "grant-1"),
  ],
  ["loadUsers", async () => loadUsers({ page: 1, q: "", status: "all" })],
  ["loadUser", async () => loadUser("user-1")],
  [
    "loadWaitlist",
    async () => loadWaitlist({ status: "all", q: "", order: "newest" }),
  ],
  ["inviteWaitlistEntry", async () => inviteWaitlistEntry("entry-1")],
  ["createInvite", async () => createInvite("fake@example.test")],
  ["revokeInvite", async () => revokeInvite("invite-1")],
  ["suspendUser", async () => suspendUser("user-1", "test")],
  ["reinstateUser", async () => reinstateUser("user-1", "test")],
  ["loadUserInsight", async () => loadUserInsight("user-1")],
  ["fetchAdminAttemptLive", async () => fetchAdminAttemptLive("attempt-1")],
  ["fetchAdminAttemptReplay", async () => fetchAdminAttemptReplay("attempt-1")],
] as const;

describe("the admin adapter", () => {
  test("every loader answers unavailable for the admin surface", async () => {
    const loaders = [...noArgsLoaders, ...argumentedLoaders];

    const answered = await Promise.all(
      loaders.map(async ([name, load]) => {
        try {
          await load();

          return `${name}:answered`;
        } catch (error) {
          if (error instanceof SurfaceUnavailableError) {
            return `${name}:${error.surface}:${error.status}:${error.reason}`;
          }

          return `${name}:other`;
        }
      }),
    );

    expect(answered).toStrictEqual(
      loaders.map(([name]) => `${name}:admin:unavailable:surface_disabled`),
    );
  });

  test("keeps the refusal and filter contracts the admin pages parse", () => {
    expect(adminRefusalCodeSchema.parse("access_required")).toBe(
      "access_required",
    );
    expect(adminRefusalCodeSchema.parse("owner_required")).toBe(
      "owner_required",
    );
    expect(jobStatusFilterSchema.parse("completed")).toBe("completed");
    expect(supportStatusFilterSchema.parse("all")).toBe("all");
    expect(attemptOutcomeFilterSchema.parse("challenge_blocked")).toBe(
      "challenge_blocked",
    );
  });

  test("keeps the HTTP error the shared admin resource checks", () => {
    const failure = new AdminHttpError(503);

    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe("AdminHttpError");
    expect(failure.status).toBe(503);
  });
});
