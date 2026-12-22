import type { Metadata } from "next";
import { WatchedPage } from "@/components/WatchedPage";

export const metadata: Metadata = { title: "Obserwowane" };

export default function Page() {
  return <WatchedPage />;
}
