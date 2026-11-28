import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { ThemeProvider, MotionProvider, Toaster, TooltipProvider, Spin } from "./ui.ts";

const LocalApp = lazy(() => import("./LocalApp.tsx"));
const WorkflowApp = lazy(() => import("./WorkflowApp.tsx"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider defaultMode="system">
      <MotionProvider>
        <TooltipProvider delayDuration={200}>
          <Suspense
            fallback={
              <div className="grid h-full place-items-center">
                <Spin />
              </div>
            }
          >
            {__BDC_MODE__ === "workflow" ? <WorkflowApp /> : <LocalApp />}
          </Suspense>
          <Toaster position="bottom-right" richColors />
        </TooltipProvider>
      </MotionProvider>
    </ThemeProvider>
  </StrictMode>,
);
