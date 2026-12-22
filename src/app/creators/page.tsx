import type { Metadata } from "next";
import { CreatorsPage } from "@/components/CreatorsPage";

export const metadata: Metadata = { title: "Twórcy" };

export default function Page() {
  return <CreatorsPage />;
}
