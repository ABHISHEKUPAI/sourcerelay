"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Crosshair, ExternalLink, FileText } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface PdfEvidenceViewerProps {
  fileUrl: string;
  filename: string;
  initialPage?: number | null;
  bbox?: number[] | null;
  rawSnippet?: string | null;
  highlightTone?: "compliant" | "mismatch" | "missing" | "neutral";
}

function normalizeBboxPercent(
  bbox: number[] | null | undefined
): { left: number; top: number; width: number; height: number } | null {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const nums = bbox.map((v) => Number(v));
  if (nums.some((v) => Number.isNaN(v))) return null;

  const maxVal = Math.max(...nums.map((v) => Math.abs(v)));
  let [x1, y1, x2, y2] = nums;
  if (maxVal > 1.05 && maxVal <= 1000) {
    x1 /= 1000;
    y1 /= 1000;
    x2 /= 1000;
    y2 /= 1000;
  } else if (maxVal > 1000) {
    return null;
  }

  const left = Math.max(0, Math.min(1, Math.min(x1, x2)));
  const top = Math.max(0, Math.min(1, Math.min(y1, y2)));
  const right = Math.max(0, Math.min(1, Math.max(x1, x2)));
  const bottom = Math.max(0, Math.min(1, Math.max(y1, y2)));
  const width = right - left;
  const height = bottom - top;
  if (width <= 0.002 || height <= 0.002) return null;

  return {
    left: left * 100,
    top: top * 100,
    width: width * 100,
    height: height * 100,
  };
}

export function PdfEvidenceViewer({
  fileUrl,
  filename,
  initialPage,
  bbox,
  rawSnippet,
  highlightTone = "neutral",
}: PdfEvidenceViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(Math.max(1, initialPage ?? 1));
  const [numPages, setNumPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    setPageNumber(Math.max(1, initialPage ?? 1));
  }, [initialPage, fileUrl]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy?: () => Promise<void> } | null = null;

    async function renderPage() {
      setLoading(true);
      setRenderError(null);
      try {
        const pdfjsLib = await import("pdfjs-dist");
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const task = pdfjsLib.getDocument({ url: fileUrl, withCredentials: false });
        loadingTask = task;
        const pdf = await task.promise;
        if (cancelled) return;

        setNumPages(pdf.numPages);
        const safePage = Math.max(1, Math.min(pageNumber, pdf.numPages));
        const page = await pdf.getPage(safePage);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const containerWidth = canvas.parentElement?.clientWidth || 480;
        const baseViewport = page.getViewport({ scale: 1 });
        const cssScale = Math.max(0.75, Math.min(2.0, containerWidth / baseViewport.width));
        const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

        const viewport = page.getViewport({ scale: cssScale * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

        await page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        }).promise;
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : "Could not render PDF page inline"
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (loadingTask?.destroy) {
        void loadingTask.destroy();
      }
    };
  }, [fileUrl, pageNumber]);

  const targetPage = Math.max(1, initialPage ?? 1);
  const box = pageNumber === targetPage ? normalizeBboxPercent(bbox) : null;

  const boxStyleClass =
    highlightTone === "mismatch"
      ? "border-[#c9252c] bg-[#c9252c]/15 ring-2 ring-[#c9252c]/30"
      : highlightTone === "compliant"
        ? "border-[#0c7a4b] bg-[#0c7a4b]/15 ring-2 ring-[#0c7a4b]/30"
        : "border-amber-500 bg-amber-400/20 ring-2 ring-amber-400/35";

  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="size-3.5 text-primary" />
          <span className="font-mono text-xs font-medium text-foreground">
            {filename}
          </span>
          {box && (
            <Badge
              variant="outline"
              className="gap-1 border-emerald-500/30 bg-emerald-500/10 font-mono text-[10px] text-primary"
            >
              <Crosshair className="size-2.5" />
              Region Grounded
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-md border border-border bg-secondary/40 px-1.5 py-0.5 font-mono text-[11px]">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={pageNumber <= 1}
              onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
              aria-label="Previous PDF page"
            >
              <ChevronLeft className="size-3" />
            </Button>
            <span>
              p.{pageNumber}/{numPages}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={pageNumber >= numPages}
              onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
              aria-label="Next PDF page"
            >
              <ChevronRight className="size-3" />
            </Button>
          </div>

          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Open PDF
            <ExternalLink className="size-3" />
          </a>
        </div>
      </div>

      {renderError ? (
        <div className="space-y-2 rounded-lg border border-dashed border-border bg-secondary/30 p-3 text-xs text-muted-foreground">
          <p>Inline canvas preview unavailable ({renderError}).</p>
          <iframe
            src={fileUrl}
            title={filename}
            className="h-64 w-full rounded-md border border-border bg-white"
          />
        </div>
      ) : (
        <div className="relative flex w-full justify-center overflow-hidden rounded-lg border border-border bg-white">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/70 font-mono text-xs text-muted-foreground">
              Rendering PDF page {pageNumber}…
            </div>
          )}
          <div className="relative inline-block max-w-full">
            <canvas ref={canvasRef} className="block max-w-full" />
            {box && (
              <div
                aria-label="Highlighted extraction bounding box"
                className={`pointer-events-none absolute rounded-sm border-2 transition-all ${boxStyleClass}`}
                style={{
                  left: `${box.left}%`,
                  top: `${box.top}%`,
                  width: `${box.width}%`,
                  height: `${box.height}%`,
                }}
              >
                <span className="absolute -top-5 left-0 rounded bg-[#0d141b] px-1.5 py-0.5 font-mono text-[9px] font-medium whitespace-nowrap text-emerald-300 shadow">
                  sarvam-vision-v1
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {!box && rawSnippet && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
          <p className="font-mono text-[10px] uppercase tracking-wider text-amber-800 dark:text-amber-300">
            Highlighted Verbatim Snippet (No Bounding Box Coordinates)
          </p>
          <p className="mt-1 font-mono text-xs text-foreground">
            <mark className="rounded bg-amber-200/80 px-1 py-0.5 text-amber-950 dark:bg-amber-400/30 dark:text-amber-100">
              &quot;{rawSnippet}&quot;
            </mark>
          </p>
        </div>
      )}
    </div>
  );
}
