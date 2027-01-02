import {
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Library,
  ListChecks,
  Route,
  ScrollText,
  Settings,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavKey =
  | "dashboard"
  | "standards"
  | "assessments"
  | "tracers"
  | "mockSurveys"
  | "findings"
  | "documents"
  | "committees"
  | "records"
  | "requests"
  | "people"
  | "auditLog"
  | "settings";

export type NavItem = {
  key: NavKey;
  href: string;
  icon: LucideIcon;
};

export const navItems: NavItem[] = [
  { key: "dashboard", href: "/", icon: LayoutDashboard },
  { key: "standards", href: "/standards", icon: Library },
  { key: "assessments", href: "/assessments", icon: ClipboardCheck },
  { key: "tracers", href: "/tracers", icon: Route },
  { key: "mockSurveys", href: "/mock-surveys", icon: ClipboardList },
  { key: "findings", href: "/findings", icon: ListChecks },
  { key: "documents", href: "/documents", icon: FileText },
  { key: "committees", href: "/committees", icon: Users },
  { key: "records", href: "/records", icon: FileSpreadsheet },
  { key: "requests", href: "/requests", icon: LifeBuoy },
  { key: "people", href: "/people", icon: UserCog },
  { key: "auditLog", href: "/audit", icon: ScrollText },
  { key: "settings", href: "/settings", icon: Settings },
];
