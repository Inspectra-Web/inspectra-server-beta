import type { Request, Response } from "express";
import { Types, trusted, type PipelineStage } from "mongoose";

import envConfig from "../config/env.config.js";
import AppError from "../error/app.error.js";
import Identity, { publicIdentity } from "../models/identity.model.js";
import Inspection, {
  inspectionRecord,
  type IInspection,
  type InspectionDoc,
} from "../models/inspection.model.js";
import Profile, { publicProfile, type ReviewStatus } from "../models/profile.model.js";
import Property, {
  detailedProperty,
  listingCard,
  type ListingStatus,
  type VerificationStatus,
} from "../models/property.model.js";
import PropertyRequest, {
  type RequestCity,
  type RequestIntent,
  type RequestTimeline,
} from "../models/request.model.js";
import Payment, {
  type PaymentDoc,
  type PaymentStatus,
} from "../models/payment.model.js";
import Subscription, {
  PLANS,
  isPaid,
  publicSubscription,
  type Cadence,
  type Tier,
} from "../models/subscription.model.js";
import User, { personCard, publicUser, type IUser, type UserDoc } from "../models/user.model.js";
import VirtualAccount, {
  publicVirtualAccount,
  type AccountStatus,
} from "../models/virtualAccount.model.js";
import Wallet, { publicBalance, publicWallet, type WalletStatus } from "../models/wallet.model.js";
import {
  requestRef,
  sendAccountStatus,
  sendListingReviewed,
  sendProfileApproved,
  sendProfileRejected,
} from "../services/email.service.js";
import { decideDispute } from "../services/escrow.service.js";
import { getBalance, getWalletBalances } from "../services/planbok.service.js";
import { profileGaps } from "../services/profile.service.js";
import {
  entitlements,
  listingAllowance,
  periodFor,
  resolveSubscription,
  syncHiddenListings,
} from "../services/subscription.service.js";
import { buildStatement } from "../services/statement.service.js";
import { sendAuthCookie } from "../services/token.service.js";
import {
  listDisputesSchema,
  listListingsSchema,
  listRealtorsSchema,
  listRequestsSchema,
  listingIdSchema,
  requestIdSchema,
  listUsersSchema,
  listVirtualAccountsSchema,
  listWalletsSchema,
  userIdSchema,
  type DecideDisputeInput,
  type DisputeState,
  type RequestState,
  type ReviewListingInput,
  type ReviewProfileInput,
  type UserStatusInput,
} from "../validators/admin.validator.js";
import type { LoginInput } from "../validators/auth.validator.js";
import { inspectionIdSchema } from "../validators/inspection.validator.js";
import {
  listAdminPaymentsSchema,
  listStatementSchema,
  paymentReferenceSchema,
} from "../validators/payment.validator.js";
import type { SetSubscriptionInput } from "../validators/subscription.validator.js";

export const adminLogin = async (req: Request, res: Response): Promise<void> => {
  const { email, password }: LoginInput = req.body;

  const user = await User.findOne({ email }).select("+password");

  if (!user || !(await user.correctPassword(password)) || user.role !== "admin")
    throw new AppError("Incorrect email or password.", 401);

  if (user.status === "suspended")
    throw new AppError(
      `This account has been suspended. Please contact ${envConfig.SUPPORT_EMAIL}.`,
      403,
    );

  if (!user.emailVerified)
    throw new AppError("Please verify your email address before logging in.", 403);

  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

  sendAuthCookie(user, 200, res);
};

export const getAdminSession = (req: Request, res: Response): void => {
  res.status(200).json({ status: "success", data: { user: publicUser(req.user!) } });
};

/** A directory row: the account, plus the city that lives on its profile. */
interface DirectoryRow {
  _id: Types.ObjectId;
  fullname: string;
  email: string;
  role: IUser["role"];
  status: IUser["status"];
  avatar: string;
  city: string;
  createdAt: Date;
}

interface DirectoryPage {
  rows: DirectoryRow[];
  total: { count: number }[];
  roles: { _id: IUser["role"]; count: number }[];
  statuses: { _id: IUser["status"]; count: number }[];
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const directoryUser = (row: DirectoryRow) => ({
  id: row._id,
  fullname: row.fullname,
  email: row.email,
  role: row.role,
  status: row.status,
  avatar: row.avatar,
  city: row.city,
  createdAt: row.createdAt,
});

export const listUsers = async (req: Request, res: Response): Promise<void> => {
  const { q, role, status, page, limit } = listUsersSchema.parse(req.query);

  // Role and status are applied inside the facet rather than at the head, so the two
  // count branches below see every account. It is the only way to satisfy the standing
  // rule that choosing a segment cannot zero the others, and it is the same trade-off
  // listListings took: the profiles $lookup now runs over the wider set.
  const roleMatch: PipelineStage.FacetPipelineStage[] =
    role === "all" ? [] : [{ $match: { role } }];
  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all" ? [] : [{ $match: { status } }];

  const pipeline: PipelineStage[] = [];

  pipeline.push(
    {
      $lookup: {
        from: "profiles",
        localField: "_id",
        foreignField: "user",
        as: "profile",
      },
    },
    { $unwind: { path: "$profile", preserveNullAndEmptyArrays: true } },
    { $addFields: { city: { $ifNull: ["$profile.city", ""] } } },
  );

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: { $or: [{ fullname: pattern }, { email: pattern }, { city: pattern }] },
    });
  }

  pipeline.push({
    $facet: {
      // _id breaks ties so a row cannot slip between pages on equal timestamps.
      rows: [
        ...roleMatch,
        ...statusMatch,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        {
          $project: {
            fullname: 1,
            email: 1,
            role: 1,
            status: 1,
            avatar: 1,
            city: 1,
            createdAt: 1,
          },
        },
      ],
      total: [...roleMatch, ...statusMatch, { $count: "count" }],
      roles: [{ $group: { _id: "$role", count: { $sum: 1 } } }],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    },
  });

  const [result] = await User.aggregate<DirectoryPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts = {
    all: 0,
    seeker: 0,
    realtor: 0,
    admin: 0,
    active: 0,
    suspended: 0,
    pending: 0,
  };

  // `all` is summed from the roles branch alone: every account carries exactly one
  // role, so counting both branches would double it.
  for (const row of result?.roles ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  for (const row of result?.statuses ?? []) counts[row._id] += row.count;

  res.status(200).json({
    status: "success",
    data: {
      users: rows.map(directoryUser),
      counts,
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

export const getUser = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);

  const user = await User.findById(id);

  if (!user) throw new AppError("No user with that id.", 404);

  const profile = await Profile.findOne({ user: user._id });

  // Identity is realtor-only, so a seeker or admin never needs the lookup.
  const realtor = user.role === "realtor";
  const identity = realtor ? await Identity.findOne({ user: user._id }) : null;

  res.status(200).json({
    status: "success",
    data: {
      user: publicUser(user),
      profile: profile ? publicProfile(profile) : null,
      identity: identity ? publicIdentity(identity) : null,
      referralCode: realtor ? (user.referralCode ?? null) : null,
    },
  });
};

export const updateUserStatus = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);
  const { status }: UserStatusInput = req.body;

  const user = await User.findById(id);

  if (!user) throw new AppError("No user with that id.", 404);

  if (user.role === "admin")
    throw new AppError("An admin account's status cannot be changed here.", 403);

  if (user.status === status)
    throw new AppError(`This account is already ${status}.`, 409);

  user.status = status;
  await user.save({ validateModifiedOnly: true });

  sendAccountStatus(user.email, status, user.role);

  res.status(200).json({
    status: "success",
    message: status === "suspended" ? "Account suspended." : "Account reactivated.",
    data: { user: publicUser(user) },
  });
};

interface RealtorRow {
  _id: Types.ObjectId;
  fullname: string;
  email: string;
  status: IUser["status"];
  avatar: string;
  city: string;
  agencyName: string;
  certified: boolean;
  identityVerified: boolean;
  reviewStatus: ReviewStatus;
  createdAt: Date;
}

interface RealtorPage {
  rows: RealtorRow[];
  total: { count: number }[];
  statuses: { _id: IUser["status"]; count: number }[];
  certified: { count: number }[];
  identity: { count: number }[];
  reviews: { _id: ReviewStatus; count: number }[];
}

const realtorRow = (row: RealtorRow) => ({
  id: row._id,
  fullname: row.fullname,
  email: row.email,
  status: row.status,
  avatar: row.avatar,
  city: row.city,
  agencyName: row.agencyName,
  certified: row.certified,
  identityVerified: row.identityVerified,
  reviewStatus: row.reviewStatus,
  createdAt: row.createdAt,
});

export const listRealtors = async (req: Request, res: Response): Promise<void> => {
  const { q, certified, identity, status, review, page, limit } = listRealtorsSchema.parse(req.query);

  // role stays in the head: it is what makes this the realtor directory rather than a
  // filter on it. The three real filters move into the facet so the count branches
  // below see every realtor, the way listUsers and listListings do.
  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all" ? [] : [{ $match: { status } }];

  const pipeline: PipelineStage[] = [{ $match: { role: "realtor" } }];

  pipeline.push(
    {
      $lookup: {
        from: "profiles",
        localField: "_id",
        foreignField: "user",
        as: "profile",
      },
    },
    { $unwind: { path: "$profile", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "identities",
        localField: "_id",
        foreignField: "user",
        as: "identity",
      },
    },
    { $unwind: { path: "$identity", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        city: { $ifNull: ["$profile.city", ""] },
        agencyName: { $ifNull: ["$profile.agencyName", ""] },
        certified: { $ifNull: ["$profile.certified", false] },
        identityVerified: { $ifNull: ["$identity.verified", false] },
        reviewStatus: { $ifNull: ["$profile.review.status", "incomplete"] },
      },
    },
  );

  const reviewMatch: PipelineStage.FacetPipelineStage[] =
    review === "all" ? [] : [{ $match: { reviewStatus: review } }];

  const certifiedMatch: PipelineStage.FacetPipelineStage[] =
    certified === "all" ? [] : [{ $match: { certified: certified === "yes" } }];

  const identityMatch: PipelineStage.FacetPipelineStage[] =
    identity === "all"
      ? []
      : [{ $match: { identityVerified: identity === "verified" } }];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [
          { fullname: pattern },
          { email: pattern },
          { agencyName: pattern },
          { city: pattern },
        ],
      },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...statusMatch,
        ...certifiedMatch,
        ...identityMatch,
        ...reviewMatch,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        {
          $project: {
            fullname: 1,
            email: 1,
            status: 1,
            avatar: 1,
            city: 1,
            agencyName: 1,
            certified: 1,
            identityVerified: 1,
            reviewStatus: 1,
            createdAt: 1,
          },
        },
      ],
      total: [
        ...statusMatch,
        ...certifiedMatch,
        ...identityMatch,
        ...reviewMatch,
        { $count: "count" },
      ],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
      certified: [{ $match: { certified: true } }, { $count: "count" }],
      identity: [{ $match: { identityVerified: true } }, { $count: "count" }],
      // Unfiltered, like the branches above: choosing a review status must not empty its tabs.
      reviews: [{ $group: { _id: "$reviewStatus", count: { $sum: 1 } } }],
    },
  });

  const [result] = await User.aggregate<RealtorPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts = {
    all: 0,
    certified: result?.certified[0]?.count ?? 0,
    identityVerified: result?.identity[0]?.count ?? 0,
    active: 0,
    suspended: 0,
    pending: 0,
  };

  // Every realtor carries exactly one status, so this branch is also the head count.
  for (const row of result?.statuses ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  const reviews: Record<ReviewStatus, number> = { incomplete: 0, pending: 0, approved: 0, rejected: 0 };
  for (const row of result?.reviews ?? []) reviews[row._id] += row.count;

  res.status(200).json({
    status: "success",
    data: {
      realtors: rows.map(realtorRow),
      counts,
      reviews,
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

/** Which review states each verdict may be given from. Approving an approved profile is a no-op. */
const REVIEWABLE: Record<ReviewProfileInput["decision"], ReviewStatus[]> = {
  approve: ["pending", "rejected"],
  // An approved profile can be taken back down if something on it turns out to be wrong.
  reject: ["pending", "approved"],
};

/** An admin's verdict on a realtor's profile: approved goes public, rejected goes back with a reason. */
export const reviewRealtorProfile = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);
  const input: ReviewProfileInput = req.body;

  const user = await User.findById(id);

  if (!user) throw new AppError("No user with that id.", 404);
  if (user.role !== "realtor") throw new AppError("That account is not a realtor.", 400);

  const profile = await Profile.findOne({ user: user._id });

  if (!profile || profileGaps(user, profile).length)
    throw new AppError("This profile is not complete yet, so there is nothing to review.", 409);

  const approve = input.decision === "approve";

  // Conditional on the state, so two admins deciding at once cannot both land.
  const reviewed = await Profile.findOneAndUpdate(
    { _id: profile._id, "review.status": trusted({ $in: REVIEWABLE[input.decision] }) },
    {
      $set: {
        "review.status": approve ? "approved" : "rejected",
        "review.reason": approve ? "" : input.reason,
        "review.reviewedAt": new Date(),
        "review.reviewedBy": req.user!._id,
      },
    },
    { returnDocument: "after" },
  );

  if (!reviewed)
    throw new AppError(
      `This profile is ${profile.review.status} and cannot be ${approve ? "approved" : "rejected"} now. Refresh to see its current state.`,
      409,
    );

  if (approve) sendProfileApproved(user.email);
  else sendProfileRejected(user.email, input.reason);

  res.status(200).json({
    status: "success",
    message: approve ? "Profile approved." : "Profile sent back to the realtor.",
    data: { profile: publicProfile(reviewed) },
  });
};

/** A listings row: the property, plus the realtor who owns it. */
interface ListingRow {
  _id: Types.ObjectId;
  ref: string;
  title: string;
  price: number;
  listingStatus: ListingStatus;
  status: VerificationStatus;
  city: string;
  fullAddress: string;
  image: string;
  docs: number;
  docsVerified: number;
  realtorId?: Types.ObjectId;
  realtorName: string;
  createdAt: Date;
}

interface ListingPage {
  rows: ListingRow[];
  total: { count: number }[];
  counts: { _id: VerificationStatus; count: number }[];
  cities: { _id: string }[];
}

const listingRow = (row: ListingRow) => ({
  id: row._id,
  ref: row.ref,
  title: row.title,
  price: row.price,
  listingStatus: row.listingStatus,
  status: row.status,
  city: row.city,
  fullAddress: row.fullAddress,
  image: row.image,
  docs: row.docs,
  docsVerified: row.docsVerified,
  realtorId: row.realtorId,
  realtorName: row.realtorName,
  createdAt: row.createdAt,
});

export const listListings = async (req: Request, res: Response): Promise<void> => {
  const { q, status, city, sort, page, limit } = listListingsSchema.parse(req.query);

  const pipeline: PipelineStage[] = [];

  pipeline.push(
    {
      $lookup: { from: "users", localField: "user", foreignField: "_id", as: "realtor" },
    },
    { $unwind: { path: "$realtor", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        status: "$verification.status",
        city: { $ifNull: ["$address.city", ""] },
        fullAddress: { $ifNull: ["$address.fullAddress", ""] },
        image: { $ifNull: [{ $first: "$images.url" }, ""] },
        // The queue's core signal: how much of the dossier is already cleared.
        docs: { $size: { $ifNull: ["$documents", []] } },
        docsVerified: {
          $size: {
            $filter: {
              input: { $ifNull: ["$documents", []] },
              cond: { $eq: ["$$this.status", "verified"] },
            },
          },
        },
        realtorId: "$realtor._id",
        realtorName: { $ifNull: ["$realtor.fullname", ""] },
      },
    },
  );

  // The realtor's name is searchable too: it is the column an admin scans by.
  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [
          { title: pattern },
          { ref: pattern },
          { fullAddress: pattern },
          { city: pattern },
          { realtorName: pattern },
        ],
      },
    });
  }

  // Repeated in the branches that need it so the city list is not narrowed by the city
  // already chosen, which would empty the dropdown after one pick.
  const cityMatch: PipelineStage.FacetPipelineStage[] =
    city === "all" ? [] : [{ $match: { city } }];

  // The status clause lives in the branches too, and deliberately not at the head of the
  // pipeline: the counts strip is computed without it, so choosing one segment cannot
  // zero the other three. The cost is running the lookup over the wider set.
  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all"
      ? []
      : status === "open"
        ? [{ $match: { status: { $in: ["pending", "disputed"] } } }]
        : [{ $match: { status } }];

  const order = sort === "oldest" ? 1 : -1;

  pipeline.push({
    $facet: {
      rows: [
        ...cityMatch,
        ...statusMatch,
        { $sort: { createdAt: order, _id: order } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        {
          $project: {
            ref: 1,
            title: 1,
            price: 1,
            listingStatus: 1,
            status: 1,
            city: 1,
            fullAddress: 1,
            image: 1,
            docs: 1,
            docsVerified: 1,
            realtorId: 1,
            realtorName: 1,
            createdAt: 1,
          },
        },
      ],
      total: [...cityMatch, ...statusMatch, { $count: "count" }],
      counts: [...cityMatch, { $group: { _id: "$status", count: { $sum: 1 } } }],
      cities: [
        { $match: { city: { $ne: "" } } },
        { $group: { _id: "$city" } },
        { $sort: { _id: 1 } },
      ],
    },
  });

  const [result] = await Property.aggregate<ListingPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts = { all: 0, verified: 0, pending: 0, disputed: 0 };

  for (const row of result?.counts ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  res.status(200).json({
    status: "success",
    data: {
      listings: rows.map(listingRow),
      counts,
      cities: (result?.cities ?? []).map((c) => c._id),
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

/**
 * One listing in full, plus who listed it. The realtor block is deliberately small:
 * the console links through to their account for the rest, and an admin reading a
 * property does not need their contact card inlined.
 */
export const getListing = async (req: Request, res: Response): Promise<void> => {
  const { id } = listingIdSchema.parse(req.params);

  const property = await Property.findById(id);

  if (!property) throw new AppError("No listing with that id.", 404);

  const [owner, profile, identity] = await Promise.all([
    User.findById(property.user),
    Profile.findOne({ user: property.user }),
    Identity.findOne({ user: property.user }),
  ]);

  res.status(200).json({
    status: "success",
    data: {
      listing: detailedProperty(property),
      // Null for a listing whose account has since been removed.
      realtor: owner && {
        id: owner._id,
        fullname: owner.fullname,
        email: owner.email,
        avatar: owner.avatar,
        status: owner.status,
        agencyName: profile?.agencyName ?? "",
        city: profile?.city ?? "",
        certified: profile?.certified ?? false,
        identityVerified: identity?.verified ?? false,
      },
    },
  });
};

/**
 * One review, applied whole: the document decisions and the listing's verdict land in a
 * single write, because a document verdict only means anything alongside the listing's.
 * A listing can only carry the badge when every document behind it does, which is what
 * stops per-document review from being decoration.
 */
export const reviewListing = async (req: Request, res: Response): Promise<void> => {
  const { id } = listingIdSchema.parse(req.params);
  const { status, note, documents }: ReviewListingInput = req.body;

  const property = await Property.findById(id);

  if (!property) throw new AppError("No listing with that id.", 404);

  for (const decision of documents) {
    const doc = property.documents.find((d) => String(d._id) === decision.id);

    if (!doc) throw new AppError("That document is not on this listing.", 422);

    doc.status = decision.status;
    // The reason answers a flag, so it goes when the flag does.
    doc.reason = decision.status === "flagged" ? decision.reason : "";
  }

  if (status === "verified") {
    if (property.documents.length === 0)
      throw new AppError("A listing cannot be verified with no documents attached.", 422);

    if (property.documents.some((doc) => doc.status !== "verified"))
      throw new AppError("Every document has to be verified before the listing can be.", 422);
  }

  property.verification.status = status;
  property.verification.note = note;

  if (!property.isModified()) throw new AppError("Nothing changed in this review.", 409);

  property.verification.reviewedAt = new Date();
  property.verification.reviewedBy = req.user!._id;

  await property.save({ validateModifiedOnly: true });

  // The realtor learns the verdict here rather than by revisiting the console. The
  // flags travel with it: the outcome alone does not tell them what to fix.
  const owner = await User.findById(property.user).select("email fullname");

  if (owner)
    sendListingReviewed(
      owner.email,
      {
        id: String(property._id),
        ref: property.ref,
        title: property.title,
        city: property.address.city,
        state: property.address.state,
        realtor: owner.fullname,
      },
      status,
      note,
      property.documents
        .filter((doc) => doc.status === "flagged")
        .map((doc) => ({ name: doc.name, reason: doc.reason })),
    );

  const message =
    status === "verified"
      ? "Listing verified. The badge is live."
      : status === "disputed"
        ? "Listing disputed and pulled from search."
        : "Listing sent back for review.";

  res.status(200).json({
    status: "success",
    message,
    data: { property: detailedProperty(property) },
  });
};

/**
 * Put a realtor on a plan.
 *
 * This is how a paid tier is granted for now: a realtor pays by transfer, an admin
 * confirms it against the bank and records the reference in the note. It is the honest
 * shape of the thing until there is a gateway, and it is what makes the whole cap
 * testable without one.
 *
 * The period is derived from the cadence rather than taken from the request, and
 * Starter carries none at all: a free plan has nothing to renew and nothing to lapse
 * from, so leaving a stale end date on it would start a grace clock that means nothing.
 */
export const setRealtorSubscription = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);
  const { tier, cadence, note }: SetSubscriptionInput = req.body;

  const user = await User.findById(id);

  if (!user) throw new AppError("No user with that id.", 404);
  if (user.role !== "realtor")
    throw new AppError("That account is not a realtor.", 400);

  const subscription = await resolveSubscription(user._id);
  const period = isPaid(tier) ? periodFor(cadence) : undefined;

  subscription.tier = tier;
  subscription.cadence = cadence;
  subscription.status = "active";
  subscription.note = note ?? "";
  subscription.startedAt = subscription.startedAt ?? new Date();
  subscription.currentPeriodStart = period?.currentPeriodStart;
  subscription.currentPeriodEnd = period?.currentPeriodEnd;
  // Clearing the grace clock is the whole of reinstatement: a renewed account is
  // active from now, not part way through the window its lapse opened.
  subscription.graceEndsAt = undefined;

  await subscription.save({ validateModifiedOnly: true });

  // Both directions: an upgrade brings back everything a lapse hid, and a manual move
  // down puts the overflow away rather than leaving it public for free.
  await syncHiddenListings(user._id, subscription);

  const allowance = await listingAllowance(user._id, subscription);

  res.status(200).json({
    status: "success",
    message: `${user.fullname} is on the ${PLANS[tier].name} plan.`,
    data: {
      subscription: publicSubscription(subscription),
      plan: entitlements(subscription),
      allowance,
    },
  });
};

/* ------------------------------------------------------------------ *
 * The platform payment ledger
 * ------------------------------------------------------------------ */

interface LedgerRow {
  _id: Types.ObjectId;
  reference: string;
  tier?: Tier;
  cadence?: Cadence;
  amount: number;
  status: PaymentStatus;
  channel: string;
  cardLast4: string;
  paidAt?: Date;
  periodEnd?: Date;
  createdAt: Date;
  realtorId: Types.ObjectId;
  realtorName: string;
  realtorEmail: string;
  realtorAvatar: string;
}

interface LedgerPage {
  rows: LedgerRow[];
  total: { count: number }[];
  statuses: { _id: PaymentStatus; count: number }[];
  collected: { _id: null; total: number }[];
  thisMonth: { _id: null; total: number }[];
}

const ledgerRow = (row: LedgerRow) => ({
  id: row._id,
  reference: row.reference,
  tier: row.tier,
  cadence: row.cadence,
  amount: row.amount,
  status: row.status,
  channel: row.channel,
  cardLast4: row.cardLast4,
  paidAt: row.paidAt,
  periodEnd: row.periodEnd,
  createdAt: row.createdAt,
  realtor: {
    id: row.realtorId,
    fullname: row.realtorName,
    email: row.realtorEmail,
    avatar: row.realtorAvatar,
  },
});

/**
 * Every payment on the platform, and what they add up to.
 *
 * There is deliberately no MRR here. Nothing auto-renews, so a monthly recurring figure
 * would be a projection dressed as a measurement. What is reported instead is money that
 * actually arrived, plus how many plans are live and what those are worth a month, which
 * are three things that are true.
 *
 * The status match narrows `rows` and `total` only. The `statuses` branch counts the
 * whole set, and the two money branches carry their own fixed `paid` match, which is a
 * definition of revenue rather than a filter anyone chose.
 */
export const listPayments = async (req: Request, res: Response): Promise<void> => {
  const { q, status, page, limit } = listAdminPaymentsSchema.parse(req.query);

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all" ? [] : [{ $match: { status } }];

  const pipeline: PipelineStage[] = [
    // Realtor billing only. A seeker's inspection payment is escrow, not revenue, and
    // its payer is not a realtor; it gets its own view with the escrow console.
    { $match: { kind: { $ne: "inspection" } } },
    { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "realtor" } },
    { $unwind: "$realtor" },
    {
      $addFields: {
        realtorId: "$realtor._id",
        realtorName: "$realtor.fullname",
        realtorEmail: "$realtor.email",
        realtorAvatar: { $ifNull: ["$realtor.avatar", ""] },
      },
    },
  ];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [{ realtorName: pattern }, { realtorEmail: pattern }, { reference: pattern }],
      },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...statusMatch,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
      ],
      total: [...statusMatch, { $count: "count" }],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
      collected: [
        { $match: { status: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ],
      thisMonth: [
        { $match: { status: "paid", paidAt: { $gte: monthStart } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ],
    },
  });

  const [result] = await Payment.aggregate<LedgerPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts: Record<PaymentStatus | "all", number> = {
    all: 0,
    pending: 0,
    paid: 0,
    failed: 0,
  };

  for (const row of result?.statuses ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  // Live plans come off the subscriptions themselves, not the ledger: a plan is live
  // because its period has not run out, which no payment row knows on its own.
  //
  // Keyed on currentPeriodEnd rather than on status, and that distinction matters
  // twice. A cancelled plan still runs to the end of the period it paid for, so its
  // holder does hold a paid tier. And because the lifecycle advances lazily, a
  // subscription nobody has read since it expired still says "professional" in the
  // database: only the date is true without a read.
  const live = await Subscription.aggregate<{
    _id: Tier;
    count: number;
    ending: number;
  }>([
    { $match: { tier: { $ne: "starter" }, currentPeriodEnd: { $gt: new Date() } } },
    {
      $group: {
        _id: "$tier",
        count: { $sum: 1 },
        // Cancelled, so live now and gone at the period end.
        ending: {
          $sum: { $cond: [{ $eq: ["$status", "canceled"] }, 1, 0] },
        },
      },
    },
  ]);

  const plans = live.map((row) => ({
    tier: row._id,
    name: PLANS[row._id].name,
    count: row.count,
    ending: row.ending,
    monthly: PLANS[row._id].monthly,
  }));

  res.status(200).json({
    status: "success",
    data: {
      payments: rows.map(ledgerRow),
      counts,
      revenue: {
        collected: result?.collected[0]?.total ?? 0,
        thisMonth: result?.thisMonth[0]?.total ?? 0,
        activePlans: plans.reduce((sum, plan) => sum + plan.count, 0),
        // Of those, the ones that have been cancelled and will not come back.
        endingPlans: plans.reduce((sum, plan) => sum + plan.ending, 0),
        // What the live plans are worth a month. Not a forecast: none of them renew
        // on their own, so this says what is currently held, not what will arrive.
        monthlyValue: plans.reduce((sum, plan) => sum + plan.count * plan.monthly, 0),
        plans,
      },
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

/**
 * The admin's view of one payment, which carries more than the realtor's own.
 *
 * `flwId` and `flwRef` are here and deliberately not in `publicPayment`: they mean
 * nothing to the person who paid, and they are the only way an admin finds the same
 * transaction in Flutterwave's dashboard when a figure has to be reconciled.
 */
const adminPayment = (payment: PaymentDoc) => ({
  id: payment._id,
  reference: payment.reference,
  kind: payment.kind,
  tier: payment.tier,
  cadence: payment.cadence,
  amount: payment.amount,
  currency: payment.currency,
  status: payment.status,
  channel: payment.channel,
  cardBrand: payment.cardBrand,
  cardLast4: payment.cardLast4,
  flwId: payment.flwId,
  flwRef: payment.flwRef,
  failureReason: payment.failureReason,
  paidAt: payment.paidAt,
  periodStart: payment.periodStart,
  periodEnd: payment.periodEnd,
  createdAt: payment.createdAt,
  updatedAt: payment.updatedAt,
});

/**
 * One payment in full, with the account behind it and the plan it bought.
 *
 * Keyed on the reference rather than the id, because that is the string an admin has in
 * front of them: it is on the realtor's receipt and it is the `tx_ref` in Flutterwave.
 */
export const getPayment = async (req: Request, res: Response): Promise<void> => {
  const { reference } = paymentReferenceSchema.parse(req.params);

  const payment = await Payment.findOne({ reference });

  if (!payment) throw new AppError("No payment with that reference.", 404);

  const realtor = await User.findById(payment.user);

  if (!realtor) throw new AppError("That payment has no account behind it.", 404);

  // Reading it advances the lifecycle, which is the point: the admin should see where
  // the clock actually stands, not the last state someone else's read happened to leave.
  const subscription = await resolveSubscription(realtor._id);
  const allowance = await listingAllowance(realtor._id, subscription);

  // What else this realtor has paid, so a disputed figure can be read in context.
  const history = await Payment.find({ user: realtor._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(10);

  res.status(200).json({
    status: "success",
    data: {
      payment: adminPayment(payment),
      realtor: {
        id: realtor._id,
        fullname: realtor.fullname,
        email: realtor.email,
        phone: realtor.phone,
        avatar: realtor.avatar,
        status: realtor.status,
        createdAt: realtor.createdAt,
      },
      subscription: publicSubscription(subscription),
      plan: entitlements(subscription),
      allowance,
      history: history.map(adminPayment),
    },
  });
};

interface VirtualAccountRow {
  _id: Types.ObjectId;
  accountNumber: string;
  accountName: string;
  bankName: string;
  currency: string;
  status: AccountStatus;
  activatedAt?: Date;
  createdAt: Date;
  realtorId: Types.ObjectId;
  realtorName: string;
  realtorEmail: string;
  realtorAvatar: string;
  realtorStatus: IUser["status"];
}

interface VirtualAccountPage {
  rows: VirtualAccountRow[];
  total: { count: number }[];
  statuses: { _id: AccountStatus; count: number }[];
}

const virtualAccountRow = (row: VirtualAccountRow) => ({
  id: row._id,
  accountNumber: row.accountNumber,
  accountName: row.accountName,
  bankName: row.bankName,
  currency: row.currency,
  status: row.status,
  activatedAt: row.activatedAt,
  createdAt: row.createdAt,
  realtor: {
    id: row.realtorId,
    fullname: row.realtorName,
    email: row.realtorEmail,
    avatar: row.realtorAvatar,
    status: row.realtorStatus,
  },
});

/** Realtor accounts only: the escrow and revenue house accounts belong to nobody. */
export const listVirtualAccounts = async (req: Request, res: Response): Promise<void> => {
  const { q, status, page, limit } = listVirtualAccountsSchema.parse(req.query);

  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all" ? [] : [{ $match: { status } }];

  const pipeline: PipelineStage[] = [
    { $match: { kind: "realtor" } },
    { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "realtor" } },
    { $unwind: "$realtor" },
    {
      $addFields: {
        realtorId: "$realtor._id",
        realtorName: "$realtor.fullname",
        realtorEmail: "$realtor.email",
        realtorAvatar: { $ifNull: ["$realtor.avatar", ""] },
        realtorStatus: "$realtor.status",
      },
    },
  ];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [{ realtorName: pattern }, { realtorEmail: pattern }, { accountNumber: pattern }],
      },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...statusMatch,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
      ],
      total: [...statusMatch, { $count: "count" }],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    },
  });

  const [result] = await VirtualAccount.aggregate<VirtualAccountPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts: Record<AccountStatus | "all", number> = { all: 0, active: 0, pending: 0 };

  for (const row of result?.statuses ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  res.status(200).json({
    status: "success",
    data: {
      accounts: rows.map(virtualAccountRow),
      counts,
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

// Its own endpoint rather than part of getUser, so a Planbok outage fails this panel
// and not the whole realtor page.
export const getRealtorVirtualAccount = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);

  const realtor = await User.findById(id);

  if (!realtor || realtor.role !== "realtor") throw new AppError("No realtor with that id.", 404);

  const account = await VirtualAccount.findOne({ user: realtor._id });

  const balance =
    account?.status === "active" && account.planbokId ? await getBalance(account.planbokId) : null;

  res.status(200).json({
    status: "success",
    data: {
      account: account && {
        ...publicVirtualAccount(account),
        consentedAt: account.consentedAt,
        createdAt: account.createdAt,
      },
      balance,
    },
  });
};

interface WalletRow {
  _id: Types.ObjectId;
  address: string;
  blockchain: string;
  status: WalletStatus;
  activatedAt?: Date;
  createdAt: Date;
  realtorId: Types.ObjectId;
  realtorName: string;
  realtorEmail: string;
  realtorAvatar: string;
  realtorStatus: IUser["status"];
}

interface WalletPage {
  rows: WalletRow[];
  total: { count: number }[];
  statuses: { _id: WalletStatus; count: number }[];
}

const walletRow = (row: WalletRow) => ({
  id: row._id,
  address: row.address,
  blockchain: row.blockchain,
  status: row.status,
  activatedAt: row.activatedAt,
  createdAt: row.createdAt,
  realtor: {
    id: row.realtorId,
    fullname: row.realtorName,
    email: row.realtorEmail,
    avatar: row.realtorAvatar,
    status: row.realtorStatus,
  },
});

export const listWallets = async (req: Request, res: Response): Promise<void> => {
  const { q, status, page, limit } = listWalletsSchema.parse(req.query);

  const statusMatch: PipelineStage.FacetPipelineStage[] =
    status === "all" ? [] : [{ $match: { status } }];

  const pipeline: PipelineStage[] = [
    { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "realtor" } },
    { $unwind: "$realtor" },
    {
      $addFields: {
        realtorId: "$realtor._id",
        realtorName: "$realtor.fullname",
        realtorEmail: "$realtor.email",
        realtorAvatar: { $ifNull: ["$realtor.avatar", ""] },
        realtorStatus: "$realtor.status",
      },
    },
  ];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: { $or: [{ realtorName: pattern }, { realtorEmail: pattern }, { address: pattern }] },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...statusMatch,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
      ],
      total: [...statusMatch, { $count: "count" }],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    },
  });

  const [result] = await Wallet.aggregate<WalletPage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;

  const counts: Record<WalletStatus | "all", number> = { all: 0, active: 0, pending: 0 };

  for (const row of result?.statuses ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  res.status(200).json({
    status: "success",
    data: {
      wallets: rows.map(walletRow),
      counts,
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

export const getRealtorWallet = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);

  const realtor = await User.findById(id);

  if (!realtor || realtor.role !== "realtor") throw new AppError("No realtor with that id.", 404);

  const wallet = await Wallet.findOne({ user: realtor._id });

  res.status(200).json({
    status: "success",
    data: { wallet: wallet && { ...publicWallet(wallet), createdAt: wallet.createdAt } },
  });
};

/** The statement the realtor sees on their own dashboard, read by an admin. */
export const getRealtorStatement = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);
  const query = listStatementSchema.parse(req.query);

  const realtor = await User.findById(id).select("role");

  if (!realtor || realtor.role !== "realtor") throw new AppError("No realtor with that id.", 404);

  res.status(200).json({ status: "success", data: await buildStatement(realtor._id, query) });
};

// Apart from getRealtorWallet, so a Planbok outage fails the balance and not the address.
export const getRealtorWalletBalances = async (req: Request, res: Response): Promise<void> => {
  const { id } = userIdSchema.parse(req.params);

  const realtor = await User.findById(id);

  if (!realtor || realtor.role !== "realtor") throw new AppError("No realtor with that id.", 404);

  const wallet = await Wallet.findOne({ user: realtor._id });

  const balances =
    wallet?.status === "active" && wallet.planbokId ? (await getWalletBalances(wallet.planbokId)).map(publicBalance) : null;

  res.status(200).json({ status: "success", data: { balances } });
};

/* ------------------------------------------------------------------ *
 * Disputes: paid viewings whose two sides disagree. The money is frozen until an
 * admin decides; the decision is carried out by the escrow service.
 * ------------------------------------------------------------------ */

interface DisputeRow {
  _id: Types.ObjectId;
  slot: Date;
  escrow: IInspection["escrow"];
  state: DisputeState;
  property: { _id: Types.ObjectId; title: string; ref: string };
  seeker: { _id: Types.ObjectId; fullname: string; email: string; avatar?: string };
  realtor: { _id: Types.ObjectId; fullname: string; email: string; avatar?: string };
}

interface DisputePage {
  rows: DisputeRow[];
  total: { count: number }[];
  states: { _id: DisputeState; count: number }[];
}

const party = (person: DisputeRow["seeker"]) => ({
  id: person._id,
  fullname: person.fullname,
  email: person.email,
  avatar: person.avatar ?? "",
});

const disputeRow = (row: DisputeRow) => ({
  id: row._id,
  slot: row.slot,
  state: row.state,
  property: { id: row.property._id, title: row.property.title, ref: row.property.ref },
  seeker: party(row.seeker),
  realtor: party(row.realtor),
  fee: row.escrow.fee,
  total: row.escrow.fee + row.escrow.commission,
  reason: row.escrow.dispute.reason,
  openedAt: row.escrow.dispute.openedAt,
  outcome: row.escrow.dispute.outcome,
  decidedAt: row.escrow.dispute.decidedAt,
});

/**
 * Every viewing that has ever been disputed, open first by default. The state filter
 * narrows `rows` and `total` only; the `states` branch counts the whole set.
 */
export const listDisputes = async (req: Request, res: Response): Promise<void> => {
  const { q, state, page, limit } = listDisputesSchema.parse(req.query);

  const stateMatch: PipelineStage.FacetPipelineStage[] =
    state === "all" ? [] : [{ $match: { state } }];

  const person = (from: string) => [
    { $lookup: { from: "users", localField: from, foreignField: "_id", as: from } },
    { $unwind: `$${from}` },
  ];

  const pipeline: PipelineStage[] = [
    { $match: { "escrow.dispute.openedAt": { $exists: true } } },
    {
      $addFields: {
        state: { $cond: [{ $eq: ["$escrow.status", "disputed"] }, "open", "decided"] },
      },
    },
    { $lookup: { from: "properties", localField: "property", foreignField: "_id", as: "property" } },
    { $unwind: "$property" },
    ...person("seeker"),
    ...person("realtor"),
  ];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [
          { "property.title": pattern },
          { "property.ref": pattern },
          { "seeker.fullname": pattern },
          { "seeker.email": pattern },
          { "realtor.fullname": pattern },
          { "realtor.email": pattern },
        ],
      },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...stateMatch,
        { $sort: { "escrow.dispute.openedAt": -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
      ],
      total: [...stateMatch, { $count: "count" }],
      states: [{ $group: { _id: "$state", count: { $sum: 1 } } }],
    },
  });

  const [result] = await Inspection.aggregate<DisputePage>(pipeline);

  const rows = result?.rows ?? [];
  const total = result?.total[0]?.count ?? 0;
  const counts: Record<DisputeState | "all", number> = { all: 0, open: 0, decided: 0 };

  for (const row of result?.states ?? []) {
    counts[row._id] += row.count;
    counts.all += row.count;
  }

  res.status(200).json({
    status: "success",
    data: {
      disputes: rows.map(disputeRow),
      counts,
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

/** One dispute in full: the booking, both people, the listing and the payment. */
const disputeDetail = async (inspection: InspectionDoc) => {
  const [property, seeker, realtor, payment] = await Promise.all([
    Property.findById(inspection.property),
    User.findById(inspection.seeker),
    User.findById(inspection.realtor),
    Payment.findById(inspection.escrow.payment).select("reference channel paidAt"),
  ]);

  if (!property || !seeker || !realtor)
    throw new AppError("This dispute's booking is missing its listing or a party.", 404);

  const contact = (user: UserDoc) => ({ ...personCard(user), email: user.email });

  return {
    inspection: inspectionRecord(inspection),
    property: listingCard(property),
    seeker: contact(seeker),
    realtor: contact(realtor),
    payment: payment && {
      reference: payment.reference,
      channel: payment.channel,
      paidAt: payment.paidAt,
    },
  };
};

const findDispute = async (id: string): Promise<InspectionDoc> => {
  const inspection = await Inspection.findById(id);

  if (!inspection?.escrow.dispute.openedAt) throw new AppError("No dispute with that id.", 404);

  return inspection;
};

export const getDispute = async (req: Request, res: Response): Promise<void> => {
  const { id } = inspectionIdSchema.parse(req.params);

  res.status(200).json({
    status: "success",
    data: await disputeDetail(await findDispute(id)),
  });
};

export const decideDisputeHandler = async (req: Request, res: Response): Promise<void> => {
  const { id } = inspectionIdSchema.parse(req.params);
  const { outcome, note, realtorShare }: DecideDisputeInput = req.body;

  const inspection = await findDispute(id);

  if (inspection.escrow.status !== "disputed")
    throw new AppError("This dispute has already been decided.", 409);

  if (outcome === "split" && (realtorShare ?? 0) >= inspection.escrow.fee)
    throw new AppError(
      `A split gives the realtor less than the full ₦${inspection.escrow.fee.toLocaleString("en-NG")} fee. Use release for all of it.`,
      422,
    );

  const decided = await decideDispute(inspection._id, outcome, note, realtorShare);

  if (!decided) throw new AppError("This dispute has already been decided.", 409);

  res.status(200).json({
    status: "success",
    message: "Decision recorded. Both sides have been told.",
    data: await disputeDetail(decided),
  });
};

/* ------------------------------------------------------------------ *
 * Property requests: the seeker waitlist, as a queue to contact and as
 * the demand figures the realtor pitch is built on.
 * ------------------------------------------------------------------ */

/** Closed wins over expired: a seeker who found a place is not "still waiting". */
const requestState = {
  $switch: {
    branches: [
      { case: { $eq: ["$status", "closed"] }, then: "closed" },
      { case: { $lte: ["$expiresAt", "$$NOW"] }, then: "expired" },
    ],
    default: "live",
  },
};

/** Grouped counts as one object keyed by value, the shape every pill row reads. */
const tally = <K extends string>(groups: { _id: K; count: number }[] = []) =>
  Object.fromEntries(groups.map((group) => [group._id, group.count])) as Partial<
    Record<K, number>
  >;

interface RequestRow {
  _id: Types.ObjectId;
  intent: RequestIntent;
  category: string;
  type?: string;
  city: RequestCity;
  areas: string[];
  budgetMin?: number;
  budgetMax: number;
  bedrooms?: number;
  timeline: RequestTimeline;
  notes: string;
  state: RequestState;
  expiresAt: Date;
  createdAt: Date;
  seeker: Pick<IUser, "fullname" | "email" | "phone" | "avatar" | "emailVerified"> & {
    _id: Types.ObjectId;
  };
  whatsapp: string;
  contactMeans: string;
}

interface RequestPage {
  rows: RequestRow[];
  total: { count: number }[];
  states: { _id: RequestState; count: number }[];
  cities: { _id: RequestCity; count: number }[];
  intents: { _id: RequestIntent; count: number }[];
}

const requestRow = (row: RequestRow) => ({
  id: row._id,
  ref: requestRef(String(row._id)),
  intent: row.intent,
  category: row.category,
  type: row.type,
  city: row.city,
  areas: row.areas,
  budgetMin: row.budgetMin,
  budgetMax: row.budgetMax,
  bedrooms: row.bedrooms,
  timeline: row.timeline,
  notes: row.notes,
  state: row.state,
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
  // Contact details are the point of this list: the seeker consented to be reached
  // about matching homes, and this is where the admin reaches them from.
  seeker: {
    id: row.seeker._id,
    fullname: row.seeker.fullname,
    email: row.seeker.email,
    phone: row.seeker.phone ?? "",
    whatsapp: row.whatsapp,
    contactMeans: row.contactMeans,
    avatar: row.seeker.avatar,
    verified: row.seeker.emailVerified,
  },
});

/** The state, the seeker and their contact preferences, shared by the list and the detail. */
const requestJoins: PipelineStage[] = [
  { $addFields: { state: requestState } },
  { $lookup: { from: "users", localField: "seeker", foreignField: "_id", as: "seeker" } },
  // A request whose account is gone has nobody to notify, so it drops out.
  { $unwind: "$seeker" },
  {
    $lookup: {
      from: "profiles",
      localField: "seeker._id",
      foreignField: "user",
      as: "profile",
    },
  },
  { $unwind: { path: "$profile", preserveNullAndEmptyArrays: true } },
  {
    $addFields: {
      whatsapp: { $ifNull: ["$profile.whatsapp", ""] },
      contactMeans: { $ifNull: ["$profile.contactMeans", ""] },
    },
  },
];

const requestProjection = {
  intent: 1,
  category: 1,
  type: 1,
  city: 1,
  areas: 1,
  budgetMin: 1,
  budgetMax: 1,
  bedrooms: 1,
  timeline: 1,
  notes: 1,
  state: 1,
  expiresAt: 1,
  createdAt: 1,
  whatsapp: 1,
  contactMeans: 1,
  "seeker._id": 1,
  "seeker.fullname": 1,
  "seeker.email": 1,
  "seeker.phone": 1,
  "seeker.avatar": 1,
  "seeker.emailVerified": 1,
};

export const listRequests = async (req: Request, res: Response): Promise<void> => {
  const { q, state, city, intent, page, limit } = listRequestsSchema.parse(req.query);

  // Every filter here is also a count dimension, so the count branches carry none of
  // them: choosing Lagos must not zero the Abuja pill it was chosen beside.
  const filters: PipelineStage.FacetPipelineStage[] = [];
  if (state !== "all") filters.push({ $match: { state } });
  if (city !== "all") filters.push({ $match: { city } });
  if (intent !== "all") filters.push({ $match: { intent } });

  const pipeline: PipelineStage[] = [...requestJoins];

  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    pipeline.push({
      $match: {
        $or: [
          { "seeker.fullname": pattern },
          { "seeker.email": pattern },
          { "seeker.phone": pattern },
          { areas: pattern },
        ],
      },
    });
  }

  pipeline.push({
    $facet: {
      rows: [
        ...filters,
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: requestProjection },
      ],
      total: [...filters, { $count: "count" }],
      states: [{ $group: { _id: "$state", count: { $sum: 1 } } }],
      cities: [{ $group: { _id: "$city", count: { $sum: 1 } } }],
      intents: [{ $group: { _id: "$intent", count: { $sum: 1 } } }],
    },
  });

  const [result] = await PropertyRequest.aggregate<RequestPage>(pipeline);

  const total = result?.total[0]?.count ?? 0;

  res.status(200).json({
    status: "success",
    data: {
      requests: (result?.rows ?? []).map(requestRow),
      counts: {
        states: tally(result?.states),
        cities: tally(result?.cities),
        intents: tally(result?.intents),
      },
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
};

/** One request, plus how many live ones its seeker holds against the cap of three. */
export const getRequest = async (req: Request, res: Response): Promise<void> => {
  const { id } = requestIdSchema.parse(req.params);

  const [row] = await PropertyRequest.aggregate<RequestRow>([
    { $match: { _id: new Types.ObjectId(id) } },
    ...requestJoins,
    { $project: requestProjection },
  ]);

  if (!row) throw new AppError("No request with that id.", 404);

  const seekerLive = await PropertyRequest.countDocuments({
    seeker: row.seeker._id,
    status: "active",
    expiresAt: trusted({ $gt: new Date() }),
  });

  res.status(200).json({
    status: "success",
    data: { request: { ...requestRow(row), seekerLive } },
  });
};

interface DemandResult {
  totals: { requests: number; seekers: number }[];
  cities: { _id: RequestCity; count: number }[];
  intents: { _id: RequestIntent; count: number }[];
  timelines: { _id: RequestTimeline; count: number }[];
  segments: {
    _id: { city: RequestCity; intent: RequestIntent; kind: string };
    count: number;
    budgetMedian: number;
    budgetLow: number;
    budgetHigh: number;
  }[];
  areas: { _id: { city: RequestCity; key: string }; name: string; count: number }[];
}

const SEGMENTS_MAX = 50;
const DEMAND_AREAS_MAX = 20;

/**
 * The figures a realtor is pitched with, so they count only demand that is real today:
 * live requests from seekers who verified their email and are not suspended. Budgets
 * are the stated maximum, summarised per segment; a segment shares one intent, so its
 * budgets share one period (a year, a night or a total).
 */
export const getRequestDemand = async (_req: Request, res: Response): Promise<void> => {
  const [result] = await PropertyRequest.aggregate<DemandResult>([
    { $match: { status: "active", $expr: { $gt: ["$expiresAt", "$$NOW"] } } },
    { $lookup: { from: "users", localField: "seeker", foreignField: "_id", as: "seeker" } },
    { $unwind: "$seeker" },
    { $match: { "seeker.emailVerified": true, "seeker.status": "active" } },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              requests: { $sum: 1 },
              seekers: { $addToSet: "$seeker._id" },
            },
          },
          { $project: { _id: 0, requests: 1, seekers: { $size: "$seekers" } } },
        ],
        cities: [{ $group: { _id: "$city", count: { $sum: 1 } } }],
        intents: [{ $group: { _id: "$intent", count: { $sum: 1 } } }],
        timelines: [{ $group: { _id: "$timeline", count: { $sum: 1 } } }],
        segments: [
          {
            $group: {
              _id: {
                city: "$city",
                intent: "$intent",
                kind: { $ifNull: ["$type", "$category"] },
              },
              count: { $sum: 1 },
              budgetMedian: { $median: { input: "$budgetMax", method: "approximate" } },
              budgetLow: { $min: "$budgetMax" },
              budgetHigh: { $max: "$budgetMax" },
            },
          },
          { $sort: { count: -1, "_id.city": 1, "_id.intent": 1, "_id.kind": 1 } },
          { $limit: SEGMENTS_MAX },
        ],
        // Case-folded so "Lekki" and "lekki" are one area; the first spelling is shown.
        areas: [
          { $unwind: "$areas" },
          {
            $group: {
              _id: { city: "$city", key: { $toLower: "$areas" } },
              name: { $first: "$areas" },
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1, "_id.key": 1 } },
          { $limit: DEMAND_AREAS_MAX },
        ],
      },
    },
  ]);

  res.status(200).json({
    status: "success",
    data: {
      requests: result?.totals[0]?.requests ?? 0,
      seekers: result?.totals[0]?.seekers ?? 0,
      cities: tally(result?.cities),
      intents: tally(result?.intents),
      timelines: tally(result?.timelines),
      segments: (result?.segments ?? []).map((segment) => ({
        city: segment._id.city,
        intent: segment._id.intent,
        kind: segment._id.kind,
        count: segment.count,
        budgetMedian: segment.budgetMedian,
        budgetLow: segment.budgetLow,
        budgetHigh: segment.budgetHigh,
      })),
      areas: (result?.areas ?? []).map((area) => ({
        city: area._id.city,
        name: area.name,
        count: area.count,
      })),
    },
  });
};
