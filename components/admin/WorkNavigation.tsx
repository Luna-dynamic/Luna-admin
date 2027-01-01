import Link from "next/link";
import type { useAuth } from "@/context/AuthContext";

type User = ReturnType<typeof useAuth>["user"];

export const workLabel = "Pathways, Projects & Tasks";

export function workLinks(user: User) {
  if (!user || (user.access && user.access.mode !== "position" && !user.access.projectRole)) return [];

  const links = [
    { id: "projects", label: "Pathways / Projects", href: "/dashboard/projects", description: "Projects and milestones" },
  ];
  if (user.access?.mode !== "special" || user.access.projectRole === "Project member") {
    links.push({ id:"projectManagement", label:"Project Management", href:"/dashboard/projects/management", description:"Milestone approvals and sign-off requests" });
  }
  if (user.access?.mode === "special") return links;
  const nav = user.navigation;
  const dashboard = user.fullAdmin || user.access?.mode === "position";
  if (dashboard) {
    links.push({ id: "taskDashboard", label: "Task dashboard", href: "/dashboard/tasks", description: "Manage tasks" });
  }
  if (nav?.tasks) links.push({ id: "tasks", label: "My tasks", href: dashboard ? "/dashboard/tasks/assigned-to-me" : "/dashboard/workspace?area=tasks", description: "Start and complete work" });
  if (dashboard && (nav?.assign || user.fullAdmin)) {
    links.push({ id: "assignedBy", label: "Assigned by Me", href: "/dashboard/tasks/assigned-by-me", description: "Track delegated tasks" });
    links.push({ id: "assign", label: "New Task", href: "/dashboard/tasks/new", description: "Delegate work" });
  } else if (nav?.assign) {
    links.push({ id: "assign", label: "Assign tasks", href: "/dashboard/workspace?area=assign", description: "Delegate work" });
  }
  if (nav?.review) links.push({ id: "review", label: "Task reviews", href: "/dashboard/workspace?area=review", description: "Review completed tasks" });
  return links;
}

export function WorkNavigation({ user, active, counts }: {
  user: User;
  active?: string;
  counts?: { projects: number; openTasks: number; overdue: number };
}) {
  const links = workLinks(user);
  if (!links.length) return null;
  return <nav aria-label={workLabel} className="flex flex-wrap gap-2">
    {links.map(link => <Link key={link.id} href={link.href}
      aria-current={active === link.id ? "page" : undefined}
      className={"rounded-lg px-3 py-2 text-sm font-medium " + (active === link.id
        ? "bg-orange-100 text-orange-900" : "bg-slate-50 text-slate-700 hover:bg-orange-50 hover:text-orange-800")}>
      {link.label}
      {counts && link.id === "projects" && <span className="ml-2 text-slate-600">{counts.projects}</span>}
      {counts && link.id === "tasks" && <span className="ml-2 text-slate-600">
        {counts.openTasks} open{counts.overdue > 0 && <strong className="text-red-700"> · {counts.overdue} overdue</strong>}
      </span>}
    </Link>)}
  </nav>;
}
