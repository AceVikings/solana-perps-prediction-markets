import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const leaseDuration = 15 * 60 * 1000;

function isConflict(error) {
  return error.$metadata?.httpStatusCode === 412 || error.$metadata?.httpStatusCode === 409;
}

export function stateStore(bucket, key) {
  const s3 = new S3Client({});
  const address = { Bucket: bucket, Key: key };
  const lease = { Bucket: bucket, Key: `${key.slice(0, key.lastIndexOf("/") + 1)}operator.lock` };
  let tag;
  const writeLease = (holder, expiresAt, condition) => s3.send(new PutObjectCommand({
    ...lease,
    ...condition,
    Body: JSON.stringify({ holder, expiresAt }),
    ContentType: "application/json",
  }));
  return {
    async read({ trackVersion = true } = {}) {
      try {
        const result = await s3.send(new GetObjectCommand(address));
        if (trackVersion) tag = result.ETag;
        const rounds = JSON.parse(await result.Body.transformToString());
        if (!Array.isArray(rounds)) throw new Error("Invalid persisted practice state");
        return rounds;
      } catch (error) {
        if (error.name === "NoSuchKey") {
          if (trackVersion) tag = undefined;
          return [];
        }
        throw error;
      }
    },
    async acquire() {
      const holder = randomUUID();
      let claimed;
      try {
        claimed = await writeLease(holder, Date.now() + leaseDuration, { IfNoneMatch: "*" });
      } catch (error) {
        if (!isConflict(error)) throw error;
        const existing = await s3.send(new GetObjectCommand(lease));
        const { expiresAt } = JSON.parse(await existing.Body.transformToString());
        if (!Number.isFinite(expiresAt) || !existing.ETag) throw new Error("Invalid hosted issuer lease");
        if (expiresAt > Date.now()) return null;
        try {
          claimed = await writeLease(holder, Date.now() + leaseDuration, { IfMatch: existing.ETag });
        } catch (conflict) {
          if (isConflict(conflict)) return null;
          throw conflict;
        }
      }
      if (!claimed.ETag) throw new Error("Unable to confirm the hosted issuer lease");
      return async () => {
        try {
          await writeLease(holder, 0, { IfMatch: claimed.ETag });
        } catch (error) {
          if (!isConflict(error)) throw error;
        }
      };
    },
    async write(rounds) {
      // A second task must never silently overwrite the active publisher's state.
      const result = await s3.send(new PutObjectCommand({
        ...address,
        Body: JSON.stringify(rounds),
        ContentType: "application/json",
        ...(tag ? { IfMatch: tag } : { IfNoneMatch: "*" }),
      }));
      tag = result.ETag;
    },
  };
}
