// The market's settle instruction is one byte (4), encoded as "5" by Solana RPC.
const SETTLE_DATA = "5";
const FILL_ACCOUNT_INDEX = 1;
const PAGE_SIZE = 12;
const PAGE_LIMIT = 3;

export async function settlementSignature(connection, market, fill) {
  try {
    let before;
    for (let pageIndex = 0; pageIndex < PAGE_LIMIT; pageIndex++) {
      const page = await connection.getSignaturesForAddress(fill, { before, limit: PAGE_SIZE }, "confirmed");
      for (const { signature, err } of page) {
        if (err !== null) continue;
        const result = await connection.getParsedTransaction(signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        if (result?.meta?.err !== null) continue;
        const instructions = [
          ...result.transaction.message.instructions,
          ...(result.meta.innerInstructions ?? []).flatMap(({ instructions }) => instructions),
        ];
        if (instructions.some((instruction) => instruction.programId.equals(market)
          && instruction.data === SETTLE_DATA
          && instruction.accounts?.[FILL_ACCOUNT_INDEX]?.equals(fill))) {
          return signature;
        }
      }
      const previous = page.at(-1)?.signature;
      if (page.length < PAGE_SIZE || previous === before) return null;
      before = previous;
    }
  } catch {
    return null;
  }
  return null;
}
