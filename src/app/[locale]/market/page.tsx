import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { MonoLineChart } from "@/components/charts/MonoLineChart";
import { fetchOctanePrices, pickCpcPrice } from "@/lib/integrations/octane";
import {
  formatPropertyPrice,
  getNationalMedianPerPerch,
  getPropertyData,
} from "@/lib/property";
import { getSourceProvenancePath } from "@/lib/sources";
import { formatVehiclePrice, getVehicleData } from "@/lib/vehicle";

export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "market" });
  return { title: t("title"), description: t("subtitle") };
}

export default async function MarketPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("market");

  const [vehicleResult, propertyResult, fuelResult] = await Promise.allSettled([
    getVehicleData(),
    getPropertyData(),
    fetchOctanePrices(),
  ]);

  const vehicle = vehicleResult.status === "fulfilled" ? vehicleResult.value : null;
  const property = propertyResult.status === "fulfilled" ? propertyResult.value : null;
  const petrol92 =
    fuelResult.status === "fulfilled"
      ? pickCpcPrice(fuelResult.value.prices, "petrol_92")
      : null;
  const nationalPerch = property ? getNationalMedianPerPerch(property) : null;

  const landBySlug = new Map<string, number>();
  for (const district of property?.districts ?? []) {
    landBySlug.set(district.slug, district.medianPerPerch);
  }

  const rows = (vehicle?.districts ?? [])
    .map((district) => {
      const perPerch = landBySlug.get(district.slug) ?? null;
      const perches =
        perPerch && perPerch > 0 ? district.medianPriceLkr / perPerch : null;
      return { district, perPerch, perches };
    })
    .sort((a, b) => b.district.listingCount - a.district.listingCount);

  const indexPoints = vehicle?.priceIndex ?? [];
  const latestIndex = indexPoints.at(-1);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold text-white">{t("title")}</h1>
        <p className="mt-2 max-w-2xl text-slate-400">{t("subtitle")}</p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <dt className="text-sm text-slate-500">{t("vehicleListings")}</dt>
          <dd className="mt-2 text-3xl font-semibold text-white">
            {vehicle ? vehicle.totalListings.toLocaleString() : "—"}
          </dd>
          {vehicle ? (
            <dd className="mt-1 text-xs text-slate-500">
              {t("asOf", { date: vehicle.asOf.slice(0, 10) })}
            </dd>
          ) : null}
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <dt className="text-sm text-slate-500">{t("vehicleAverage")}</dt>
          <dd className="mt-2 text-3xl font-semibold text-white">
            {vehicle ? `LKR ${formatVehiclePrice(vehicle.avgPriceLkr)}` : "—"}
          </dd>
          {vehicle ? (
            <dd className="mt-1 text-xs text-slate-500">
              {t("indexPeriod", {
                period: latestIndex?.period ?? "—",
                value: latestIndex ? latestIndex.indexValue.toFixed(1) : "—",
              })}
            </dd>
          ) : null}
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <dt className="text-sm text-slate-500">{t("landPerPerch")}</dt>
          <dd className="mt-2 text-3xl font-semibold text-white">
            {nationalPerch ? `LKR ${formatPropertyPrice(nationalPerch)}` : "—"}
          </dd>
          <dd className="mt-1 text-xs text-slate-500">
            {t("modelledBands")}
          </dd>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <dt className="text-sm text-slate-500">{t("petrol92")}</dt>
          <dd className="mt-2 text-3xl font-semibold text-white">
            {petrol92 ? `LKR ${petrol92.price_lkr.toFixed(2)}` : "—"}
          </dd>
          <dd className="mt-1 text-xs text-slate-500">
            {petrol92 ? t("asOf", { date: petrol92.recorded_at }) : t("unavailable")}
          </dd>
        </div>
      </dl>

      {indexPoints.length >= 2 ? (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">{t("indexTitle")}</h2>
          <p className="max-w-2xl text-sm text-slate-400">{t("indexSubtitle")}</p>
          <MonoLineChart
            id="market-price-index"
            ariaLabel={t("indexAria")}
            series={[
              {
                id: "vehicle-index",
                label: t("indexSeries"),
                values: indexPoints.map((point) => ({
                  date: `${point.period}-01`,
                  value: point.indexValue,
                })),
                className: "text-teal-300",
                area: true,
              },
            ]}
            startLabel={indexPoints[0]?.period}
            endLabel={latestIndex?.period}
            valueFormat={(value) => value.toFixed(0)}
          />
          <p className="text-xs text-slate-500">
            {t("indexBase", { base: vehicle?.priceIndexBase ?? "—" })}
          </p>
        </section>
      ) : null}

      <section className="space-y-4">
        <h2 className="text-xl font-semibold text-white">{t("tableTitle")}</h2>
        <p className="max-w-2xl text-sm text-slate-400">{t("tableSubtitle")}</p>
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead className="bg-white/5 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">{t("district")}</th>
                <th className="px-4 py-3 font-medium">{t("vehicleMedian")}</th>
                <th className="px-4 py-3 font-medium">{t("listings")}</th>
                <th className="px-4 py-3 font-medium">{t("landPerPerch")}</th>
                <th className="px-4 py-3 font-medium">{t("perchesPerVehicle")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map(({ district, perPerch, perches }) => (
                <tr key={district.slug} className="text-slate-200">
                  <td className="px-4 py-3">
                    <Link
                      href={`/districts/${district.slug}`}
                      className="text-teal-300 hover:text-teal-200"
                    >
                      {district.districtName}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    LKR {formatVehiclePrice(district.medianPriceLkr)}
                  </td>
                  <td className="px-4 py-3">
                    {district.listingCount.toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    {perPerch ? `LKR ${formatPropertyPrice(perPerch)}` : "—"}
                  </td>
                  <td className="px-4 py-3">
                    {perches ? perches.toFixed(1) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">
          {t("sourcesNote")}{" "}
          <Link
            href={getSourceProvenancePath(
              vehicle?.sourceId ?? "vehicle_platform_seed",
            )}
            className="text-teal-300 hover:text-teal-200"
          >
            {vehicle?.sourceName ?? t("unavailable")}
          </Link>
          {" · "}
          <Link href="/vehicles" className="text-teal-300 hover:text-teal-200">
            {t("goVehicles")}
          </Link>
          {" · "}
          <Link href="/property" className="text-teal-300 hover:text-teal-200">
            {t("goProperty")}
          </Link>
          {" · "}
          <Link href="/fuel" className="text-teal-300 hover:text-teal-200">
            {t("goFuel")}
          </Link>
        </p>
      </section>
    </div>
  );
}
