import { z } from "zod";

import {
  PAYMENT_STATUSES,
  type PaymentStatus,
} from "../models/payment.model.js";
import { CADENCES, TIERS, isPaid } from "../models/subscription.model.js";

const PAGE_SIZE = 12;
const PAGE_SIZE_MAX = 48;
const SEARCH_MAX = 80;

// Starter costs nothing, so there is nothing to send anyone to a checkout for.
const PAID_TIERS = TIERS.filter(isPaid);

/**
 * Starting a checkout. Strict, and deliberately carrying no amount: the price is read
 * from the catalogue on the server. A body that could name its own amount is a body
 * that could name ten naira, which is the whole reason this schema is this short.
 */
export const checkoutSchema = z.strictObject({
  tier: z.enum(PAID_TIERS, "Choose a paid plan"),
  cadence: z.enum(CADENCES, "Choose a billing cadence"),
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;

/**
 * The transaction id Flutterwave puts on the redirect back. It is a claim by the
 * browser, not proof of anything, which is why the controller re-reads the transaction
 * from Flutterwave rather than believing what came back in the URL.
 */
export const verifyPaymentSchema = z.strictObject({
  transactionId: z.coerce
    .number("That is not a valid transaction id")
    .int()
    .positive("That is not a valid transaction id"),
});

export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;

/**
 * Deliberately `z.object`, not `z.strictObject`, and parsed inline in the controller:
 * `validate()` assigns to `req.body`, and Express 5 exposes `req.params`/`req.query` as
 * getters only.
 */
export const paymentReferenceSchema = z.object({
  reference: z
    .string()
    .regex(/^INS-PAY-[0-9A-F]{8}$/i, "That is not a valid payment reference"),
});

export type PaymentReferenceParams = z.infer<typeof paymentReferenceSchema>;

// "all" is the sentinel the controller checks, as on every other list here.
const STATUS_FILTERS: (PaymentStatus | "all")[] = ["all", ...PAYMENT_STATUSES];

export const listPaymentsSchema = z.object({
  status: z.enum(STATUS_FILTERS).default("all"),
  page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
    .default(PAGE_SIZE),
});

export type ListPaymentsQuery = z.infer<typeof listPaymentsSchema>;

/**
 * The platform ledger. Same shape as the realtor's own list plus a search, because an
 * admin arrives at this page looking for one realtor or one reference, not browsing.
 */
export const listAdminPaymentsSchema = z.object({
  q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
  status: z.enum(STATUS_FILTERS).default("all"),
  page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
    .default(PAGE_SIZE),
});

export type ListAdminPaymentsQuery = z.infer<typeof listAdminPaymentsSchema>;

export type StatementType = "plan" | "course" | "referral";
/** What a row shows: a plan by its own status, anything with a reward by the reward. */
export type StatementState =
  "paid" | "failed" | "preparing" | "buying" | "delivered" | "delayed";
/** "on_its_way" is preparing and buying together, the one pill a realtor sees for both. */
export type StatementStateFilter =
  "paid" | "failed" | "on_its_way" | "delivered" | "delayed";

const TYPE_FILTERS: (StatementType | "all")[] = [
  "all",
  "plan",
  "course",
  "referral",
];
const STATE_FILTERS: (StatementStateFilter | "all")[] = [
  "all",
  "paid",
  "failed",
  "on_its_way",
  "delivered",
  "delayed",
];

/**
 * The realtor's statement. A type and a state, both of which are also counted, and a
 * search over what a realtor can read off a receipt: the reference, or the first name of
 * the realtor a referral came from.
 */
export const listStatementSchema = z.object({
  q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
  type: z.enum(TYPE_FILTERS).default("all"),
  state: z.enum(STATE_FILTERS).default("all"),
  page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
    .default(10),
});

export type ListStatementQuery = z.infer<typeof listStatementSchema>;
