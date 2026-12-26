import type { createApp } from "../../src/server/app.ts";
import type { TestUser } from "./accounts.ts";

export const TEST_IP_HEADER = "x-test-ip";
let nextIp = 1;

/** เบราว์เซอร์จำลองที่จำคุกกี้ แต่ละตัวมี IP ของตัวเอง โควตาของเทสต์จึงไม่ปนกัน */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #app: ReturnType<typeof createApp>;
  readonly #origin: string;
  readonly #ip = `10.0.${nextIp >> 8}.${nextIp++ & 255}`;

  constructor(app: ReturnType<typeof createApp>, origin: string) {
    this.#app = app;
    this.#origin = origin;
  }

  /** ใช้ session ของผู้ใช้ที่สร้างไว้แล้ว โดยไม่ผ่าน Google */
  as(user: TestUser): this {
    this.cookies.set("__Host-session", user.cookie);
    return this;
  }

  async request(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (!headers.has(TEST_IP_HEADER)) headers.set(TEST_IP_HEADER, this.#ip);
    if (this.cookies.size > 0) {
      headers.set(
        "Cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    const url = new URL(pathOrUrl, this.#origin);
    const response = await this.#app.request(url.href, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [, name = "", value = ""] = line.match(/^([^=]+)=([^;]*)/) ?? [];
      if (/max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  post(path: string, headers: Record<string, string> = { Origin: this.#origin }) {
    return this.request(path, { method: "POST", headers });
  }

  /** เริ่มล็อกอินจนได้ URL ที่ Google ส่งกลับมา แต่ยังไม่เปิด */
  async startSignIn(next?: string): Promise<string> {
    const query = next === undefined ? "" : `?${new URLSearchParams({ next })}`;
    const start = await this.request(`/api/v1/auth/google${query}`);
    const google = await fetch(location(start), { redirect: "manual" });
    return location(google);
  }

  async signIn(next?: string): Promise<Response> {
    return this.request(await this.startSignIn(next));
  }
}

export function location(response: Response): string {
  const url = response.headers.get("Location");
  if (!url) throw new Error(`ไม่ได้พาไปที่อื่น (${response.status})`);
  return url;
}
