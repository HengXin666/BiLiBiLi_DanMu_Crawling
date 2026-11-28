import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tvSign } from "../src/index.ts";

test("TV 签名与 Python 版一致 (md5(按键排序的 query + appsec))", () => {
  const p = tvSign({ local_id: 0, auth_code: "abc" });
  const sign = p.get("sign")!;
  p.delete("sign");
  const q = [...p.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  assert.equal(
    sign,
    createHash("md5")
      .update(q + "59b43e04ad6965f34319062b478f83dd")
      .digest("hex"),
  );
  assert.equal(p.get("appkey"), "4409e2ce8ffd12b8");
});
