import { expect, test } from "bun:test";
import { until } from "./until";

test("waits until the check holds", async () => {
  let looks = 0;
  await until(() => ++looks === 3);
  expect(looks).toBe(3);
});

test("a check that never holds fails the test", async () => {
  await expect(until(() => false, 30)).rejects.toThrow("still not true after 30 ms");
});
