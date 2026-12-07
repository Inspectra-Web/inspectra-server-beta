import type { Request, Response } from "express";

import envConfig from "../config/env.config.js";
import AppError from "../error/app.error.js";
import Identity from "../models/identity.model.js";
import Profile, { publicProfile, type ProfileDoc } from "../models/profile.model.js";
import Property from "../models/property.model.js";
import User, { publicUser, type UserDoc } from "../models/user.model.js";
import {
  composeName,
  ensureProfile,
  listingEligibility,
  REVIEWED_FIELDS,
  syncReview,
} from "../services/profile.service.js";
import {
  listingAllowance,
  resolveSubscription,
} from "../services/subscription.service.js";
import { destroyAvatar, uploadAvatar } from "../services/upload.service.js";
import {
  REALTOR_FIELDS,
  SEEKER_FIELDS,
  savedListingSchema,
  type UpdateProfileInput,
} from "../validators/profile.validator.js";

const forbiddenFor = (role: string) => {
  if (role === "realtor") return SEEKER_FIELDS;
  if (role === "seeker") return REALTOR_FIELDS;
  return [...REALTOR_FIELDS, ...SEEKER_FIELDS];
};

/**
 * What stands between this realtor and their next listing: the profile and identity
 * gate, plus how much of the plan's allowance is already spoken for. Both travel
 * together because the composer asks one question, "can I list now", and an answer
 * split across two endpoints is an answer the gate can render half of.
 */
const realtorListing = async (user: UserDoc, profile: ProfileDoc) => {
  const [identity, subscription] = await Promise.all([
    Identity.findOne({ user: user._id }),
    resolveSubscription(user._id),
  ]);

  return {
    ...listingEligibility(user, profile, identity),
    allowance: await listingAllowance(user._id, subscription),
  };
};

/**
 * The account envelope. Only a realtor can list, so only a realtor is told whether
 * they may yet, and the console reads that rather than re-deriving the rule from the
 * fields it happens to render. The update emits it too: filling the profile in is the
 * moment the answer changes, so the reply carries the new one.
 */
const accountPayload = async (user: UserDoc, profile: ProfileDoc) => ({
  user: publicUser(user),
  profile: publicProfile(profile),
  listing: user.role === "realtor" ? await realtorListing(user, profile) : undefined,
});

export const getMyProfile = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;
  const profile = await ensureProfile(user);

  res.status(200).json({ status: "success", data: await accountPayload(user, profile) });
};

export const updateMyProfile = async (req: Request, res: Response): Promise<void> => {
  const body: UpdateProfileInput = req.body;
  const user = req.user!;

  const offending = forbiddenFor(user.role).filter((field) => field in body);

  if (offending.length)
    throw new AppError(
      `These fields are not available on your account: ${offending.join(", ")}`,
      403,
    );

  const profile = await ensureProfile(user);

  const nameParts: ("firstName" | "middleName" | "lastName")[] = [
    "firstName",
    "middleName",
    "lastName",
  ];
  const renamed = nameParts.some(
    (part) => body[part] !== undefined && body[part].trim() !== profile[part].trim(),
  );
  // Setting it for the first time is not a change: profiles verified before it existed have none.
  const redated =
    body.dateOfBirth !== undefined &&
    profile.dateOfBirth !== undefined &&
    body.dateOfBirth.getTime() !== profile.dateOfBirth.getTime();

  // Filling in a blank one is not a change, so a realtor verified before it was required can add it.
  const replaces = (next: string | undefined, current: string | undefined) =>
    next !== undefined && !!current?.trim() && next.trim() !== current.trim();
  const rephoned = replaces(body.phone, user.phone);
  const readdressed = replaces(body.address, profile.address);

  const identity =
    renamed || redated || rephoned || readdressed
      ? await Identity.findOne({ user: user._id }, { ninVerified: 1, verified: 1 })
      : null;

  // Names lock at full verification; the BVN step refuses a profile renamed after the NIN step.
  if (renamed && identity?.verified)
    throw new AppError("Your name is locked to your verified identity.", 409);

  if (redated && (identity?.ninVerified || identity?.verified))
    throw new AppError("Your date of birth is locked to your verified NIN.", 409);

  if ((rephoned || readdressed) && identity?.verified)
    throw new AppError(
      `Your ${rephoned ? "phone number" : "home address"} is locked once your identity is verified. Contact ${envConfig.SUPPORT_EMAIL} to change it.`,
      409,
    );

  const { phone, ...profileFields } = body;

  const updated = await Profile.findOneAndUpdate({ user: user._id }, profileFields, {
    returnDocument: "after",
    runValidators: true,
  });

  if (!updated) throw new AppError("Your profile could not be found.", 404);

  const userFields: Record<string, unknown> = {};

  if (phone !== undefined) userFields.phone = phone;

  if (["firstName", "middleName", "lastName"].some((part) => part in body))
    userFields.fullname = composeName({
      firstName: body.firstName ?? profile.firstName,
      middleName: body.middleName ?? profile.middleName,
      lastName: body.lastName ?? profile.lastName,
    });

  // Read back rather than assigning in memory: the schema lowercases fullname.
  const nextUser = Object.keys(userFields).length
    ? ((await User.findByIdAndUpdate(user._id, userFields, {
        returnDocument: "after",
        runValidators: true,
      })) ?? user)
    : user;

  const contentChanged = REVIEWED_FIELDS.some(
    (field) => body[field] !== undefined && body[field].trim() !== profile[field].trim(),
  );
  const reviewed = await syncReview(nextUser, updated, contentChanged);

  res.status(200).json({
    status: "success",
    message: "Profile updated.",
    data: await accountPayload(nextUser, reviewed),
  });
};

export const updateMyAvatar = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;

  if (!req.file) throw new AppError("Choose an image to upload.", 400);

  const { url, publicId } = await uploadAvatar(req.file.buffer);
  const replaced = user.avatarId;

  const updated = await User.findByIdAndUpdate(
    user._id,
    { avatar: url, avatarId: publicId },
    { returnDocument: "after", runValidators: true },
  );

  // Only once the new image is stored: a failed delete must not leave the
  // account pointing at nothing.
  if (replaced) await destroyAvatar(replaced);

  // The photo is public content: an approved profile goes back to review.
  await syncReview(updated ?? user, await ensureProfile(user), true);

  res.status(200).json({
    status: "success",
    message: "Photo updated.",
    data: { user: publicUser(updated ?? user) },
  });
};

export const deleteMyAvatar = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;
  const replaced = user.avatarId;

  const updated = await User.findByIdAndUpdate(
    user._id,
    { avatar: "", avatarId: "" },
    { returnDocument: "after", runValidators: true },
  );

  if (replaced) await destroyAvatar(replaced);

  // Removing nothing changes nothing a buyer sees.
  if (user.avatar) await syncReview(updated ?? user, await ensureProfile(user), true);

  res.status(200).json({
    status: "success",
    message: "Photo removed.",
    data: { user: publicUser(updated ?? user) },
  });
};

/* ------------------------------------------------------------------ *
 * The shortlist. Ids only: the listings themselves come from the marketplace
 * browse, which already shapes a card and applies the public gate, so a saved
 * listing whose realtor was suspended drops out of the page without this
 * endpoint having to know anything about that.
 * ------------------------------------------------------------------ */

const savedIds = (profile: ProfileDoc): string[] =>
  profile.savedListings.map((id) => String(id));

export const listSaved = async (req: Request, res: Response): Promise<void> => {
  const profile = await ensureProfile(req.user!);

  res.status(200).json({
    status: "success",
    data: { ids: savedIds(profile) },
  });
};

export const saveListing = async (req: Request, res: Response): Promise<void> => {
  const { id } = savedListingSchema.parse(req.params);

  const property = await Property.findById(id).select("_id");

  if (!property) throw new AppError("No listing with that id.", 404);

  const profile = await ensureProfile(req.user!);

  // Saving twice is the same shortlist, so it answers 200 rather than a 409: a heart
  // clicked from two tabs is not an error the reader needs to hear about.
  if (!profile.savedListings.some((saved) => saved.equals(property._id))) {
    profile.savedListings.push(property._id);
    await profile.save({ validateModifiedOnly: true });
  }

  res.status(200).json({
    status: "success",
    message: "Saved.",
    data: { ids: savedIds(profile) },
  });
};

export const unsaveListing = async (req: Request, res: Response): Promise<void> => {
  const { id } = savedListingSchema.parse(req.params);

  const profile = await ensureProfile(req.user!);
  const before = profile.savedListings.length;

  profile.savedListings = profile.savedListings.filter((saved) => String(saved) !== id);

  // No existence check on the listing: a saved property that was since deleted still
  // has to be removable, which a 404 here would prevent.
  if (profile.savedListings.length !== before)
    await profile.save({ validateModifiedOnly: true });

  res.status(200).json({
    status: "success",
    message: "Removed from saved.",
    data: { ids: savedIds(profile) },
  });
};
