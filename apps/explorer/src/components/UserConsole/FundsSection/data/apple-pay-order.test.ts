import { describe, expect, it } from "vitest";
import { parseApplePayAmount } from "./apple-pay-order";

describe("parseApplePayAmount", () => {
  it.each([
    ["5", "5.00"],
    ["5.5", "5.50"],
    ["49.99", "49.99"],
    ["50", "50.00"],
  ])("accepts %s as %s", (input, expected) => expect(parseApplePayAmount(input)).toBe(expected));

  it.each(["", "4.99", "50.01", "100", "-5", "5.001", "5e0", " 5", "0x10"])("rejects %j", (input) =>
    expect(parseApplePayAmount(input)).toBeNull(),
  );
});
