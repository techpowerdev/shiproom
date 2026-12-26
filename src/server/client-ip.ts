import { isIPv4, isIPv6 } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

/**
 * IP ของผู้เรียก ใช้จำกัดความถี่เท่านั้น
 * เชื่อเฉพาะ header ที่ proxy ของผู้ให้บริการเขียนเองและผู้เรียกปลอมไม่ได้ ไม่ใช้ X-Forwarded-For
 */
export function clientIp(c: Context, trustedHeader: string | null): string {
  const address = trustedHeader ? c.req.header(trustedHeader) : remoteAddress(c);
  if (!address) return "unknown";
  if (isIPv4(address)) return address;
  return isIPv6(address) ? ipv6Network(address) : "unknown";
}

function remoteAddress(c: Context): string | undefined {
  return getConnInfo(c).remote.address;
}

// คนหนึ่งมักได้ IPv6 ทั้งช่วง /64 ถ้านับทีละที่อยู่จะเปลี่ยนไปเรื่อยๆ เพื่อเลี่ยงได้
function ipv6Network(address: string): string {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return mapped;
  const [head = "", tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(Math.max(0, zeros)).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}
