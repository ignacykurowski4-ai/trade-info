import type { Metadata, Viewport } from "next";
import { DM_Sans, Newsreader } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppProvider";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { PwaRegister } from "@/components/PwaRegister";

const newsreader = Newsreader({
  subsets: ["latin", "latin-ext"],
  variable: "--font-newsreader",
  display: "swap",
  style: ["normal", "italic"],
});

const dmSans = DM_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-dm-sans",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3000"),
  title: {
    default: "Trade Info — briefing rynkowy",
    template: "%s · Trade Info",
  },
  description:
    "Trade Info pokazuje, co ludzie mówią o aktywach w internecie: YouTube, TikTok, Instagram, X, Bluesky i RSS w jednej karcie każdego aktywa.",
  applicationName: "Trade Info",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
  appleWebApp: {
    capable: true,
    title: "Trade Info",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: "Trade Info — briefing rynkowy",
    description: "Co ludzie mówią o aktywach w internecie. Wydźwięk, powody zmiany ceny i skuteczność twórców.",
    type: "website",
    siteName: "Trade Info",
  },
};

export const viewport: Viewport = {
  themeColor: "#111715",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${newsreader.variable} ${dmSans.variable}`}>
      <body className="font-sans antialiased">
        <AppProvider>
          <div className="flex min-h-screen flex-col">
            <SiteHeader />
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 pt-6 sm:px-6 lg:px-8">{children}</main>
            <SiteFooter />
          </div>
          <PwaRegister />
        </AppProvider>
      </body>
    </html>
  );
}
