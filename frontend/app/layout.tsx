import type { Metadata } from "next";
import { Bricolage_Grotesque, Spline_Sans_Mono } from "next/font/google";

import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const splineMono = Spline_Sans_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "SourceRelay — Catch Factory Quote Traps Before You Pay",
  description:
    "Multilingual Indian manufacturing sourcing intelligence powered by Sarvam AI and deterministic compliance verification.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${bricolage.variable} ${splineMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground selection:bg-emerald-200/60 selection:text-emerald-950 dark:selection:bg-emerald-900/60 dark:selection:text-emerald-100">
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
