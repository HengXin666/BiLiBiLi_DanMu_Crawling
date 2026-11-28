import { Send, ListChecks, Wrench, GraduationCap, Info } from "lucide-react";
import Guide from "./pages/workflow/Guide.tsx";
import { Shell, type NavItem } from "./components/Shell.tsx";
import { go, useHashRoute } from "./lib/router.ts";
import Submit from "./pages/workflow/Submit.tsx";
import Track from "./pages/workflow/Track.tsx";
import About from "./pages/workflow/About.tsx";
import Tools from "./pages/shared/Tools.tsx";
import { useRequests } from "./pages/workflow/requests.ts";

export default function WorkflowApp() {
  const route = useHashRoute();
  const page = route[0] ?? "submit";
  const reqs = useRequests();
  const active = reqs.filter((r) => !r.finished).length;
  const nav: NavItem[] = [
    { key: "submit", label: "提交抓取", icon: Send },
    { key: "track", label: "我的请求", icon: ListChecks, badge: active || undefined },
    { key: "tools", label: "弹幕工具", icon: Wrench },
    { key: "guide", label: "教程", icon: GraduationCap },
    { key: "about", label: "关于", icon: Info },
  ];
  const titles: Record<string, string> = {
    submit: "提交抓取",
    track: "我的请求",
    tools: "弹幕工具",
    about: "关于",
    guide: "教程",
  };
  return (
    <Shell nav={nav} active={page} onNavigate={(k) => go(k)} title={titles[page]} modeLabel="工作流版">
      {page === "submit" && <Submit />}
      {page === "track" && <Track focus={route[1]} />}
      {page === "tools" && <Tools />}
      {page === "about" && <About />}
      {page === "guide" && <Guide />}
    </Shell>
  );
}
