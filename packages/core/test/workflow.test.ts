import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeRequest, encodeRequest } from "../src/index.ts";

test("请求码往返 (含中文) 与直接贴链接", () => {
  const r = {
    v: 1 as const,
    links: "https://b23.tv/abc\nBV1GJ411x7h7",
    mode: "history+monitor" as const,
    range: ["2024-01-01", "2024-12-31"] as [string, string],
    title: "弹幕守护",
  };
  assert.deepEqual(decodeRequest(encodeRequest(r)), r);
  const p = decodeRequest("BV1GJ411x7h7", { mode: "monitor", range: "2024-01-01 ~ 2024-02-01", notify: true });
  assert.equal(p.mode, "monitor");
  assert.deepEqual(p.range, ["2024-01-01", "2024-02-01"]);
  assert.equal(p.notify, true);
});
