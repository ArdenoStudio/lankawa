import { DISTRICTS } from "@/lib/districts";
import { getVehicleSnapshot } from "@/lib/vehicle";
import type {
  VehicleDistrictPrice,
  VehicleDistrictVelocity,
  VehicleMakeStat,
  VehiclePriceIndexPoint,
  VehicleSnapshot,
  VehicleTrendPoint,
} from "@/lib/types";

/**
 * Motormila publishes a public static snapshot tier rebuilt daily. The
 * previous AutoLens vehicle API was frozen in October 2026 and served a
 * different backend, so this adapter reads the R2 snapshot instead.
 */
const SNAPSHOT_BASE = (
  process.env.VEHICLE_SNAPSHOT_BASE ??
  "https://pub-f15911ef9a914db9a44e1fd6b47dfe4e.r2.dev/snapshots/latest"
).replace(/\/+$/, "");

const FETCH_TIMEOUT_MS = 8000;
const REVALIDATE_SECONDS = 3600;

const SOURCE_ID = "motormila_snapshot";
const SOURCE_NAME = "Motormila market index";

export interface SnapshotStatsSummary {
  total_listings: number;
  avg_price_lkr: number;
  good_deals_count: number;
  source_count: number;
  last_updated: string;
  listings_this_week?: number | null;
  top_makes?: VehicleMakeRow[];
}

export interface SnapshotDistrictPoint {
  district: string;
  count: number;
  avg_price_lkr: number;
  median_price_lkr: number;
  top_make: string;
  top_model: string;
}

interface VehicleMakeRow {
  make: string;
  count: number;
}

interface SnapshotManifest {
  generated_at: string;
  listing_count: number;
}

interface SnapshotPriceIndex {
  base_period: string;
  latest_period: string;
  points: Array<{
    period: string;
    index_value: number;
    mom_change_pct: number | null;
    listing_count: number;
  }>;
}

interface SnapshotPriceTrend {
  points: Array<{
    year: number;
    month: number;
    median_price_lkr: number;
    listing_count: number;
  }>;
}

interface SnapshotVelocity {
  points: Array<{
    district: string;
    listing_count: number;
    new_7d_count: number;
    velocity_score: number;
  }>;
}

export interface VehicleSnapshotPayload {
  summary: SnapshotStatsSummary | null;
  districtPrices: { points: SnapshotDistrictPoint[] } | null;
  makes: VehicleMakeRow[] | null;
  manifest: SnapshotManifest | null;
  priceIndex: SnapshotPriceIndex | null;
  trends: SnapshotPriceTrend | null;
  velocity: SnapshotVelocity | null;
}

export function resolveVehicleDistrictSlug(name: string): string | null {
  const normalized = (name ?? "").trim().toLowerCase();
  if (!normalized || normalized === "sri lanka") {
    return null;
  }
  // Motormila uses the "Moneragala" spelling; the district registry uses
  // "monaragala". PropertyLK has the same quirk.
  if (normalized === "moneragala") {
    return "monaragala";
  }

  const slug = normalized.replace(/\s+/g, "-");
  if (DISTRICTS.some((district) => district.slug === slug)) {
    return slug;
  }
  const byName = DISTRICTS.find(
    (district) => district.name.toLowerCase() === normalized,
  );
  return byName?.slug ?? null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function mapDistrictPoint(
  point: SnapshotDistrictPoint,
): VehicleDistrictPrice | null {
  const slug = resolveVehicleDistrictSlug(point?.district);
  if (
    !slug ||
    !isFiniteNumber(point.median_price_lkr) ||
    !isFiniteNumber(point.avg_price_lkr)
  ) {
    return null;
  }
  return {
    slug,
    districtName: point.district.trim(),
    listingCount: isFiniteNumber(point.count) ? point.count : 0,
    medianPriceLkr: Math.round(point.median_price_lkr),
    avgPriceLkr: Math.round(point.avg_price_lkr),
    topMake: (point.top_make ?? "").trim(),
    topModel: (point.top_model ?? "").trim(),
  };
}

/**
 * Snapshots can carry the same district twice under spelling variants that
 * resolve to one slug. Merge so each district appears exactly once: listing
 * counts sum, prices are listing-weighted, labels come from the largest row.
 */
function dedupeDistrictPrices(
  points: VehicleDistrictPrice[],
): VehicleDistrictPrice[] {
  const bySlug = new Map<string, VehicleDistrictPrice[]>();
  for (const point of points) {
    const group = bySlug.get(point.slug);
    if (group) {
      group.push(point);
    } else {
      bySlug.set(point.slug, [point]);
    }
  }

  const merged: VehicleDistrictPrice[] = [];
  for (const group of bySlug.values()) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    const total = group.reduce((sum, item) => sum + item.listingCount, 0);
    const biggest = [...group].sort(
      (a, b) => b.listingCount - a.listingCount,
    )[0];
    const weighted = (pick: (item: VehicleDistrictPrice) => number) =>
      total > 0
        ? Math.round(
            group.reduce((sum, item) => sum + pick(item) * item.listingCount, 0) /
              total,
          )
        : Math.round(
            group.reduce((sum, item) => sum + pick(item), 0) / group.length,
          );
    merged.push({
      slug: biggest.slug,
      districtName: biggest.districtName,
      listingCount: total,
      medianPriceLkr: weighted((item) => item.medianPriceLkr),
      avgPriceLkr: weighted((item) => item.avgPriceLkr),
      topMake: biggest.topMake,
      topModel: biggest.topModel,
    });
  }
  return merged;
}

function mapDistrictVelocity(point: {
  district: string;
  listing_count: number;
  new_7d_count: number;
  velocity_score: number;
}): VehicleDistrictVelocity | null {
  const slug = resolveVehicleDistrictSlug(point?.district);
  if (!slug || !isFiniteNumber(point.velocity_score)) {
    return null;
  }
  return {
    slug,
    districtName: point.district.trim(),
    listingCount: isFiniteNumber(point.listing_count) ? point.listing_count : 0,
    new7dCount: isFiniteNumber(point.new_7d_count) ? point.new_7d_count : 0,
    velocityScore: point.velocity_score,
  };
}

function mapPriceIndex(
  feed: SnapshotPriceIndex | null,
): VehiclePriceIndexPoint[] {
  if (!Array.isArray(feed?.points)) {
    return [];
  }
  return feed.points
    .filter(
      (point) =>
        typeof point?.period === "string" &&
        point.period.length > 0 &&
        isFiniteNumber(point.index_value),
    )
    .map((point) => ({
      period: point.period,
      indexValue: point.index_value,
      momChangePct: isFiniteNumber(point.mom_change_pct)
        ? point.mom_change_pct
        : null,
      listingCount: isFiniteNumber(point.listing_count)
        ? point.listing_count
        : 0,
    }));
}

function mapTrends(feed: SnapshotPriceTrend | null): VehicleTrendPoint[] {
  if (!Array.isArray(feed?.points)) {
    return [];
  }
  return feed.points
    .filter(
      (point) =>
        isFiniteNumber(point?.year) &&
        isFiniteNumber(point.month) &&
        isFiniteNumber(point.median_price_lkr),
    )
    .map((point) => ({
      year: point.year,
      month: point.month,
      medianPriceLkr: Math.round(point.median_price_lkr),
      listingCount: isFiniteNumber(point.listing_count)
        ? point.listing_count
        : 0,
    }));
}

function mapVelocity(feed: SnapshotVelocity | null): VehicleDistrictVelocity[] {
  if (!Array.isArray(feed?.points)) {
    return [];
  }
  return feed.points
    .map(mapDistrictVelocity)
    .filter((point): point is VehicleDistrictVelocity => point != null)
    .sort((a, b) => b.velocityScore - a.velocityScore);
}

/**
 * Pure mapping from the snapshot files to `VehicleSnapshot`. Core numbers
 * (summary + district prices) are required; every optional feed is omitted
 * from the result when it is missing or malformed so a single failed file
 * never sinks the snapshot.
 */
export function buildVehicleSnapshot(
  payload: VehicleSnapshotPayload,
): VehicleSnapshot | null {
  const { summary, districtPrices } = payload;
  if (
    !summary ||
    !isFiniteNumber(summary.total_listings) ||
    !isFiniteNumber(summary.avg_price_lkr) ||
    !Array.isArray(districtPrices?.points)
  ) {
    return null;
  }

  const districts = dedupeDistrictPrices(
    districtPrices.points
      .map(mapDistrictPoint)
      .filter((point): point is VehicleDistrictPrice => point != null),
  ).sort((a, b) => b.listingCount - a.listingCount);

  if (districts.length === 0) {
    return null;
  }

  const makeRows =
    Array.isArray(payload.makes) && payload.makes.length > 0
      ? payload.makes
      : (summary.top_makes ?? []);
  const popularMakes: VehicleMakeStat[] = makeRows
    .filter((row) => typeof row?.make === "string" && isFiniteNumber(row.count))
    .slice(0, 8)
    .map((row) => ({ make: row.make, count: row.count }));

  const snapshot: VehicleSnapshot = {
    sourceId: SOURCE_ID,
    sourceName: SOURCE_NAME,
    asOf: payload.manifest?.generated_at ?? summary.last_updated,
    totalListings: summary.total_listings,
    avgPriceLkr: Math.round(summary.avg_price_lkr),
    goodDealsCount: isFiniteNumber(summary.good_deals_count)
      ? summary.good_deals_count
      : 0,
    sourceCount: isFiniteNumber(summary.source_count) ? summary.source_count : 0,
    popularMakes,
    districts,
  };

  if (isFiniteNumber(summary.listings_this_week)) {
    snapshot.listingsThisWeek = summary.listings_this_week;
  }

  const priceIndex = mapPriceIndex(payload.priceIndex);
  if (priceIndex.length > 0) {
    snapshot.priceIndex = priceIndex;
    if (payload.priceIndex?.base_period) {
      snapshot.priceIndexBase = payload.priceIndex.base_period;
    }
  }

  const trends = mapTrends(payload.trends);
  if (trends.length > 0) {
    snapshot.trends = trends;
  }

  const velocity = mapVelocity(payload.velocity);
  if (velocity.length > 0) {
    snapshot.velocity = velocity;
  }

  return snapshot;
}

async function fetchSnapshotFile<T>(file: string): Promise<T | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(`${SNAPSHOT_BASE}/${file}`, {
      signal: controller.signal,
      next: { revalidate: REVALIDATE_SECONDS },
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchVehicleSnapshot(): Promise<VehicleSnapshot | null> {
  const [summary, districtPrices, makes, manifest, priceIndex, trends, velocity] =
    await Promise.all([
      fetchSnapshotFile<SnapshotStatsSummary>("stats-summary.json"),
      fetchSnapshotFile<{ points: SnapshotDistrictPoint[] }>(
        "district-prices.json",
      ),
      fetchSnapshotFile<VehicleMakeRow[]>("listing-makes.json"),
      fetchSnapshotFile<SnapshotManifest>("manifest.json"),
      fetchSnapshotFile<SnapshotPriceIndex>("price-index.json"),
      fetchSnapshotFile<SnapshotPriceTrend>("price-trends.json"),
      fetchSnapshotFile<SnapshotVelocity>("district-velocity.json"),
    ]);

  return buildVehicleSnapshot({
    summary,
    districtPrices,
    makes,
    manifest,
    priceIndex,
    trends,
    velocity,
  });
}

export async function getVehicleData(): Promise<VehicleSnapshot> {
  const live = await fetchVehicleSnapshot();
  return live ?? getVehicleSnapshot();
}
