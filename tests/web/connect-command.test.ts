import { expect, test } from "vitest";
import {
  CHECK_COMMAND,
  connectCommand,
  disconnectCommand,
} from "../../src/web/features/agents/connect-command.ts";

test("คำสั่งต่อใช้ที่อยู่ของหน้า รหัสโปรเจกต์ตัวเล็ก และ token (agent-mcp/001 AC-16)", () => {
  expect(connectCommand("https://shiproom.example", "CAFE", "shiproom_agent_x")).toBe(
    'claude mcp add --transport http shiproom-cafe https://shiproom.example/mcp --header "Authorization: Bearer shiproom_agent_x"',
  );
  expect(disconnectCommand("CAFE")).toBe("claude mcp remove shiproom-cafe");
  expect(CHECK_COMMAND).toBe("claude mcp list");
});
