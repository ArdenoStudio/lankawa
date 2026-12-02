import assert from "node:assert/strict";
import fuelHistory from "../data/fuel-history.json";
import {
  getFuelHistorySeries,
  getHistoryAsOf,
  getLatestKnownPrices,
  getRevisionEvents,
} from "./fuel-history";
import {
  fetchOctanePriceHistory,
  fetchOctanePrices,
  fuelPriceFreshnessTier,
  pickCpcPrice,
} from "./integrations/octane";

// The rescued CSVs have 180/180/179/180/166 lines, header included.
const EXPECTED_ROWS: Record<string, number> = {
  petrol_92: 179,
  petrol_95: 179,
  auto_diesel: 178,
  super_diesel: 179,
  kerosene: 165,
};

assert.equal(getHistoryAsOf(), "2026-06-30");
assert.deepEqual(fuelHistory.fuels, [
  "petrol_92",
  "petrol_95",
  "auto_diesel",
  "super_diesel",
  "kerosene",
]);

for (const fuel of fuelHistory.fuels) {
  const series = getFuelHistorySeries(fuel);
  assert.ok(series, `${fuel} should have a series`);
  assert.equal(
    series.length,
    EXPECTED_ROWS[fuel],
    `${fuel} should carry every rescued row`,
  );
  for (let i = 1; i < series.length; i += 1) {
    assert.ok(
      series[i - 1]!.date < series[i]!.date,
      `${fuel} dates must be strictly ascending at index ${i}`,
    );
  }
  assert.ok(
    series.every(
      (point) =>
        Number.isFinite(point.priceLkr) && /^\d{4}-\d{2}-\d{2}$/.test(point.date),
    ),
    `${fuel} points should be well formed`,
  );
}

assert.equal(getFuelHistorySeries("cnc_diesel"), null);

const latest = getLatestKnownPrices();
assert.deepEqual(Object.keys(latest), fuelHistory.fuels);
assert.deepEqual(latest.petrol_92, {
  fuel: "petrol_92",
  priceLkr: 414,
  recordedAt: "2026-06-30",
});
assert.equal(latest.auto_diesel?.priceLkr, 382);
assert.equal(latest.kerosene?.priceLkr, 285);

const revisions = getRevisionEvents();
assert.equal(revisions.length, 40);
assert.equal(getRevisionEvents(1)[0]?.fuel, "petrol_92");
assert.equal(getRevisionEvents(1)[0]?.recordedAt, "2026-06-30");
for (let i = 1; i < revisions.length; i += 1) {
  assert.ok(revisions[i - 1]!.recordedAt >= revisions[i]!.recordedAt);
}

// Every revision must line up with the series it claims to revise.
for (const revision of getRevisionEvents(500)) {
  const series = getFuelHistorySeries(revision.fuel);
  assert.ok(series);
  const index = series.findIndex((point) => point.date === revision.recordedAt);
  assert.ok(index > 0, `${revision.fuel} ${revision.recordedAt} must exist`);
  assert.equal(series[index]!.priceLkr, revision.priceLkr);
  assert.equal(series[index - 1]!.priceLkr, revision.previousLkr);
}

// A frozen bundle is a seed snapshot, never "fresh", even though it is old
// enough that the raw tier calculator would call the source "down".
const bundledPrice = pickCpcPrice(
  [
    {
      fuel_type: "petrol_92",
      source: "cpc",
      price_lkr: 414,
      recorded_at: "2026-06-30",
      bundled: true,
    },
  ],
  "petrol_92",
);
assert.ok(bundledPrice);
assert.equal(
  fuelPriceFreshnessTier(bundledPrice, 10_080, Date.parse("2026-12-02")),
  "seed",
);

type FetchStub = (url: string) => Promise<Response>;

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function withFetch(
  stub: FetchStub,
  check: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) =>
    stub(String(input))) as typeof fetch;
  try {
    await check();
  } finally {
    globalThis.fetch = original;
  }
}

const staleLive = {
  prices: [
    {
      fuel_type: "petrol_92",
      source: "cpc",
      price_lkr: 414,
      recorded_at: "2026-06-30",
    },
  ],
};

async function main(): Promise<void> {
  await withFetch(
    async () => jsonResponse(staleLive),
    async () => {
      const data = await fetchOctanePrices();
      assert.equal(data.bundled, true);
      assert.equal(data.prices.length, 5);
      assert.equal(pickCpcPrice(data.prices, "petrol_92")?.price_lkr, 414);
      assert.ok(data.prices.every((price) => price.bundled));
    },
  );

  await withFetch(
    async () => {
      throw new Error("offline");
    },
    async () => {
      const data = await fetchOctanePrices();
      assert.equal(data.bundled, true);
      assert.equal(pickCpcPrice(data.prices, "auto_diesel")?.recorded_at, "2026-06-30");

      const history = await fetchOctanePriceHistory("petrol_92", 90);
      assert.equal(history.bundled, true);
      assert.equal(history.points.length, 90);
      assert.equal(history.points.at(-1)?.recorded_at, "2026-06-30");
      assert.equal(history.points.at(-1)?.price_lkr, 414);
    },
  );

  await withFetch(
    async (url) => {
      if (url.includes("/prices/latest")) {
        return jsonResponse({
          prices: [
            {
              fuel_type: "petrol_92",
              source: "cpc",
              price_lkr: 450,
              recorded_at: "2026-07-10",
            },
          ],
        });
      }
      return jsonResponse({
        points: [{ recorded_at: "2026-07-10", price_lkr: 450 }],
      });
    },
    async () => {
      const data = await fetchOctanePrices();
      assert.equal(data.bundled, false);
      assert.equal(data.prices[0]?.bundled, false);
      assert.equal(pickCpcPrice(data.prices, "petrol_92")?.price_lkr, 450);

      const history = await fetchOctanePriceHistory("petrol_92", 90);
      assert.equal(history.bundled, false);
      assert.equal(history.points.at(-1)?.recorded_at, "2026-07-10");
      assert.equal(history.points.at(-2)?.recorded_at, "2026-06-30");
    },
  );

  console.log("fuel-history walk test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
