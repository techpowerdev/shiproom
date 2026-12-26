import { join } from "node:path";
import { SafeError } from "./stage.ts";
import { run, sha256 } from "./tools.ts";

export type Storage = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/** ส่งไฟล์ขึ้นที่เก็บแบบ S3 โดยไม่เขียนทับของเดิม */
export async function upload(
  storage: Storage,
  key: string,
  file: string,
  dir: string,
): Promise<void> {
  const env = {
    AWS_ACCESS_KEY_ID: storage.accessKeyId,
    AWS_SECRET_ACCESS_KEY: storage.secretAccessKey,
    AWS_REGION: "auto",
    AWS_DEFAULT_REGION: "auto",
    AWS_MAX_ATTEMPTS: "3",
    AWS_EC2_METADATA_DISABLED: "true",
    // checksum แบบใหม่ของ AWS ที่เก็บเจ้าอื่นอาจไม่รองรับ
    AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
    AWS_RESPONSE_CHECKSUM_VALIDATION: "when_required",
  };
  const object = ["--endpoint-url", storage.endpoint, "--bucket", storage.bucket, "--key", key];
  try {
    await run("aws", ["s3api", "put-object", ...object, "--body", file, "--if-none-match", "*"], {
      env,
    });
  } catch {
    // คำตอบของรอบแรกอาจหาย แล้วการส่งซ้ำถูกปฏิเสธเพราะมีไฟล์อยู่ ถ้าเนื้อหาตรงกันคือสำเร็จแล้ว
    const existing = join(dir, "existing.age");
    const found = await run("aws", ["s3api", "get-object", ...object, existing], { env }).then(
      () => true,
      () => false,
    );
    if (!found || (await sha256(existing)) !== (await sha256(file))) {
      throw new SafeError("ส่งไฟล์ขึ้นที่เก็บไม่สำเร็จ");
    }
  }
}
