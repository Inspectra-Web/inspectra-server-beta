import { z } from "zod";
import { DOCUMENT_STATUSES, VERIFICATION_STATUSES, } from "../models/property.model.js";
import { DISPUTE_OUTCOMES } from "../models/inspection.model.js";
import { REVIEW_STATUSES } from "../models/profile.model.js";
import { REQUEST_CITIES, REQUEST_INTENTS } from "../models/request.model.js";
import { ACCOUNT_STATUSES } from "../models/virtualAccount.model.js";
import { WALLET_STATUSES } from "../models/wallet.model.js";
const line = z.string("Required").trim();
const SEARCH_MAX = 100;
const CITY_MAX = 80;
const NOTE_MAX = 300;
const REASON_MAX = 200;
const DOCUMENTS_MAX = 5;
const PAGE_SIZE = 20;
const PAGE_SIZE_MAX = 100;
export const listUsersSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    role: z.enum(["all", "seeker", "realtor", "admin"]).default("all"),
    status: z.enum(["all", "active", "suspended", "pending"]).default("all"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
export const userIdSchema = z.object({
    id: z.string().regex(/^[0-9a-f]{24}$/i, "That is not a valid user id"),
});
export const userStatusSchema = z.strictObject({
    status: z.enum(["active", "suspended"]),
});
export const listRealtorsSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    certified: z.enum(["all", "yes", "no"]).default("all"),
    identity: z.enum(["all", "verified", "unverified"]).default("all"),
    status: z.enum(["all", "active", "suspended", "pending"]).default("all"),
    review: z.enum(["all", ...REVIEW_STATUSES]).default("all"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
export const listVirtualAccountsSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    status: z.enum(["all", ...ACCOUNT_STATUSES]).default("all"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
export const listWalletsSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    status: z.enum(["all", ...WALLET_STATUSES]).default("all"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
// "all" is the sentinel the controller checks, as on the other admin directories. "open"
// is the review queue's own: everything still undecided, which is pending plus disputed.
const STATUS_FILTERS = [
    "all",
    "open",
    ...VERIFICATION_STATUSES,
];
export const listListingsSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    status: z.enum(STATUS_FILTERS).default("all"),
    city: z.string().trim().max(CITY_MAX, "City is too long").default("all"),
    // A review queue works oldest-first; every other listing surface reads newest-first.
    sort: z.enum(["newest", "oldest"]).default("newest"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
export const listingIdSchema = z.object({
    id: z.string().regex(/^[0-9a-f]{24}$/i, "That is not a valid listing id"),
});
/**
 * One review, submitted whole: every document decision plus the listing's own verdict.
 * Strict, so a request cannot reach past the two fields a reviewer owns. Documents are
 * addressed by their subdocument id, since a listing may legitimately carry two
 * documents under the same name.
 */
export const reviewListingSchema = z
    .strictObject({
    status: z.enum(VERIFICATION_STATUSES, "Choose a verification status"),
    note: line.max(NOTE_MAX, `Keep the note under ${NOTE_MAX} characters`).default(""),
    documents: z
        .array(z.strictObject({
        id: line.regex(/^[0-9a-f]{24}$/i, "That is not a valid document id"),
        status: z.enum(DOCUMENT_STATUSES, "Choose a document status"),
        reason: line.max(REASON_MAX, `Keep the reason under ${REASON_MAX} characters`).default(""),
    }))
        .max(DOCUMENTS_MAX, `A listing carries at most ${DOCUMENTS_MAX} documents`)
        .default([]),
})
    .superRefine((body, ctx) => {
    // A dispute the realtor cannot act on is worse than no dispute at all.
    if (body.status === "disputed" && !body.note)
        ctx.addIssue({
            code: "custom",
            path: ["note"],
            message: "Say why the listing is disputed",
        });
    body.documents.forEach((doc, index) => {
        if (doc.status === "flagged" && !doc.reason)
            ctx.addIssue({
                code: "custom",
                path: ["documents", index, "reason"],
                message: "Say why this document was flagged",
            });
    });
});
const PROFILE_REASON_MAX = 1000;
/** An admin's verdict on a realtor's profile. A rejection has to say what to change. */
export const reviewProfileSchema = z.discriminatedUnion("decision", [
    z.strictObject({ decision: z.literal("approve") }),
    z.strictObject({
        decision: z.literal("reject"),
        reason: z
            .string("Tell the realtor what to change")
            .trim()
            .min(1, "Tell the realtor what to change")
            .max(PROFILE_REASON_MAX, `Keep the reason under ${PROFILE_REASON_MAX} characters`),
    }),
]);
export const DISPUTE_STATES = ["open", "decided"];
export const listDisputesSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    state: z.enum(["all", ...DISPUTE_STATES]).default("open"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
const DECISION_NOTE_MIN = 10;
const DECISION_NOTE_MAX = 500;
/**
 * An admin's ruling on a disputed viewing. The note goes to both sides, so it is
 * required: an outcome with no reason is the thing a dispute exists to avoid. The
 * split share is checked against the fee in the controller, which knows the fee.
 */
export const decideDisputeSchema = z
    .strictObject({
    outcome: z.enum(DISPUTE_OUTCOMES, "Choose release, refund or split"),
    note: line
        .min(DECISION_NOTE_MIN, "Explain the decision in a sentence or two")
        .max(DECISION_NOTE_MAX, `Keep it under ${DECISION_NOTE_MAX} characters`),
    realtorShare: z.number("Enter the realtor's share").int("Enter whole naira").positive().optional(),
})
    .superRefine((body, ctx) => {
    if (body.outcome === "split" && body.realtorShare === undefined)
        ctx.addIssue({
            code: "custom",
            path: ["realtorShare"],
            message: "Say how much of the fee the realtor gets",
        });
});
export const REQUEST_STATES = ["live", "expired", "closed"];
export const listRequestsSchema = z.object({
    q: z.string().trim().max(SEARCH_MAX, "Search is too long").default(""),
    state: z.enum(["all", ...REQUEST_STATES]).default("live"),
    city: z.enum(["all", ...REQUEST_CITIES]).default("all"),
    intent: z.enum(["all", ...REQUEST_INTENTS]).default("all"),
    page: z.coerce.number().int().min(1, "Page starts at 1").default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PAGE_SIZE_MAX, `Ask for at most ${PAGE_SIZE_MAX} per page`)
        .default(PAGE_SIZE),
});
export const requestIdSchema = z.object({
    id: z.string().regex(/^[0-9a-f]{24}$/i, "That is not a valid request id"),
});
//# sourceMappingURL=admin.validator.js.map