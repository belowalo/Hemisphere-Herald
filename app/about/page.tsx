import type { Metadata } from "next";
import Link from "next/link";
import { ReaderPage, ReaderTitle } from "@/components/reader-page";

export const metadata: Metadata = {
  title: "About and sources | Hemisphere Herald",
  description: "How Hemisphere Herald collects and presents global news, with publisher and map credits.",
  alternates: { canonical: "/about" },
};

const externalLinkStyle = "text-[var(--accent)] underline underline-offset-4";

export default function AboutPage() {
  return (
    <ReaderPage>
      <ReaderTitle>About Hemisphere Herald</ReaderTitle>
      <p className="mt-5 max-w-prose text-base leading-7 text-[var(--muted)]">
        Hemisphere Herald maps current reporting so readers can find coverage by country and follow it back to the publisher.
        The live index groups headlines and publisher metadata into story pages.
      </p>
      <div className="mt-8 max-w-prose space-y-8 text-sm leading-7 text-[var(--muted)]">
        <section>
          <h2 className="text-xl font-semibold text-white">News and attribution</h2>
          <p className="mt-2">
            The collector uses publisher RSS, Google News, Bing News, and GDELT headline metadata. Story pages show linked publisher
            headlines, attributed metadata, and known publication times. Publishers own their reporting.
          </p>
          <p className="mt-2">
            Coverage varies with the reporting available to the index. <Link href="/methodology" className={externalLinkStyle}>Read how stories are grouped and scored</Link>,
            or <Link href="/status" prefetch={false} className={externalLinkStyle}>check feed status</Link>.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Map and terrain credits</h2>
          <p className="mt-2">
            The globe uses <a href="https://maplibre.org/" className={externalLinkStyle}>MapLibre GL JS</a>.
            Satellite imagery is <a href="https://cloudless.eox.at/" className={externalLinkStyle}>Sentinel-2 cloudless by EOX</a>,
            with modified Copernicus Sentinel data 2016, licensed under CC BY 4.0.
            Elevation is from <a href="https://registry.opendata.aws/terrain-tiles/" className={externalLinkStyle}>Mapzen terrain tiles</a> via AWS Open Data,
            which lists the underlying elevation datasets and attributions.
          </p>
          <p className="mt-2">Capital markers are geographic reference points. They do not identify where a story happened.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Corrections</h2>
          <p className="mt-2">
            <Link href="/corrections" className={externalLinkStyle}>Prepare a correction report</Link> for an incorrect country, a duplicate story,
            a broken source link, or an attribution issue.
          </p>
        </section>
      </div>
    </ReaderPage>
  );
}
