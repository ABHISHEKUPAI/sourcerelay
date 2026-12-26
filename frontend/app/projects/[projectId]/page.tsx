import { Suspense } from "react";

import { ProjectWorkspaceClient } from "@/components/workspace/project-workspace-client";

export default function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-screen max-w-7xl items-center justify-center px-6">
          <p className="text-sm text-muted-foreground">
            Loading SourceRelay workspace…
          </p>
        </main>
      }
    >
      <ProjectWorkspaceClient params={params} />
    </Suspense>
  );
}
