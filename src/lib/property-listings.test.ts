import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fetchPropertySnapshot, getPropertyData } from "./integrations/propertylk";
import {
  PROPERTY_METHODOLOGY_NOTE,
  PROPERTY_SOURCE_ID,
  PROPERTY_SOURCE_NAME,
} from "./property";
import {
  buildListingCountSeries,
  listingCountDeltaPct,
  sumDistrictListingCounts,
} from "./property-listings";
import type { PropertySnapshot } from "./types";

const snapshot: PropertySnapshot = {
  sourceId: "propertylk_api",
  sourceName: "PropertyLK",
  asOf: "2026-07-18",
  unit: "perch",
  currency: "LKR",
  districts: [
    {
      slug: "colombo",
      medianPerPerch: 1,
      lowBand: 1,
      highBand: 1,
      medianPerSqFt: 1,
      trendPct: 0,
      listingCount: 100,
    },
    {
      slug: "kandy",
      medianPerPerch: 1,
      lowBand: 1,
      highBand: 1,
      medianPerSqFt: 1,
      trendPct: 0,
      listingCount: 50,
    },
  ],
};

assert.equal(sumDistrictListingCounts(snapshot), 150);

const built = buildListingCountSeries(snapshot);
assert.equal(built.listingCount, 150);
assert.equal(built.isSeed, false);
assert.ok(built.series.length >= 2);
assert.equal(built.series[built.series.length - 1].value, 150);

const delta = listingCountDeltaPct([
  { date: "2026-06-01", value: 100 },
  { date: "2026-07-01", value: 110 },
]);
assert.ok(delta != null);
assert.equal(Number(delta.toFixed(1)), 10);

const realFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = (() => {
  fetchCalls += 1;
  return Promise.reject(new Error("unexpected network fetch"));
}) as unknown as typeof fetch;

async function checkPropertyDataPath(): Promise<void> {
  const started = performance.now();
  const snapshot = await getPropertyData();
  const elapsedMs = performance.now() - started;

  assert.equal(fetchCalls, 0, "getPropertyData must not touch the network");
  assert.ok(elapsedMs < 100, `getPropertyData took ${elapsedMs.toFixed(1)}ms`);

  assert.equal(snapshot.sourceId, "property_modelled");
  assert.equal(snapshot.sourceId, PROPERTY_SOURCE_ID);
  assert.equal(snapshot.sourceName, PROPERTY_SOURCE_NAME);
  assert.match(snapshot.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(snapshot.districts.length, 13);

  for (const district of snapshot.districts) {
    assert.ok(
      district.medianPerPerch > 0,
      `${district.slug} median must be positive`,
    );
    assert.ok(
      district.lowBand <= district.medianPerPerch &&
        district.medianPerPerch <= district.highBand,
      `${district.slug} band must bracket its median`,
    );
  }

  assert.equal(await fetchPropertySnapshot(), null);
  assert.equal(fetchCalls, 0, "fetchPropertySnapshot must not touch the network");

  const note = PROPERTY_METHODOLOGY_NOTE.toLowerCase();
  assert.ok(note.includes("modelled district bands"));
  assert.ok(note.includes("not live listings"));

  const integrationSource = readFileSync(
    resolve(process.cwd(), "src/lib/integrations/propertylk.ts"),
    "utf8",
  );
  assert.ok(
    !/\bfetch\s*\(/.test(integrationSource),
    "propertylk integration must not call fetch",
  );
  assert.ok(
    !/AbortController|setTimeout/.test(integrationSource),
    "propertylk integration must not carry timeout plumbing",
  );
}

checkPropertyDataPath()
  .then(() => {
    globalThis.fetch = realFetch;
    console.log("property-listings test passed");
  })
  .catch((error: unknown) => {
    globalThis.fetch = realFetch;
    console.error(error);
    process.exitCode = 1;
  });
