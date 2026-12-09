import { readFile } from "node:fs/promises";
import { fetchCulturalPerformances } from "./kcisa.js";

const config = JSON.parse(
  await readFile(new URL("./kcisa-config.local.json", import.meta.url), "utf8")
);
if (typeof config.serviceKey !== "string" || !config.serviceKey.trim()) {
  throw new Error("kcisa-config.local.json에 발급받은 serviceKey를 먼저 설정해 주세요.");
}

const performances = await fetchCulturalPerformances({
  serviceKey: config.serviceKey,
  dtype: "전시",
  title: "전시",
  numOfRows: 1,
  pageNo: 1
});
if (performances.length === 0) {
  throw new Error("KCISA API 응답에 공연 데이터가 없습니다.");
}

console.log(JSON.stringify({
  receivedCount: performances.length,
  firstPerformance: performances[0]
}, null, 2));
