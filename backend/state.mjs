import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export function stateStore(bucket, key) {
  const s3 = new S3Client({});
  const address = { Bucket: bucket, Key: key };
  let tag;
  return {
    async read() {
      try {
        const result = await s3.send(new GetObjectCommand(address));
        tag = result.ETag;
        const rounds = JSON.parse(await result.Body.transformToString());
        if (!Array.isArray(rounds)) throw new Error("Invalid persisted practice state");
        return rounds;
      } catch (error) {
        if (error.name === "NoSuchKey") return [];
        throw error;
      }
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
