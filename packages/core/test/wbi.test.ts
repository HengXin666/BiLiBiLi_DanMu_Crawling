import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { md5, mixinKey, signWbi } from "../src/index.ts";

test("md5 与 node:crypto 一致", () => {
  for (const s of ["", "abc", "弹幕守护", "x".repeat(1000)])
    assert.equal(md5(s), createHash("md5").update(s).digest("hex"));
});
test("WBI 签名 (bilibili-API-collect 示例)", () => {
  const key = mixinKey("7cd084941338484aae1ad9425b84077c", "4932caff0ff746eab6f01bf08b70ac45");
  assert.equal(key, "ea1db124af3c7062474693fa704f4ff8");
  assert.equal(
    signWbi({ foo: "114", bar: "514", zab: 1919810 }, key, 1702204169),
    "bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4",
  );
});
