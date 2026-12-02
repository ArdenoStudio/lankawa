import {
  getFuelHistorySeries,
  getHistoryAsOf,
  getLatestKnownPrices,
  getRevisionEvents,
} from "../fuel-history";
import { computeFreshnessTier } from "../freshness";
import type { FreshnessTier } from "../types";

/**
 * Octane price reader.
 *
 * The upstream Octane API froze at 2026-06-30, so every call now resolves
 * against the bundled CPC snapshot in `@/data/fuel-history.json` unless the
 * live API answers with a record strictly newer than that snapshot's asOf.
 * Each price therefore carries its true `recorded_at` plus `bundled`, which
 * callers must use to label freshness instead of assuming the data is live.
 */

const OCTANE_BASE =
  process.env.OCTANE_API_BASE ?? "https://octane-api.fly.dev";

export interface OctanePrice {
  fuel_type: string;
  source: string;
  price_lkr: number;
  recorded_at: string;
  /** True when this price came from the bundled snapshot, not the live API. */
  bundled: boolean;
}

export interface OctaneLatestResponse {
  prices: OctanePrice[];
  /** False only when the live API returned records newer than the bundle. */
  bundled: boolean;
}

function isStrictlyNewerThanBundle(recordedAt: string | undefined): boolean {
  if (!recordedAt) {
    return false;
  }
  const observedMs = Date.parse(recordedAt);
  if (Number.isNaN(observedMs)) {
    return false;
  }
  const observedDay = new Date(observedMs).toISOString().slice(0, 10);
  return observedDay > getHistoryAsOf();
}

function bundledPrices(): OctanePrice[] {
  return Object.values(getLatestKnownPrices()).map((price) => ({
    fuel_type: price.fuel,
    source: "cpc",
    price_lkr: price.priceLkr,
    recorded_at: price.recordedAt,
    bundled: true,
  }));
}

async function fetchLivePrices(): Promise<OctanePrice[] | null> {
  try {
    const response = await fetch(`${OCTANE_BASE}/v1/prices/latest`, {
      signal: AbortSignal.timeout(8_000),
      next: { revalidate: 3600 },
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as { prices?: OctanePrice[] };
    return Array.isArray(body.prices) && body.prices.length > 0
      ? body.prices
      : null;
  } catch {
    return null;
  }
}

export async function fetchOctanePrices(): Promise<OctaneLatestResponse> {
  const live = await fetchLivePrices();
  if (live) {
    const newest = live.reduce<string | undefined>(
      (latest, price) =>
        !latest || price.recorded_at > latest ? price.recorded_at : latest,
      undefined,
    );
    if (isStrictlyNewerThanBundle(newest)) {
      return {
        prices: live.map((price) => ({ ...price, bundled: false })),
        bundled: false,
      };
    }
  }
  return { prices: bundledPrices(), bundled: true };
}

export function pickCpcPrice(
  prices: OctanePrice[],
  fuelType: string,
): OctanePrice | undefined {
  return prices.find(
    (price) => price.fuel_type === fuelType && price.source === "cpc",
  );
}

/**
 * Freshness for a price row: bundled rows are a seed snapshot, never "fresh",
 * however recently the page happened to render them.
 */
export function fuelPriceFreshnessTier(
  price: Pick<OctanePrice, "bundled" | "recorded_at">,
  cadenceMinutes: number,
  now = Date.now(),
): FreshnessTier {
  return price.bundled
    ? "seed"
    : computeFreshnessTier(price.recorded_at, cadenceMinutes, now);
}

export interface OctaneHistoryPoint {
  recorded_at: string;
  price_lkr: number;
}

export interface OctaneHistoryResponse {
  fuel_type: string;
  source: string;
  days: number;
  points: OctaneHistoryPoint[];
  /** False when at least one live point contributed to the series. */
  bundled: boolean;
}

async function fetchLiveHistory(
  fuelType: string,
  days: number,
): Promise<OctaneHistoryPoint[] | null> {
  const params = new URLSearchParams({
    fuel: fuelType,
    source: "cpc",
    limit: String(days),
  });
  try {
    const response = await fetch(
      `${OCTANE_BASE}/v1/prices/history?${params.toString()}`,
      {
        signal: AbortSignal.timeout(8_000),
        next: { revalidate: 3600 },
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as {
      points?: OctaneHistoryPoint[];
    };
    const points = (body.points ?? []).filter(
      (point) =>
        !Number.isNaN(Date.parse(point.recorded_at)) &&
        Number.isFinite(point.price_lkr),
    );
    return points.length > 0 ? points : null;
  } catch {
    return null;
  }
}

function bundledHistoryPoints(fuelType: string): OctaneHistoryPoint[] {
  return (getFuelHistorySeries(fuelType) ?? []).map((point) => ({
    recorded_at: point.date,
    price_lkr: point.priceLkr,
  }));
}

export async function fetchOctanePriceHistory(
  fuelType: string,
  days = 90,
): Promise<OctaneHistoryResponse> {
  const history = bundledHistoryPoints(fuelType);
  const live = await fetchLiveHistory(fuelType, days);
  const newestLive = live?.reduce<string | undefined>(
    (latest, point) =>
      !latest || point.recorded_at > latest ? point.recorded_at : latest,
    undefined,
  );

  if (live && isStrictlyNewerThanBundle(newestLive)) {
    const merged = new Map(
      history.map((point) => [point.recorded_at, point.price_lkr]),
    );
    for (const point of live) {
      merged.set(point.recorded_at, point.price_lkr);
    }
    const points = [...merged.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([recorded_at, price_lkr]) => ({ recorded_at, price_lkr }));
    return {
      fuel_type: fuelType,
      source: "cpc",
      days,
      points: points.slice(-days),
      bundled: false,
    };
  }

  return {
    fuel_type: fuelType,
    source: "cpc",
    days,
    points: history.slice(-days),
    bundled: true,
  };
}

export interface OctanePriceChange {
  fuel_type: string;
  recorded_at: string;
  price_lkr: number;
  previous_lkr: number;
  delta_lkr: number;
  delta_pct: number;
}

export interface OctaneChangesResponse {
  source: string;
  changes: OctanePriceChange[];
  /** False only when the live API returned changes newer than the bundle. */
  bundled: boolean;
}

async function fetchLiveChanges(
  limit: number,
): Promise<OctanePriceChange[] | null> {
  const params = new URLSearchParams({
    source: "cpc",
    limit: String(limit),
  });
  try {
    const response = await fetch(
      `${OCTANE_BASE}/v1/prices/changes?${params.toString()}`,
      {
        signal: AbortSignal.timeout(8_000),
        next: { revalidate: 3600 },
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as { changes?: OctanePriceChange[] };
    return Array.isArray(body.changes) && body.changes.length > 0
      ? body.changes
      : null;
  } catch {
    return null;
  }
}

function bundledChanges(limit: number): OctanePriceChange[] {
  return getRevisionEvents(limit).map((revision) => {
    const deltaLkr = revision.priceLkr - revision.previousLkr;
    return {
      fuel_type: revision.fuel,
      recorded_at: revision.recordedAt,
      price_lkr: revision.priceLkr,
      previous_lkr: revision.previousLkr,
      delta_lkr: Math.round(deltaLkr * 100) / 100,
      delta_pct:
        Math.round((deltaLkr / revision.previousLkr) * 10_000) / 100,
    };
  });
}

export async function fetchOctanePriceChanges(
  limit = 40,
): Promise<OctaneChangesResponse> {
  const live = await fetchLiveChanges(limit);
  const newestLive = live?.reduce<string | undefined>(
    (latest, change) =>
      !latest || change.recorded_at > latest ? change.recorded_at : latest,
    undefined,
  );
  if (live && isStrictlyNewerThanBundle(newestLive)) {
    return { source: "cpc", changes: live.slice(0, limit), bundled: false };
  }
  return { source: "cpc", changes: bundledChanges(limit), bundled: true };
}

export interface OctaneWorldCountryPrice {
  country: string;
  price_usd: number;
  recorded_at: string;
}

export interface OctaneWorldComparison {
  fuel_type: string;
  fuel_category: string;
  sri_lanka: {
    price_lkr: number;
    price_usd: number;
    recorded_at: string;
  };
  world_average_usd: number;
  delta_vs_world_pct: number;
  neighbors: OctaneWorldCountryPrice[];
  fx_rate_used: number;
}

export async function fetchOctaneWorldComparison(): Promise<OctaneWorldComparison> {
  const response = await fetch(`${OCTANE_BASE}/v1/comparison/world`, {
    signal: AbortSignal.timeout(8_000),
    next: { revalidate: 3600 },
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`Octane world comparison API returned ${response.status}`);
  }

  return response.json() as Promise<OctaneWorldComparison>;
}
