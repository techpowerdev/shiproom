import { expect, test } from "vitest";
import { readCardChange } from "../../src/domain/card-events.ts";

const USER = "00000000-0000-4000-8000-000000000001";

test.each([
  ["card_created", { type: "build", title: "ก" }, { title: "ก" }],
  [
    "card_created",
    { type: "build", title: "ก", sprint: { sprint_id: USER, name: "รอบ 1" } },
    { title: "ก", sprint: "รอบ 1" },
  ],
  [
    "card_scheduled",
    { from: null, to: { sprint_id: USER, name: "รอบ 1" }, cause: "user" },
    { from: null, to: "รอบ 1", cause: "user" },
  ],
  [
    "card_scheduled",
    { from: { sprint_id: USER, name: "รอบ 1" }, to: null, cause: "sprint_deleted" },
    { from: "รอบ 1", to: null, cause: "sprint_deleted" },
  ],
  [
    "card_updated",
    { title: { from: "ก", to: "ข" } },
    { title: { from: "ก", to: "ข" }, detail_changed: false },
  ],
  ["card_updated", { detail_changed: true }, { detail_changed: true }],
  [
    "card_moved",
    { from: "todo", to: "done", cause: "user" },
    { from: "todo", to: "done", cause: "user" },
  ],
  ["card_assigned", { user_id: USER, name: "มานี" }, { name: "มานี" }],
  ["card_unassigned", { user_id: USER, cause: "user" }, { name: "มานี", cause: "user" }],
  ["card_created", { type: "qa", title: "ก", checks: 7 }, { title: "ก", checks: 7 }],
  [
    "card_moved",
    { from: "in_progress", to: "todo", cause: "build_left_review" },
    { from: "in_progress", to: "todo", cause: "build_left_review" },
  ],
  ["qa_added", { card: 8 }, { card: 8 }],
  ["qa_removed", { card: 8 }, { card: 8 }],
  ["qa_restored", { card: 8 }, { card: 8 }],
  [
    "qa_checks_cleared",
    { subtasks: [{ subtask_id: USER, title: "ก" }], cause: "restored" },
    { titles: ["ก"], cause: "restored" },
  ],
  ["card_deleted", {}, {}],
  ["card_restored", {}, {}],
  ["subtasks_added", { titles: ["ก", "ข"] }, { titles: ["ก", "ข"] }],
  ["subtask_ticked", { subtask_id: USER, title: "ก" }, { title: "ก" }],
  ["subtask_unticked", { subtask_id: USER, title: "ก" }, { title: "ก" }],
  ["subtask_removed", { subtask_id: USER, title: "ก" }, { title: "ก" }],
])("BR-08 อ่าน %s เฉพาะค่าที่แสดง และตัดช่องที่ไม่รู้จัก (AC-2, AC-12)", (action, detail, expected) => {
  const change = readCardChange(action, { ...detail, secret: "ลับ" }, "มานี");
  expect(change).toEqual({ action, ...expected });
});

test.each([
  ["card_teleported", {}],
  ["toString", {}],
  ["__proto__", {}],
  ["card_created", null],
  ["card_created", []],
  ["card_deleted", "x"],
  ["card_created", {}],
  ["card_created", { title: 1 }],
  ["card_created", { title: "" }],
  ["card_created", { title: "ก", sprint: {} }],
  ["card_created", { title: "ก", sprint: null }],
  ["card_created", { title: "ก", checks: "7" }],
  ["qa_added", {}],
  ["qa_removed", { card: "8" }],
  ["qa_restored", { card: 0 }],
  ["qa_checks_cleared", { subtasks: [], cause: "restored" }],
  ["qa_checks_cleared", { subtasks: [{ subtask_id: USER }], cause: "restored" }],
  ["qa_checks_cleared", { subtasks: [{ title: "ก" }], cause: "x" }],
  ["card_scheduled", { from: null, cause: "user" }],
  ["card_scheduled", { from: { name: 1 }, to: null, cause: "user" }],
  ["card_scheduled", { from: null, to: { name: "ก" }, cause: "x" }],
  ["card_updated", {}],
  ["card_updated", { detail_changed: "yes" }],
  ["card_updated", { title: null, detail_changed: true }],
  ["card_updated", { title: { from: "ก" } }],
  ["card_updated", { title: { to: "ก" } }],
  ["card_moved", { from: "x", to: "done", cause: "user" }],
  ["card_moved", { from: "todo", to: "x", cause: "user" }],
  ["card_moved", { from: "todo", to: "done", cause: "x" }],
  ["card_moved", { from: "todo", to: "done" }],
  ["card_assigned", { user_id: USER }],
  ["card_unassigned", { user_id: USER, cause: "x" }],
  ["subtasks_added", { titles: [] }],
  ["subtasks_added", { titles: "ก" }],
  ["subtasks_added", { titles: ["ก", 1] }],
  ["subtask_ticked", { subtask_id: USER }],
])("ไม่รู้จัก %s %j (AC-12)", (action, detail) => {
  expect(readCardChange(action, detail, null)).toBeNull();
});

test("หาชื่อคนที่ถูกเอาออกไม่พบ ใช้คำว่าสมาชิก (AC-5)", () => {
  expect(readCardChange("card_unassigned", { user_id: USER, cause: "user" }, null)).toEqual({
    action: "card_unassigned",
    name: "สมาชิก",
    cause: "user",
  });
});
