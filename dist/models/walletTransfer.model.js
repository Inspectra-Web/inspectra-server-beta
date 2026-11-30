import { randomUUID } from "node:crypto";
import { Schema, model } from "mongoose";
export const TRANSFER_STATUSES = ["sending", "sent", "failed"];
const walletTransferSchema = new Schema({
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
}, { timestamps: true });
walletTransferSchema.index({ user: 1, requestKey: 1 }, { unique: true });
walletTransferSchema.index({ user: 1, createdAt: -1, _id: -1 });
/** Response allowlist. `planbokId`, `tokenId` and `failureReason` stay on the server. */
export const publicTransfer = (transfer) => ({
    id: transfer._id,
    symbol: transfer.symbol,
    amount: transfer.amount,
    destinationAddress: transfer.destinationAddress,
    status: transfer.status,
    explorerUrl: transfer.explorerUrl ?? null,
    createdAt: transfer.createdAt,
});
const WalletTransfer = model("WalletTransfer", walletTransferSchema);
export default WalletTransfer;
//# sourceMappingURL=walletTransfer.model.js.map