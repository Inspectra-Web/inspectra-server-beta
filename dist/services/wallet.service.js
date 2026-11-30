import { trusted } from "mongoose";
import User from "../models/user.model.js";
import WalletTransfer from "../models/walletTransfer.model.js";
import { sendTransferOutcome } from "./email.service.js";
import { getTransaction } from "./planbok.service.js";
/** Planbok's transaction states, as the realtor sees them. */
const TRANSFER_STATES = {
    pending: "sending",
    signed: "sending",
    broadcast: "sending",
    broadcasted: "sending",
    confirmed: "sent",
    failed: "failed",
    cancelled: "failed",
};
const EXPLORERS = {
    BSC: "https://bscscan.com/tx/",
    "BSC-TESTNET": "https://testnet.bscscan.com/tx/",
};
/** Planbok sends no explorer link, so it is made from the chain and hash; another chain gets none. */
export const explorerLink = (blockchain, txHash) => txHash && EXPLORERS[blockchain] ? `${EXPLORERS[blockchain]}${txHash}` : undefined;
export const settle = (transfer, planbokStatus) => {
    const status = TRANSFER_STATES[planbokStatus];
    if (!status) {
        console.error(`Transfer ${transfer._id}: Planbok reported an unknown status "${planbokStatus}".`);
        return;
    }
    transfer.status = status;
    if (status === "sent")
        transfer.sentAt ??= new Date();
    if (status === "failed")
        transfer.failureReason = `Planbok marked it ${planbokStatus}`;
};
/**
 * Emails the realtor how a transfer ended, once. Only a row that left `sending` in this call
 * is offered, so rows that ended before this existed are never mailed, and the claim on
 * `notifiedAt` stops the read and the sweep both sending it.
 */
export const announceTransfer = async (transfer) => {
    if (transfer.status === "sending")
        return;
    // A side channel: a failed read here must never fail the send or the list that called it.
    try {
        const claimed = await WalletTransfer.findOneAndUpdate({ _id: transfer._id, notifiedAt: trusted({ $exists: false }) }, { $set: { notifiedAt: new Date() } });
        if (!claimed)
            return;
        const owner = await User.findById(transfer.user).select("fullname email");
        if (!owner)
            return;
        sendTransferOutcome(owner.email, {
            id: String(transfer._id),
            name: owner.fullname,
            symbol: transfer.symbol,
            amount: transfer.amount,
            destinationAddress: transfer.destinationAddress,
            outcome: transfer.status,
            at: transfer.sentAt ?? new Date(),
            ...(transfer.explorerUrl && { explorerUrl: transfer.explorerUrl }),
        });
    }
    catch (error) {
        console.error(`Transfer ${transfer._id} email: ${error instanceof Error ? error.message : "unknown error"}`);
    }
};
/** Asks Planbok how a transfer stands, saves what changed, and emails the realtor if it just ended. */
export const refreshTransfer = async (transfer) => {
    // A lookup that fails is logged in the Planbok call and leaves the row as it was.
    const found = await getTransaction(transfer.planbokId).catch(() => null);
    if (!found)
        return;
    const was = transfer.status;
    settle(transfer, found.status);
    if (found.txHash) {
        transfer.txHash = found.txHash;
        transfer.explorerUrl = explorerLink(found.blockchain, found.txHash);
    }
    if (transfer.isModified())
        await transfer.save();
    if (was === "sending")
        await announceTransfer(transfer);
};
/**
 * Transfers still on their way, asked about without waiting for the realtor to open their
 * wallet, so the email goes out either way. A row with no Planbok id never got a reply and
 * is left alone: its outcome is unknown.
 */
const sweep = async () => {
    const open = await WalletTransfer.find({
        status: "sending",
        planbokId: trusted({ $exists: true }),
    }).limit(50);
    for (const transfer of open)
        await refreshTransfer(transfer);
};
const SWEEP_EVERY = 5 * 60 * 1000;
let sweeping = false;
const guardedSweep = async () => {
    if (sweeping)
        return;
    sweeping = true;
    try {
        await sweep();
    }
    catch (error) {
        console.error(`Transfer sweep failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    finally {
        sweeping = false;
    }
};
/** Runs once at boot, then every 5 minutes, beside the escrow and incentive sweeps. */
export const startTransferSweep = () => {
    void guardedSweep();
    setInterval(() => void guardedSweep(), SWEEP_EVERY).unref();
};
//# sourceMappingURL=wallet.service.js.map