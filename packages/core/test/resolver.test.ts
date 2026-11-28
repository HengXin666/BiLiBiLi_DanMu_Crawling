import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTarget } from "../src/index.ts";

test("链接识别", () => {
  assert.deepEqual(parseTarget("https://www.bilibili.com/video/BV1xx411c7mD/?p=3"), {
    type: "video",
    bvid: "BV1xx411c7mD",
    p: 3,
  });
  assert.deepEqual(parseTarget("av170001"), { type: "video", aid: 170001, p: undefined });
  assert.deepEqual(parseTarget("https://space.bilibili.com/123/favlist?fid=456&ftype=create"), {
    type: "favorite",
    mediaId: 456,
  });
  assert.deepEqual(parseTarget("https://www.bilibili.com/medialist/detail/ml789"), { type: "favorite", mediaId: 789 });
  assert.deepEqual(parseTarget("https://space.bilibili.com/1/lists/2?type=season"), { type: "season", mid: 1, sid: 2 });
  assert.deepEqual(parseTarget("https://space.bilibili.com/1/lists/3?type=series"), { type: "series", mid: 1, sid: 3 });
  assert.deepEqual(parseTarget("https://space.bilibili.com/1/channel/collectiondetail?sid=9"), {
    type: "season",
    mid: 1,
    sid: 9,
  });
  assert.deepEqual(parseTarget("https://www.bilibili.com/bangumi/play/ep330798"), { type: "bangumi", ep: 330798 });
  assert.deepEqual(parseTarget("https://www.bilibili.com/bangumi/media/md28229233"), { type: "bangumi", md: 28229233 });
  assert.deepEqual(parseTarget("https://www.bilibili.com/cheese/play/ss123"), { type: "cheese", ss: 123 });
  assert.deepEqual(parseTarget("cid=62131"), { type: "cid", cid: 62131 });
  assert.equal(parseTarget("https://b23.tv/abcd12")?.type, "short");
});
