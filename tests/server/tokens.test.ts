import { expect, test } from "vitest";
import { newAgentToken, newToken, readAgentTokenHash } from "../../src/server/tokens.ts";

test("token ของ agent มีคำนำหน้า และอ่านกลับได้แฮชเดิม (AC-1)", () => {
  const { token, hash } = newAgentToken();
  expect(token).toMatch(/^shiproom_agent_[\w-]{43}$/);
  expect(readAgentTokenHash(`Bearer ${token}`)).toEqual(hash);
  expect(readAgentTokenHash(`bearer ${token}`)).toEqual(hash);
});

test("header ที่ผิดรูปแบบไม่ใช่ token (AC-8)", () => {
  const { token } = newAgentToken();
  for (const header of [
    undefined,
    "",
    token,
    `Basic ${token}`,
    `Bearer ${newToken().token}`,
    `Bearer ${token}x`,
    `Bearer ${token.slice(0, -1)}`,
    `Bearer ${token} ${token}`,
  ]) {
    expect(readAgentTokenHash(header), String(header)).toBeNull();
  }
});
