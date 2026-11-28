import type { ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { Github } from "./bits.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  Button,
  useTheme,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Separator,
  cn,
} from "../ui.ts";

export interface NavItem {
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: ReactNode;
  group?: string;
}

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <img
        src="./icon-64.png"
        alt=""
        className={cn(
          "shrink-0 rounded-xl bg-gradient-to-br from-[var(--bili)]/15 to-[var(--brand)]/15 object-contain",
          small ? "size-7" : "size-9",
        )}
      />
      {!small && (
        <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
          <div className="truncate text-sm font-semibold">弹幕守护</div>
          <div className="truncate text-[11px] text-muted-foreground">B站历史 & 实时弹幕</div>
        </div>
      )}
    </div>
  );
}

export function ThemeToggle() {
  const { resolved, setMode } = useTheme();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="切换主题"
          onClick={() => setMode(resolved === "dark" ? "light" : "dark")}
        >
          {resolved === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{resolved === "dark" ? "浅色" : "深色"}</TooltipContent>
    </Tooltip>
  );
}

export function Shell(props: {
  nav: NavItem[];
  active: string;
  onNavigate: (key: string) => void;
  title: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  modeLabel: string;
  status?: ReactNode;
}) {
  const groups = [...new Set(props.nav.map((n) => n.group ?? ""))];
  return (
    <SidebarProvider style={{ "--sidebar-width": "12.5rem", "--sidebar-width-icon": "3.25rem" } as React.CSSProperties}>
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader className="py-3">
          <Logo />
        </SidebarHeader>
        <SidebarContent>
          {groups.map((g) => (
            <SidebarGroup key={g}>
              {g && <SidebarGroupLabel>{g}</SidebarGroupLabel>}
              <SidebarGroupContent>
                <SidebarMenu>
                  {props.nav
                    .filter((n) => (n.group ?? "") === g)
                    .map((n) => (
                      <SidebarMenuItem key={n.key}>
                        <SidebarMenuButton
                          isActive={props.active === n.key}
                          tooltip={n.label}
                          onClick={() => props.onNavigate(n.key)}
                        >
                          <n.icon className="size-4" />
                          <span>{n.label}</span>
                        </SidebarMenuButton>
                        {n.badge != null && <SidebarMenuBadge>{n.badge}</SidebarMenuBadge>}
                      </SidebarMenuItem>
                    ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter>
          {props.footer}
          <div className="flex items-center justify-between gap-1 px-1 group-data-[collapsible=icon]:flex-col">
            <span className="truncate text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
              {props.modeLabel} · v3.0 α
            </span>
            <div className="flex items-center">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" asChild aria-label="GitHub">
                    <a href={`https://github.com/${__BDC_REPO__}`} target="_blank" rel="noreferrer">
                      <Github className="size-4" />
                    </a>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>源码</TooltipContent>
              </Tooltip>
              <ThemeToggle />
            </div>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-1 h-4" />
          <div className="min-w-0 max-w-[30%] shrink truncate text-sm font-medium">{props.title}</div>
          <div className="min-w-0 flex-1">{props.status}</div>
          <div className="flex shrink-0 items-center gap-2">{props.actions}</div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6">{props.children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
