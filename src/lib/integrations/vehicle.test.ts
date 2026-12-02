import assert from "node:assert/strict";
import {
  buildVehicleSnapshot,
  resolveVehicleDistrictSlug,
  type SnapshotStatsSummary,
} from "./vehicle";
import {
  formatVehiclePrice,
  getVehicleDistrictPrice,
  getVehicleSnapshot,
} from "../vehicle";

// District names come from Motormila exactly as published.
assert.equal(resolveVehicleDistrictSlug("Colombo"), "colombo");
assert.equal(resolveVehicleDistrictSlug("Nuwara Eliya"), "nuwara-eliya");
assert.equal(resolveVehicleDistrictSlug("  kandy "), "kandy");
// Motormila spells it "Moneragala"; the registry slug is "monaragala".
assert.equal(resolveVehicleDistrictSlug("Moneragala"), "monaragala");
assert.equal(resolveVehicleDistrictSlug("Monaragala"), "monaragala");
assert.equal(resolveVehicleDistrictSlug("Sri Lanka"), null);
assert.equal(resolveVehicleDistrictSlug("Atlantis"), null);
assert.equal(resolveVehicleDistrictSlug(""), null);

const summary: SnapshotStatsSummary = {
  total_listings: 227051,
  avg_price_lkr: 6374265.78,
  good_deals_count: 2839,
  source_count: 12,
  last_updated: "2026-12-02T08:13:16.435414+00:00",
  listings_this_week: 26689,
  top_makes: [{ make: "Toyota", count: 48920 }],
};

const districtPrices = {
  points: [
    {
      district: "Colombo",
      count: 53115,
      avg_price_lkr: 10032524.37,
      median_price_lkr: 7290000.0,
      top_make: "Toyota",
      top_model: "Raize",
    },
    {
      district: "Moneragala",
      count: 900,
      avg_price_lkr: 3100000.5,
      median_price_lkr: 2950000.0,
      top_make: "Suzuki",
      top_model: "Alto",
    },
    {
      district: "Atlantis",
      count: 12,
      avg_price_lkr: 1,
      median_price_lkr: 1,
      top_make: "Myth",
      top_model: "Boat",
    },
  ],
};

const full = buildVehicleSnapshot({
  summary,
  districtPrices,
  makes: [{ make: "Toyota", count: 48920 }, { make: "Suzuki", count: 34642 }],
  manifest: { generated_at: "2026-12-02T08:16:52.325718+00:00", listing_count: 227051 },
  priceIndex: {
    base_period: "2026-09",
    latest_period: "2026-12",
    points: [
      { period: "2026-09", index_value: 100, mom_change_pct: null, listing_count: 27888 },
      { period: "2026-10", index_value: 99.8, mom_change_pct: -0.2, listing_count: 15491 },
    ],
  },
  trends: {
    points: [
      { year: 2026, month: 9, median_price_lkr: 6224550.29, listing_count: 285374 },
      { year: 2026, month: 12, median_price_lkr: 5711754.08, listing_count: 226215 },
    ],
  },
  velocity: {
    points: [
      { district: "Colombo", listing_count: 53507, new_7d_count: 7084, velocity_score: 0.1324 },
      { district: "Moneragala", listing_count: 900, new_7d_count: 80, velocity_score: 0.0889 },
    ],
  },
});

assert.ok(full, "full payload should map to a snapshot");
assert.equal(full.sourceId, "motormila_snapshot");
assert.equal(full.sourceName, "Motormila market index");
// asOf is the manifest build time, not the stats timestamp.
assert.equal(full.asOf, "2026-12-02T08:16:52.325718+00:00");
assert.equal(full.totalListings, 227051);
assert.equal(full.avgPriceLkr, 6374266);
assert.equal(full.goodDealsCount, 2839);
assert.equal(full.sourceCount, 12);
assert.equal(full.listingsThisWeek, 26689);
assert.deepEqual(full.popularMakes, [
  { make: "Toyota", count: 48920 },
  { make: "Suzuki", count: 34642 },
]);
// Unresolvable district rows are dropped, not guessed at.
assert.deepEqual(
  full.districts.map((district) => district.slug),
  ["colombo", "monaragala"],
);
assert.equal(full.districts[1].districtName, "Moneragala");
assert.equal(full.districts[1].medianPriceLkr, 2950000);
assert.deepEqual(full.priceIndexBase, "2026-09");
assert.equal(full.priceIndex?.length, 2);
assert.equal(full.priceIndex?.[1].momChangePct, -0.2);
assert.equal(full.trends?.length, 2);
assert.equal(full.trends?.[1].medianPriceLkr, 5711754);
assert.deepEqual(
  full.velocity?.map((point) => point.slug),
  ["colombo", "monaragala"],
);
assert.equal(full.velocity?.[0].velocityScore, 0.1324);

// Every optional file can fail independently without sinking the snapshot.
const minimal = buildVehicleSnapshot({
  summary,
  districtPrices,
  makes: null,
  manifest: null,
  priceIndex: null,
  trends: null,
  velocity: null,
});
assert.ok(minimal, "snapshot survives missing optional files");
assert.equal(minimal.asOf, "2026-12-02T08:13:16.435414+00:00");
assert.equal(minimal.priceIndex, undefined);
assert.equal(minimal.priceIndexBase, undefined);
assert.equal(minimal.trends, undefined);
assert.equal(minimal.velocity, undefined);
assert.equal(minimal.listingsThisWeek, 26689);
assert.deepEqual(minimal.popularMakes, [{ make: "Toyota", count: 48920 }]);

// A malformed optional feed is ignored rather than thrown on.
const malformed = buildVehicleSnapshot({
  summary,
  districtPrices,
  makes: [],
  manifest: null,
  priceIndex: { base_period: "2026-09", latest_period: "2026-12", points: [] },
  trends: { points: [] },
  velocity: { points: [] },
});
assert.ok(malformed);
assert.equal(malformed.priceIndex, undefined);
assert.equal(malformed.trends, undefined);
assert.equal(malformed.velocity, undefined);

// Core data missing means no snapshot, so the caller falls back to seed.
assert.equal(
  buildVehicleSnapshot({
    summary: null,
    districtPrices,
    makes: null,
    manifest: null,
    priceIndex: null,
    trends: null,
    velocity: null,
  }),
  null,
);
assert.equal(
  buildVehicleSnapshot({
    summary,
    districtPrices: { points: [{ district: "Atlantis" } as never] },
    makes: null,
    manifest: null,
    priceIndex: null,
    trends: null,
    velocity: null,
  }),
  null,
);

// Seed fallback keeps the shape pages and components rely on.
const seed = getVehicleSnapshot();
assert.equal(seed.sourceId, "vehicle_platform_seed");
assert.ok(seed.districts.length > 0);
assert.equal(typeof seed.totalListings, "number");
assert.equal(typeof seed.avgPriceLkr, "number");
assert.equal(typeof seed.goodDealsCount, "number");
for (const district of seed.districts) {
  assert.equal(typeof district.slug, "string");
  assert.equal(typeof district.medianPriceLkr, "number");
  assert.equal(typeof district.avgPriceLkr, "number");
}
assert.ok(getVehicleDistrictPrice("colombo"));
assert.equal(getVehicleDistrictPrice("monaragala"), undefined);
assert.equal(formatVehiclePrice(6374266), "6.4M");
assert.equal(formatVehiclePrice(9500), "10K");
assert.equal(formatVehiclePrice(250), "250");
