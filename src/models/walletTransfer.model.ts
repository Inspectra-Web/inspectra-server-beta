import { randomUUID } from "node:crypto";

import { Schema, model, type HydratedDocument, type Types } from "mongoose";

/** A realtor sending tokens from their Planbok wallet to another BSC address. */
export type TransferStatus = "sending" | "sent" | "failed";

export const TRANSFER_STATUSES: TransferStatus[] = ["sending", "sent", "failed"];

export interface IWalletTransfer {
  user: Types.ObjectId;
  wallet: Types.ObjectId;
  /** Made by the client once per send, so a retried request finds this row instead of sending again. */
  requestKey: string;
  /** Stored before Planbok is called, so a retry re-sends the same key. */
  idempotencyKey: string;

  symbol: string;
  tokenId: string;
  /** A decimal string in token units, as Planbok takes it. */
  amount: string;
  destinationAddress: string;

  status: TransferStatus;
  planbokId?: string;
  txHash?: string;
  explorerUrl?: string;
  /** Planbok's own words, for an admin. Never sent to the realtor. */
  failureReason?: string;
  sentAt?: Date;
  /** When the realtor was emailed how it ended. Claimed once, so they hear once. */
  notifiedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

const walletTransferSchema = new Schema<IWalletTransfer>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    wallet: { type: Schema.Types.ObjectId, ref: "Wallet", required: true, immutable: true },
    requestKey: { type: String, required: true, immutable: true },
    idempotencyKey: { type: String, unique: true, immutable: true, default: () => randomUUID() },

    symbol: { type: String, required: true, immutable: true },
    tokenId: { type: String, required: true, immutable: true },
    amount: { type: String, required: true, immutable: true },
    destinationAddress: { type: String, required: true, trim: true, immutable: true },

    status: {
      type: String,
      enum: { values: TRANSFER_STATUSES, message: "{VALUE} is not a valid transfer status" },
      default: "sending",
    },
    planbokId: { type: String, trim: true, unique: true, sparse: true },
    txHash: { type: String, trim: true },
    explorerUrl: { type: String, trim: true },
    failureReason: { type: String, trim: true },
    sentAt: { type: Date },
    notifiedAt: { type: Date },
  },
  { timestamps: true },
);

walletTransferSchema.index({ user: 1, requestKey: 1 }, { unique: true });
walletTransferSchema.index({ user: 1, createdAt: -1, _id: -1 });

export type WalletTransferDoc = HydratedDocument<IWalletTransfer>;

/** Response allowlist. `planbokId`, `tokenId` and `failureReason` stay on the server. */
export const publicTransfer = (transfer: WalletTransferDoc) => ({
  id: transfer._id,
  symbol: transfer.symbol,
  amount: transfer.amount,
  destinationAddress: transfer.destinationAddress,
  status: transfer.status,
  explorerUrl: transfer.explorerUrl ?? null,
  createdAt: transfer.createdAt,
});

const WalletTransfer = model<IWalletTransfer>("WalletTransfer", walletTransferSchema);

export default WalletTransfer;
