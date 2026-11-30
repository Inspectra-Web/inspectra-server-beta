import { z } from "zod";

const transfer = {
  symbol: z
    .string("Choose a token")
    .trim()
    .regex(/^[A-Za-z0-9]{1,15}$/, "That is not a token in your wallet"),
  // Kept a string end to end: 18 decimals cannot survive a number.
  amount: z
    .string("Enter an amount")
    .trim()
    .regex(/^\d{1,30}(\.\d{1,18})?$/, "Enter the amount in numbers, for example 25 or 0.5"),
  destinationAddress: z
    .string("Enter the recipient address")
    .trim()
    .regex(/^0x[0-9a-fA-F]{40}$/, "Enter a BNB Smart Chain address. It starts with 0x and is 42 characters long."),
};

export const estimateTransferSchema = z.strictObject(transfer);

export const sendTransferSchema = z.strictObject({
  ...transfer,
  requestKey: z.uuid("Start the transfer again"),
});

export type TransferInput = z.infer<typeof estimateTransferSchema>;
export type SendTransferInput = z.infer<typeof sendTransferSchema>;
