import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";

export const MICRO_USDC = 1_000_000n;
export const MINT_SIZE = 82;
export const offsets = [-540, -480, -420, -360, 360, 420, 480, 540];
export const outcomes = { cut: 1, hold: 2, void: 3 };
export const settlementNames = ["Pending", "Cut", "No Cut", "Source void", "Missing proof"];

const tag = (value) => Buffer.from([value]);
const reader = (pubkey) => ({ pubkey, isSigner: false, isWritable: false });
const writable = (pubkey) => ({ pubkey, isSigner: false, isWritable: true });
const signer = (pubkey) => ({ pubkey, isSigner: true, isWritable: true });
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const associatedToken = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export function unsigned(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}

function signed(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigInt64LE(BigInt(value));
  return bytes;
}

function instruction(programId, keys, ...data) {
  return new TransactionInstruction({ programId, keys, data: Buffer.concat(data) });
}

export function pda(programId, name, ...seeds) {
  return PublicKey.findProgramAddressSync([Buffer.from(name), ...seeds], programId)[0];
}

export function testMint(mint, authority) {
  // Legacy SPL Token InitializeMint2 with six decimals and no freeze authority.
  return instruction(TOKEN_PROGRAM_ID, [writable(mint)], Buffer.from([20, 6]), authority.toBuffer(), tag(0));
}

export function tokenAccount(mint, owner) {
  return PublicKey.findProgramAddressSync([
    owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer(),
  ], associatedToken)[0];
}

export function createTokenAccount(payer, account, owner, mint) {
  // Associated Token Program CreateIdempotent.
  return instruction(associatedToken, [
    signer(payer), writable(account), reader(owner), reader(mint),
    reader(SystemProgram.programId), reader(TOKEN_PROGRAM_ID),
  ], tag(1));
}

export function mintTestTokens(mint, account, authority, amount) {
  // Legacy SPL Token MintTo.
  return instruction(TOKEN_PROGRAM_ID, [
    writable(mint), writable(account), { ...reader(authority), isSigner: true },
  ], tag(7), unsigned(amount));
}

export function readTokenAmount(account, mint) {
  if (!account?.owner.equals(TOKEN_PROGRAM_ID)
      || account.data.length !== 165
      || !account.data.subarray(0, 32).equals(mint.toBuffer())) {
    throw new Error("Invalid test token account or mint");
  }
  return account.data.readBigUInt64LE(64);
}

export function initEvent(programId, payer, event, announcement) {
  return instruction(programId, [signer(payer), signer(event)], tag(0), signed(announcement));
}

export function initHistory(programId, payer, history, announcement, marks) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(marks.length);
  const serialized = marks.flatMap(({ timestamp, price }) => [signed(timestamp), unsigned(price)]);
  return instruction(
    programId, [signer(payer), signer(history)], tag(1), signed(announcement), length, ...serialized,
  );
}

export function finalize(programId, payer, event, outcome) {
  return instruction(programId, [signer(payer), writable(event)], tag(2), tag(outcomes[outcome]));
}

export function initialize(a, payer, cutoff, eventDeadline, markDeadline) {
  return instruction(a.market, [
    signer(payer), writable(a.series), reader(a.event), reader(a.history),
    reader(a.vault), reader(a.mint), reader(TOKEN_PROGRAM_ID), reader(SystemProgram.programId),
  ], tag(0), signed(cutoff), signed(eventDeadline), signed(markDeadline));
}

export function place(a, owner, wallet, side, units, lossLimit, expiry, nonce) {
  const marker = pda(a.market, "nonce", a.series.toBuffer(), owner.toBuffer(), unsigned(nonce));
  return instruction(a.market, [
    signer(owner), writable(a.series), reader(a.event), writable(marker), writable(wallet),
    writable(a.vault), reader(a.mint), reader(TOKEN_PROGRAM_ID), reader(SystemProgram.programId),
  ], tag(1), tag(side), unsigned(units), unsigned(lossLimit), signed(expiry), unsigned(nonce));
}

export function release(a, actor, owner, wallet, nonce) {
  return instruction(a.market, [
    signer(actor), reader(owner), writable(a.series), writable(wallet), writable(a.vault),
    reader(a.mint), reader(TOKEN_PROGRAM_ID),
  ], tag(2), unsigned(nonce));
}

export function cross(a, payer, firstSequence, secondSequence, fillNumber) {
  const fill = pda(a.market, "fill", a.series.toBuffer(), unsigned(fillNumber));
  return instruction(a.market, [
    signer(payer), writable(a.series), reader(a.event), writable(fill), writable(a.firstWallet),
    writable(a.secondWallet), writable(a.vault), reader(a.mint), reader(TOKEN_PROGRAM_ID),
    reader(SystemProgram.programId),
  ], tag(3), unsigned(firstSequence), unsigned(secondSequence));
}

export function settle(a, fill) {
  return instruction(a.market, [
    writable(a.series), writable(fill), reader(a.event), reader(a.history),
    writable(a.firstWallet), writable(a.secondWallet), writable(a.vault),
    reader(a.mint), reader(TOKEN_PROGRAM_ID),
  ], tag(4));
}

export function decodeSeries(data) {
  if (data.subarray(0, 8).toString() !== "EVSER001") throw new Error("Invalid series account");
  const count = data.readUInt32LE(264);
  const orders = Array.from({ length: count }, (_, index) => {
    const start = 268 + index * 73;
    return {
      owner: new PublicKey(data.subarray(start, start + 32)),
      side: data[start + 32],
      units: data.readBigUInt64LE(start + 33),
      limit: data.readBigUInt64LE(start + 41),
      expiry: data.readBigInt64LE(start + 49),
      nonce: data.readBigUInt64LE(start + 57),
      sequence: data.readBigUInt64LE(start + 65),
    };
  });
  return {
    event: new PublicKey(data.subarray(8, 40)),
    eventProgram: new PublicKey(data.subarray(40, 72)),
    history: new PublicKey(data.subarray(72, 104)),
    markProgram: new PublicKey(data.subarray(104, 136)),
    mint: new PublicKey(data.subarray(136, 168)),
    vault: new PublicKey(data.subarray(168, 200)),
    announcement: data.readBigInt64LE(200),
    cutoff: data.readBigInt64LE(208),
    eventDeadline: data.readBigInt64LE(216),
    markDeadline: data.readBigInt64LE(224),
    nextFill: data.readBigUInt64LE(240),
    orderReserves: data.readBigUInt64LE(248),
    fillReserves: data.readBigUInt64LE(256),
    orders,
  };
}

export function decodeFill(data) {
  if (data.subarray(0, 8).toString() !== "EVFILL01") throw new Error("Invalid fill account");
  return {
    series: new PublicKey(data.subarray(8, 40)),
    number: data.readBigUInt64LE(40),
    first: new PublicKey(data.subarray(48, 80)),
    second: new PublicKey(data.subarray(80, 112)),
    units: data.readBigUInt64LE(112),
    deposits: [data.readBigUInt64LE(120), data.readBigUInt64LE(128)],
    settlement: settlementNames[data[136]],
    credits: [data.readBigUInt64LE(137), data.readBigUInt64LE(145)],
    observations: Array.from({ length: 8 }, (_, index) => data.readUInt32LE(153 + 4 * index)),
    btcDirection: data.readInt8(185),
    settledAt: Number(data.readBigInt64LE(186)),
  };
}
