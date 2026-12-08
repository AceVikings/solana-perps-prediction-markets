import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { ComputeBudgetProgram, Connection, Keypair, Transaction } from "@solana/web3.js";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export async function connect(network) {
  if (!["devnet", "local"].includes(network)) throw new Error("Choose devnet or local");
  const endpoint = network === "devnet"
    ? process.env.EVENT_DEMO_RPC ?? "https://api.devnet.solana.com"
    : "http://127.0.0.1:8899";
  const connection = new Connection(endpoint, "confirmed");
  if (network === "devnet" && await connection.getGenesisHash() !== DEVNET_GENESIS) {
    throw new Error("The RPC endpoint is not Solana Devnet.");
  }
  return connection;
}

export async function readKey(directory, name) {
  const path = resolve(directory, `${name}-keypair.json`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path, "utf8"))));
}

export async function send(connection, payer, instructions, signers = []) {
  let signature;
  const priorityFee = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 });
  for (let blockhashAttempt = 0; blockhashAttempt < 3; blockhashAttempt++) {
    const recent = await connection.getLatestBlockhash("confirmed");
    const transaction = new Transaction({ feePayer: payer.publicKey, ...recent })
      .add(priorityFee, ...instructions);
    transaction.sign(payer, ...signers);
    const bytes = transaction.serialize();
    signature = await connection.sendRawTransaction(bytes, {
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    for (let attempt = 0; ; attempt++) {
      const current = (await connection.getSignatureStatuses([signature])).value[0];
      if (confirmed(signature, current)) return signature;
      if (attempt % 8 === 7) {
        if (await connection.getBlockHeight() > recent.lastValidBlockHeight) {
          const archived = (await connection.getSignatureStatuses(
            [signature], { searchTransactionHistory: true },
          )).value[0];
          if (confirmed(signature, archived)) return signature;
          if (!archived) break;
          throw new Error(`Transaction reported as processed without confirmation at expiry: ${signature}`);
        } else {
          // Re-broadcast identical bytes. The signature stays the same even
          // if different RPC nodes forward this attempt to the validator.
          await connection.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 })
            .catch(() => {});
        }
      }
      await pause(750);
    }
  }
  throw new Error(`Transaction expired before confirmation: ${signature}`);
}

function confirmed(signature, status) {
  if (status?.err) throw new Error(`Transaction ${signature} failed: ${JSON.stringify(status.err)}`);
  return ["confirmed", "finalized"].includes(status?.confirmationStatus);
}
