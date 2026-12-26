"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface HealthPayload {
  status: string;
  service: string;
  version: string;
  environment: string;
  sarvam_api_key_configured: boolean;
  database_url_configured: boolean;
  timestamp_utc: string;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

async function loadHealth(signal?: AbortSignal): Promise<HealthPayload> {
  const response = await fetch(`${API_BASE_URL}/health`, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as HealthPayload;
}

export function BackendHealthCard() {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const controller = new AbortController();
    loadHealth(controller.signal)
      .then((data) => {
        setHealth(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setHealth(null);
        setError(
          err instanceof Error
            ? err.message
            : "Unable to reach FastAPI health endpoint"
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, []);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadHealth();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to reach FastAPI health endpoint"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <Card className="w-full max-w-2xl border-border/80 shadow-sm">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Activity className="size-4 text-primary" />
            FastAPI Gateway Health
          </CardTitle>
          <CardDescription>
            Live check against{" "}
            <code className="font-mono text-xs">{API_BASE_URL}/health</code>.
            All Sarvam AI credentials remain isolated in FastAPI.
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleRefresh()}
          disabled={loading}
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">Backend unreachable ({error})</p>
              <p className="text-xs opacity-90">
                Start uvicorn on port 8000 to verify the Phase 0 monorepo link.
              </p>
            </div>
          </div>
        ) : health ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">API Status</p>
              <div className="mt-1 flex items-center gap-2">
                <Badge variant="default" className="gap-1">
                  <ShieldCheck className="size-3" />
                  {health.status.toUpperCase()}
                </Badge>
                <span className="font-mono text-xs text-muted-foreground">
                  v{health.version}
                </span>
              </div>
            </div>

            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Sarvam Key</p>
              <div className="mt-1">
                <Badge
                  variant={
                    health.sarvam_api_key_configured ? "default" : "secondary"
                  }
                >
                  {health.sarvam_api_key_configured
                    ? "Configured"
                    : "Not Set Yet"}
                </Badge>
              </div>
            </div>

            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Database URL</p>
              <div className="mt-1">
                <Badge
                  variant={
                    health.database_url_configured ? "default" : "secondary"
                  }
                >
                  {health.database_url_configured ? "Configured" : "Missing"}
                </Badge>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Checking backend status…
          </p>
        )}
      </CardContent>
    </Card>
  );
}
