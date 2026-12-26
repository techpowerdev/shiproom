import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** ที่เก็บไฟล์แบบ S3 บนเครื่อง รับเฉพาะการส่งและอ่านไฟล์ */
export async function startFakeStorage() {
  const objects = new Map<string, Buffer>();
  const fake = {
    objects,
    endpoint: "",
    /** reject ปฏิเสธทุกครั้ง ส่วน lose_reply รับไฟล์แล้วตัดสายก่อนตอบ */
    mode: "ok" as "ok" | "reject" | "lose_reply",
    close: () => new Promise((resolve) => server.close(resolve)),
  };
  const server = createServer(async (request, response) => {
    const key = decodeURIComponent(request.url?.split("?")[0] ?? "");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method === "GET") {
      const found = objects.get(key);
      response.writeHead(found ? 200 : 404).end(found);
      return;
    }
    if (request.method !== "PUT" || fake.mode === "reject") {
      response.writeHead(403).end();
      return;
    }
    if (request.headers["if-none-match"] === "*" && objects.has(key)) {
      response.writeHead(412).end();
      return;
    }
    objects.set(key, Buffer.concat(chunks));
    if (fake.mode === "lose_reply") request.socket.destroy();
    else response.writeHead(200, { ETag: '"fake"' }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
