import type { IdentityDoc } from "../models/identity.model.js";
import Profile, { type ProfileDoc, type ReviewStatus } from "../models/profile.model.js";
import User, { type UserDoc } from "../models/user.model.js";

const capitalize = (word: string): string =>
  word ? `${word[0]!.toUpperCase()}${word.slice(1)}` : "";

export const splitName = (
  fullname: string,
): { firstName: string; middleName: string; lastName: string } => {
  const parts = fullname.split(/\s+/).filter(Boolean).map(capitalize);

  if (parts.length === 0) return { firstName: "", middleName: "", lastName: "" };

  return {
    firstName: parts[0]!,
    middleName: parts.slice(1, -1).join(" "),
    lastName: parts.length > 1 ? parts[parts.length - 1]! : "",
  };
};

export const composeName = (parts: {
  firstName: string;
  middleName: string;
  lastName: string;
}): string =>
  [parts.firstName, parts.middleName, parts.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");

export const words = (value: string): string[] =>
  value
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .split(" ")
    .filter(Boolean);

/** Every name on the record has to appear on the account. Middle names are ignored. */
export const namesMatch = (record: string[], fullname: string): boolean => {
  const account = words(fullname);

  return record.length > 0 && record.every((name) => account.includes(name));
};

export interface PersonName {
  first: string;
  middle: string;
  last: string;
}

/**
 * NIN against BVN. The surname must be equal; the given names may come in either order,
 * because the two registries often store the same person's first and middle names swapped.
 * When one record has no middle name, its first name only has to appear on the other.
 * Spelling is still exact.
 */
export const sameLegalName = (a: PersonName, b: PersonName): boolean => {
  const surname = words(a.last).join(" ");
  if (!surname || surname !== words(b.last).join(" ")) return false;

  const given = (name: PersonName) => words(`${name.first} ${name.middle}`).sort();

  if (a.middle.trim() && b.middle.trim()) return given(a).join(" ") === given(b).join(" ");

  const [shorter, longer] = a.middle.trim() ? [b, a] : [a, b];
  const first = words(shorter.first);

  return first.length > 0 && first.every((name) => given(longer).includes(name));
};

export const ensureProfile = async (user: UserDoc): Promise<ProfileDoc> => {
  const existing = await Profile.findOne({ user: user._id });
  if (existing) return existing;

  let profile: ProfileDoc;

  try {
    profile = await Profile.create({ user: user._id, ...splitName(user.fullname) });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      const raced = await Profile.findOne({ user: user._id });
      if (raced) return raced;
    }

    throw error;
  }

  await User.updateOne({ _id: user._id }, { $set: { profile: profile._id } });
  user.profile = profile._id;

  return profile;
};

/** Whether a realtor may put a property on the platform, and what is stopping them. */
export interface ListingEligibility {
  ready: boolean;
  missing: string[];
}

/**
 * The two gates on listing: a profile that has actually been filled in, and an
 * identity check that passed.
 *
 * The profile fields are not an arbitrary set. Each is something a buyer reads on the
 * listing or needs in order to reach the person behind it, which is the whole point:
 * a verified property hanging off a blank profile is half a promise kept. agencyName is
 * deliberately out, because an independent realtor has no agency to name.
 *
 * Pure, and given everything it reads. The composer's gate and the profile endpoint
 * that renders it both call this, and a rule enforced in one place and described in
 * another is a rule that drifts.
 */
export const listingEligibility = (
  user: UserDoc,
  profile: ProfileDoc,
  identity: IdentityDoc | null,
): ListingEligibility => {
  const missing = profileGaps(user, profile);

  // Only once the fields are in: until then the gaps above already say what to do.
  if (!missing.length && profile.review.status !== "approved") missing.push(APPROVAL);
  if (!identity?.verified) missing.push("a verified identity");

  return { ready: missing.length === 0, missing };
};

/** The listing gate's wording for the admin review, matched by the client's gate panel. */
export const APPROVAL = "an approved profile";

/** What buyers read on a public profile. Changing one after approval sends it back to review. */
export const REVIEWED_FIELDS: ("bio" | "agencyName" | "agencyAddress")[] = [
  "bio",
  "agencyName",
  "agencyAddress",
];

/**
 * Where a realtor's review goes after a save or a photo change. A complete profile that
 * is not under review is submitted (a rejected one included: saving is the resubmission);
 * an approved one goes back to review only when its public content changed; a profile
 * that is no longer complete falls back to incomplete. Null means no move.
 */
const nextReview = (
  current: ReviewStatus,
  complete: boolean,
  contentChanged: boolean,
): ReviewStatus | null => {
  if (!complete) return current === "incomplete" ? null : "incomplete";
  if (current === "incomplete" || current === "rejected") return "pending";
  if (current === "approved" && contentChanged) return "pending";

  return null;
};

/** Applies nextReview to a realtor's profile and returns the profile as it now stands. */
export const syncReview = async (
  user: UserDoc,
  profile: ProfileDoc,
  contentChanged: boolean,
): Promise<ProfileDoc> => {
  if (user.role !== "realtor") return profile;

  const status = nextReview(
    profile.review.status,
    profileGaps(user, profile).length === 0,
    contentChanged,
  );

  if (!status) return profile;

  const synced = await Profile.findOneAndUpdate(
    // Conditional on the status read, so a verdict landing in between is not overwritten.
    { _id: profile._id, "review.status": profile.review.status },
    {
      $set: {
        "review.status": status,
        "review.reason": "",
        ...(status === "pending" && { "review.submittedAt": new Date() }),
      },
    },
    { returnDocument: "after" },
  );

  return synced ?? (await Profile.findById(profile._id)) ?? profile;
};

/**
 * What a realtor's profile still lacks. It gates identity verification as well as
 * listing: the check matches the NIN against these names and date of birth, and a
 * verified badge on a blank profile tells a buyer nothing. One list, so the two gates
 * cannot drift.
 */
export const profileGaps = (user: UserDoc, profile: ProfileDoc): string[] => {
  const missing: string[] = [];

  if (!profile.firstName.trim()) missing.push("your first name");
  if (!profile.lastName.trim()) missing.push("your last name");
  if (!profile.dateOfBirth) missing.push("your date of birth");
  if (!user.phone?.trim()) missing.push("a phone number");
  if (!profile.address.trim()) missing.push("your home address");
  if (!profile.city.trim()) missing.push("your city");
  if (!profile.state.trim()) missing.push("your state");
  if (!profile.bio.trim()) missing.push("a short bio");

  return missing;
};

/** "a, b and c": the gaps as one readable clause. */
export const listOf = (items: string[]): string =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
