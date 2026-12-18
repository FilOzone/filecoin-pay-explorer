import { importSPKI, jwtVerify } from "jose";

export type PrivyIdentity = { userId: string; embeddedWallets: string[] };

/** The signed-in Privy user and their embedded wallets (lowercase), or null when the token does not verify. */
export async function verifyPrivyIdentity(
  request: Request,
  { appId, verificationKey }: { appId: string; verificationKey: string },
): Promise<PrivyIdentity | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  // Env stores often keep the PEM on one line with escaped newlines.
  const key = await importSPKI(verificationKey.replaceAll("\\n", "\n"), "ES256");
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["ES256"],
      audience: appId,
      issuer: "privy.io",
      requiredClaims: ["exp", "sub", "linked_accounts"],
    });
    if (!payload.sub || typeof payload.linked_accounts !== "string") return null;
    const accounts: unknown = JSON.parse(payload.linked_accounts);
    if (!Array.isArray(accounts)) return null;
    const embeddedWallets = accounts
      .filter(
        (account) =>
          account?.type === "wallet" &&
          account.chain_type === "ethereum" &&
          account.wallet_client_type === "privy" &&
          typeof account.address === "string",
      )
      .map((account) => account.address.toLowerCase());
    return { userId: payload.sub, embeddedWallets };
  } catch {
    return null;
  }
}
