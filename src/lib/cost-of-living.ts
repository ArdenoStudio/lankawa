import colData from "@/data/cost-of-living-seed.json";
import foodData from "@/data/food-seed.json";
import { getFoodData } from "@/lib/integrations/food";
import { fetchOctanePrices, pickCpcPrice } from "@/lib/integrations/octane";
import { getPropertyData } from "@/lib/integrations/propertylk";
import type {
  CoconutIndex,
  CostOfLivingDistrict,
  CostOfLivingInputHonesty,
  CostOfLivingSnapshot,
  FoodSnapshot,
} from "./types";

const seedSnapshot = colData as CostOfLivingSnapshot;
const seedFoodSnapshot = foodData as FoodSnapshot;

function extractCoconutIndex(
  food: Pick<FoodSnapshot, "asOf" | "sourceName" | "stapleItems">,
): CoconutIndex | undefined {
  const coconut = food.stapleItems.find((item) => item.slug === "coconut");
  if (!coconut) {
    return undefined;
  }

  return {
    priceLkr: coconut.priceLkr,
    unit: coconut.unit,
    asOf: food.asOf,
    provenance: `${food.sourceName} · ${coconut.source}`,
  };
}

function withCostOfLivingMetadata(
  snapshot: CostOfLivingSnapshot,
  inputHonesty: CostOfLivingInputHonesty,
  coconut: CoconutIndex | undefined,
): CostOfLivingSnapshot {
  return {
    ...snapshot,
    inputHonesty,
    coconut,
  };
}

export function getCostOfLivingSnapshot(): CostOfLivingSnapshot {
  return seedSnapshot;
}

/** Reject after `ms` so a slow fallback chain cannot stall static generation. */
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`budget exceeded after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** The food chain walks up to five upstreams; cap it well under the page budget. */
const FOOD_INPUT_BUDGET_MS = 8000;

export async function getCostOfLivingData(): Promise<CostOfLivingSnapshot> {
  const [fuelResult, foodResult, propertyResult] = await Promise.allSettled([
    fetchOctanePrices(),
    withDeadline(getFoodData(), FOOD_INPUT_BUDGET_MS),
    getPropertyData(),
  ]);

  let fuelPrice = seedSnapshot.fuelPricePetrol92;
  let fuelHonesty: CostOfLivingInputHonesty["fuel"] = "seed";
  if (fuelResult.status === "fulfilled") {
    const petrol92 = pickCpcPrice(fuelResult.value.prices, "petrol_92");
    if (petrol92?.price_lkr) {
      fuelPrice = Math.round(petrol92.price_lkr);
      fuelHonesty = "live";
    }
  }

  let foodBasketNational = seedSnapshot.districts.find((d) => d.slug === "colombo")
    ?.foodBasketLkr;
  let foodSnapshot: FoodSnapshot = seedFoodSnapshot;
  let foodHonesty: CostOfLivingInputHonesty["food"] = "seed";
  if (foodResult.status === "fulfilled") {
    foodSnapshot = foodResult.value;
    foodHonesty = foodResult.value.provenance;
    if (foodResult.value.provenance !== "seed") {
      foodBasketNational = foodResult.value.essentialsBasketLkr;
    }
  }
  const coconut = extractCoconutIndex(foodSnapshot);

  let propertyHonesty: CostOfLivingInputHonesty["property"] = "seed";
  const propertyBySlug = new Map<string, number>();
  if (propertyResult.status === "fulfilled") {
    const property = propertyResult.value;
    // Only a live partner API counts as a live input; modelled district bands
    // and seeds are both reported as seed so the page never claims more than
    // it has.
    if (property.sourceId.endsWith("_api")) {
      propertyHonesty = "live";
      const colombo =
        property.districts.find((d) => d.slug === "colombo")?.medianPerPerch ?? 1;
      for (const district of property.districts) {
        propertyBySlug.set(
          district.slug,
          Math.round((district.medianPerPerch / colombo) * 100),
        );
      }
    }
  }

  const inputHonesty: CostOfLivingInputHonesty = {
    fuel: fuelHonesty,
    property: propertyHonesty,
    food: foodHonesty,
    coconut: foodHonesty,
  };

  const liveInputs =
    fuelHonesty === "live" ||
    foodHonesty !== "seed" ||
    propertyHonesty === "live";
  if (!liveInputs) {
    return withCostOfLivingMetadata(seedSnapshot, inputHonesty, coconut);
  }

  const seedColomboFood =
    seedSnapshot.districts.find((d) => d.slug === "colombo")?.foodBasketLkr ??
    70_000;
  const foodScale =
    foodBasketNational && seedColomboFood > 0
      ? foodBasketNational / seedColomboFood
      : 1;

  const districts: CostOfLivingDistrict[] = seedSnapshot.districts.map(
    (district) => {
      const propertyComponent =
        propertyBySlug.get(district.slug) ?? district.propertyComponent;
      const foodBasketLkr = Math.round(district.foodBasketLkr * foodScale);
      const fuelComponent = 100;
      // Keep relative ranking from seed index; refresh components from live inputs.
      const index = Math.round(
        district.index * 0.55 +
          propertyComponent * 0.25 +
          (foodBasketLkr / seedColomboFood) * 100 * 0.2,
      );

      return {
        ...district,
        fuelComponent,
        propertyComponent,
        foodBasketLkr,
        index,
      };
    },
  );

  districts.sort((a, b) => b.index - a.index);
  const ranked = districts.map((district, rank) => ({
    ...district,
    rank: rank + 1,
  }));

  const nationalIndex = Math.round(
    ranked.reduce((sum, district) => sum + district.index, 0) / ranked.length,
  );

  return withCostOfLivingMetadata(
    {
      sourceId: "cost_of_living_composite",
      sourceName: "Lankawa cost of living composite",
      asOf: new Date().toISOString().slice(0, 10),
      nationalIndex,
      fuelPricePetrol92: fuelPrice,
      districts: ranked,
    },
    inputHonesty,
    coconut,
  );
}

export function getCostOfLivingForDistrict(
  slug: string,
): CostOfLivingDistrict | undefined {
  return seedSnapshot.districts.find((district) => district.slug === slug);
}

export function getRankedCostOfLivingDistricts(): CostOfLivingDistrict[] {
  return [...seedSnapshot.districts].sort((a, b) => a.rank - b.rank);
}

export function formatColIndex(index: number): string {
  return index.toFixed(0);
}

export function getColIndexColor(index: number, nationalIndex: number): string {
  const ratio = index / nationalIndex;
  if (ratio >= 1.2) {
    return "#f5f5f5";
  }
  if (ratio >= 1.0) {
    return "#e5e5e5";
  }
  if (ratio >= 0.85) {
    return "#d4d4d4";
  }
  return "#737373";
}
