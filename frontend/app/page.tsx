import { ShieldCheck } from "lucide-react";

import { BackendHealthCard } from "@/components/backend-health-card";
import { Badge } from "@/components/ui/badge";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-16">
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <div className="space-y-3">
          <Badge variant="outline" className="gap-1.5 px-3 py-1 text-xs">
            <ShieldCheck className="size-3.5 text-primary" />
            Phase 0 · Monorepo &amp; Environment Ready
          </Badge>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            SourceRelay
          </h1>
          <p className="text-base text-muted-foreground">
            From sourcing requirements to verified manufacturing decisions.
            Multimodal sourcing intelligence for international buyers and Indian
            manufacturers, powered end-to-end by Sarvam AI.
          </p>
        </div>

        <BackendHealthCard />
      </div>
    </main>
  );
}
