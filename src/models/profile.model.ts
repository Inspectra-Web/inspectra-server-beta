import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import {
  PROPERTY_CATEGORIES,
  PROPERTY_TYPES,
  type PropertyCategory,
  type PropertyType,
} from "../types/property.type.js";


export type Gender = "Female" | "Male" | "Other" | "Prefer not to say";
export type AvailabilityStatus = "Available" | "Busy" | "Away";
export type ContactMeans = "Phone" | "WhatsApp" | "Email" | "Phone & WhatsApp";

// Exported so the schema's enum and the request validator read the same list.
export const GENDERS: Gender[] = ["Female", "Male", "Other", "Prefer not to say"];
export const AVAILABILITY_STATUSES: AvailabilityStatus[] = ["Available", "Busy", "Away"];
/** Where a realtor works: one of the six geopolitical zones, or anywhere in Nigeria. */
export type Region =
  | "Nationwide"
  | "North Central"
  | "North East"
  | "North West"
  | "South East"
  | "South South"
  | "South West";

export const REGIONS: Region[] = [
  "Nationwide",
  "North Central",
  "North East",
  "North West",
  "South East",
  "South South",
  "South West",
];

export const CONTACT_MEANS: ContactMeans[] = [
  "Phone",
  "WhatsApp",
  "Email",
  "Phone & WhatsApp",
];

/** A realtor profile's admin review. Only approved profiles go public or may list. */
export type ReviewStatus = "incomplete" | "pending" | "approved" | "rejected";
export const REVIEW_STATUSES: ReviewStatus[] = ["incomplete", "pending", "approved", "rejected"];

export interface ProfileReview {
  status: ReviewStatus;
  // Shown to the realtor on a rejection; cleared when the profile goes back to pending.
  reason: string;
  submittedAt?: Date;
  reviewedAt?: Date;
  reviewedBy?: Types.ObjectId;
}

export interface IProfile {
  user: Types.ObjectId;

  firstName: string;
  lastName: string;
  middleName: string;
  bio: string;
  gender?: Gender;
  dateOfBirth?: Date;
  address: string;
  city: string;
  state: string;
  country: string;
  whatsapp: string;

  agencyName: string;
  agencyAddress: string;
  region: string;
  specialization: string[];
  availabilityStatus: AvailabilityStatus;
  contactMeans: ContactMeans;
  socials: {
    instagram: string;
    linkedin: string;
    facebook: string;
    x: string;
  };
  certified: boolean;
  review: ProfileReview;

  preferredCity: string;
  propertyCategories: PropertyCategory[];
  propertyInterests: PropertyType[];
  savedListings: Types.ObjectId[];

  createdAt: Date;
  updatedAt: Date;
}

const text = () => ({ type: String, trim: true, default: "" });

const profileSchema = new Schema<IProfile>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "A profile must belong to a user"],
      unique: true,
    },

    // Core: every role has these.
    firstName: text(),
    lastName: text(),
    middleName: text(),
    // Uncapped: a realtor's own description of how they work is the trust copy a buyer
    // reads, and a character ceiling is the platform editing it for them.
    bio: { type: String, trim: true, default: "" },
    
    gender: {
      type: String,
      enum: {
        values: GENDERS,
        message: "{VALUE} is not a valid gender",
      },
    },
    // Matched against the NIN and BVN records alongside the names.
    dateOfBirth: { type: Date },
    address: text(),
    city: text(),
    state: text(),
    country: text(),
    whatsapp: text(),

    agencyName: text(),
    agencyAddress: text(),
    // Not an enum here: profiles saved before the zones were fixed may hold free text.
    // The validator holds new writes to REGIONS.
    region: text(),
    specialization: { type: [String], default: [] },
    availabilityStatus: {
      type: String,
      enum: {
        values: AVAILABILITY_STATUSES,
        message: "{VALUE} is not a valid availability status",
      },
      default: "Available",
    },
    contactMeans: {
      type: String,
      enum: {
        values: CONTACT_MEANS,
        message: "{VALUE} is not a valid contact means",
      },
      default: "Email",
    },
    socials: {
      instagram: text(),
      linkedin: text(),
      facebook: text(),
      x: text(),
    },
    certified: { type: Boolean, default: false },
    // Realtors only; a seeker's stays at the default. Written by the system and admins,
    // never by the profile update: the request validator is strict and does not name it.
    review: {
      status: {
        type: String,
        enum: { values: REVIEW_STATUSES, message: "{VALUE} is not a valid review status" },
        default: "incomplete",
      },
      reason: text(),
      submittedAt: { type: Date },
      reviewedAt: { type: Date },
      reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    },

    // Seeker: left at defaults for other roles.
    preferredCity: text(),
    propertyCategories: {
      type: [String],
      enum: {
        values: PROPERTY_CATEGORIES,
        message: "{VALUE} is not a valid property category",
      },
      default: [],
    },
    propertyInterests: {
      type: [String],
      enum: {
        values: PROPERTY_TYPES,
        message: "{VALUE} is not a valid property type",
      },
      default: [],
    },
    // The shortlist, in the order it was built. Kept on the profile rather than in its
    // own collection: it is a handful of ids that only their owner ever reads, and it
    // stays out of publicProfile because nothing but the saved endpoints wants it.
    savedListings: {
      type: [{ type: Schema.Types.ObjectId, ref: "Property" }],
      default: [],
    },
  },
  { timestamps: true },
);

export type ProfileDoc = HydratedDocument<IProfile>;

/** Response allowlist: the schema has no toJSON transform, so shape it here.
 *  `user` stays out; it is the link back to the account, not part of the profile. */
export const publicProfile = (profile: ProfileDoc) => ({
  id: profile._id,
  firstName: profile.firstName,
  lastName: profile.lastName,
  middleName: profile.middleName,
  bio: profile.bio,
  gender: profile.gender,
  dateOfBirth: profile.dateOfBirth,
  address: profile.address,
  city: profile.city,
  state: profile.state,
  country: profile.country,
  whatsapp: profile.whatsapp,
  agencyName: profile.agencyName,
  agencyAddress: profile.agencyAddress,
  region: profile.region,
  specialization: profile.specialization,
  availabilityStatus: profile.availabilityStatus,
  contactMeans: profile.contactMeans,
  socials: profile.socials,
  certified: profile.certified,
  // reviewedBy stays out: the realtor is told the verdict, not which admin gave it.
  review: {
    status: profile.review.status,
    reason: profile.review.reason,
    submittedAt: profile.review.submittedAt,
    reviewedAt: profile.review.reviewedAt,
  },
  preferredCity: profile.preferredCity,
  propertyCategories: profile.propertyCategories,
  propertyInterests: profile.propertyInterests,
  createdAt: profile.createdAt,
  updatedAt: profile.updatedAt,
});

const Profile = model<IProfile>("Profile", profileSchema);

export default Profile;
