import { ulid } from "ulid";
import { z } from "zod";

export const UlidSchema = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "Invalid ULID format");

export type Ulid = z.infer<typeof UlidSchema>;

export function createId(seedTime?: number): Ulid {
  return ulid(seedTime);
}

export const ServerGeneratedIdSchema = z.string().min(1);
export type ServerGeneratedId = z.infer<typeof ServerGeneratedIdSchema>;
