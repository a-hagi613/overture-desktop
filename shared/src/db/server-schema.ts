/**
 * The server's AccountDO SQLite schema (`docs/SPEC.md` §14.2).
 *
 * Accounts, sessions, plans, quota claims, AI counts, push subscriptions and relay pairings only. The server
 * stores no job, resume, answer, document or prompt content — the desktop holds all of that (§2 rule 6).
 */

import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name"),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at"),
    revokedAt: text("revoked_at"),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_index").on(table.userId),
  ],
);

export const invites = sqliteTable("invites", {
  email: text("email").primaryKey(),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  consumedAt: text("consumed_at"),
});

export const plans = sqliteTable(
  "plans",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id),
    kind: text("kind").notNull(),
    assignedAt: text("assigned_at").notNull(),
    /** `invite`, `default`, `admin` or `stripe`; an admin assignment wins over Stripe (`§11.2`, §11.4). */
    assignedBy: text("assigned_by").notNull(),
    /** The end of the paid period, ISO text; null for the trial, owner and admin plans. */
    periodEndAt: text("period_end_at"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    /** The Stripe subscription status last seen (`active`, `past_due`, `canceled`…). */
    stripeStatus: text("stripe_status"),
    /** Whether Stripe will end the subscription at `periodEndAt`. */
    cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" })
      .notNull()
      .default(false),
    /** The Stripe event time of the newest applied event, in epoch milliseconds; older events never regress. */
    stripeEventAt: integer("stripe_event_at"),
  },
  (table) => [
    uniqueIndex("plans_stripe_customer_unique").on(table.stripeCustomerId),
    index("plans_stripe_subscription_index").on(table.stripeSubscriptionId),
  ],
);

/** The Stripe webhook ids already handled, so a redelivered event changes nothing (`§11.2`). */
export const stripeEvents = sqliteTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: text("received_at").notNull(),
  processedAt: text("processed_at"),
});

export const quotaClaims = sqliteTable(
  "quota_claims",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    applicationId: text("application_id").notNull(),
    day: text("day").notNull(),
    state: text("state").notNull(),
    createdAt: text("created_at").notNull(),
    releasedAt: text("released_at"),
  },
  (table) => [
    uniqueIndex("quota_claims_application_unique").on(
      table.userId,
      table.applicationId,
    ),
    index("quota_claims_day_index").on(table.userId, table.day),
  ],
);

export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    month: text("month").notNull(),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    tokensIn: integer("tokens_in").notNull(),
    tokensOut: integer("tokens_out").notNull(),
    costMicros: integer("cost_micros").notNull(),
    at: text("at").notNull(),
  },
  (table) => [index("ai_usage_month_index").on(table.userId, table.month)],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_unique").on(table.endpoint),
  ],
);

export const pairings = sqliteTable(
  "pairings",
  {
    relayId: text("relay_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    desktopPublicKey: text("desktop_public_key").notNull(),
    phonePublicKey: text("phone_public_key"),
    /** base64url SHA-256 of the phone's auth key; the pairing secret never reaches the server (`§13`). */
    verifier: text("verifier").notNull(),
    /** Pairing is refused after this instant (`§13`: a short expiry). */
    expiresAt: text("expires_at").notNull(),
    /** Set once by the phone's finish call; a second finish is refused (`§13`: single use). */
    consumedAt: text("consumed_at"),
    createdAt: text("created_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [index("pairings_user_index").on(table.userId)],
);

/** Every table of the AccountDO database (§14.2). */
export const SERVER_TABLES = [
  users,
  sessions,
  invites,
  plans,
  quotaClaims,
  aiUsage,
  pushSubscriptions,
  pairings,
  stripeEvents,
] as const;
