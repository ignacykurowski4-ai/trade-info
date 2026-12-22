import type { Metadata } from "next";
import { AssetPage } from "@/components/AssetPage";

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const { symbol } = await params;
  const clean = decodeURIComponent(symbol).toUpperCase();
  return { title: clean };
}

export default async function Page({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  return <AssetPage symbol={decodeURIComponent(symbol).toUpperCase()} />;
}
