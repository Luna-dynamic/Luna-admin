"use client";
import React, { useState, useRef, useEffect } from "react";
import {
  Network, ShieldCheck, FolderLock,
  Users,
  Building2,
  Mail,
  BarChart3,
  LogOut,
  ChevronDown,
  User,
  FileText,
  LucideWorkflow,
  CreditCard, // Added for Expenditure icon
} from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { workLabel, workLinks } from "./WorkNavigation";
import NotificationBell from "../notifications/NotificationBell";
import Image from "next/image";

interface SidebarProps {
  isSidebarOpen: boolean;
  onCloseSidebar: () => void;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  activeTab: string;
}

const Sidebar: React.FC<SidebarProps> = ({
  isSidebarOpen,
  onCloseSidebar,
  setActiveTab,
  activeTab,
}) => {
  const [filter, setFilter] = useState("");
  const [workOpen, setWorkOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const profileMenuRef = useRef<HTMLDivElement>(null);
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams();

  const sidebarItems = [
    { id: "dashboard", label: "Dashboard", icon: BarChart3, description: "Overview & analytics", href: "/" },
    { id: "partners", label: "Partners", icon: Building2, description: "Manage partnerships", href: "/partners" },
    { id: "users", label: "Users", icon: Users, description: "User management", href: "/users" },
    { id: "expenditure", label: "Expenditure", icon: CreditCard, description: "Manage expenses & budgets", href: "/expenditure" },
    ...(user?.role === "super_admin" ? [
      { id: "logs", label: "Activity Logs", icon: FileText, description: "System activity and audit trail", href: "/logs" },
    ] : []),
  ];
  const work = { id: "workspace", label: "My workspace", icon: LucideWorkflow, description: "My assignments", href: "/workspace" };
  const staff = { id: "access", label: "Staff & Access", icon: Users, description: "Departments and permissions", href: "/access" };
  const nav = user?.navigation;
  const actions = [
    { id: "invoices", label: "Invoices", icon: FileText, description: "View and prepare invoices", href: "/expenditure/invoices", show: nav?.invoices },
    { id: "claims", label: "Expense claims", icon: CreditCard, description: "Track your claims", href: "/expenditure/claims", show: nav?.claims },
    { id: "approvals", label: "Approvals", icon: FileText, description: "Review submitted expenses", href: "/expenditure/approval", show: nav?.approvals },
    { id: "export", label: "Financial exports", icon: BarChart3, description: "Download visible records", href: "/workspace?area=export", show: nav?.export },
  ];
  const links = workLinks(user);
  const search = filter.trim().toLowerCase();
  const matches = (item: { label: string; description: string }) =>
    (item.label + " " + item.description).toLowerCase().includes(search);
  const workGroup = { id: "work", label: workLabel, description: "Projects and milestones", links };
  const inWork = links.some(link => link.id === activeTab);
  const expanded = workOpen || !!search;
  const finance = { id: "expenditure", label: "Expenditure", icon: CreditCard, description: "Income, expenses and documents", href: "/expenditure" };
  const structure = { id: "organization", label: "Company structure", icon: Network, description: "Positions and approvals", href: "/organization" };
  const relations = [
    { id: "partners", label: "Partners", icon: Building2, description: "Partner applications", href: "/partners" },
    { id: "subscribers", label: "Subscribers", icon: Mail, description: "Email subscriptions", href: "/subscribers" },
  ];
  const system = { id: "system", label: "System overview", icon: ShieldCheck, description: "Account and sign-in activity", href: "/system" };
  const documents = { id: "company-documents", label: "Company Documents", icon: FolderLock, description: "Private company records", href: "/company-documents" };
  const people = { id: "people", label: "People Directory", icon: Users, description: "Company-wide staff directory", href: "/people" };
  const registrations = { id: "registrations", label: "Registration approvals", icon: Users, description: "Review signups and assign supervisors", href: "/organization?tab=Registrations" };
  const visibleItems = user?.access?.mode === "special" ? [workGroup] : user?.access?.mode === "system"
    ? [system, ...(user.access.registrations ? [registrations] : []), ...sidebarItems.filter(item => ["users", "logs"].includes(item.id)), structure]
    : user?.fullAdmin
    ? [system, structure, ...sidebarItems, relations[1], workGroup, staff, work]
    : [work, ...(user?.access?.peopleDirectory ? [people] : []), ...(user?.access?.registrations ? [registrations] : []), ...(user?.access ? [structure] : []), ...(nav?.companyDocuments ? [documents] : []), workGroup, finance, ...(nav?.relations ? relations : []), ...actions.filter(item => item.show), ...(user?.canManageStaff ? [staff] : [])];

  const profileMenuItems = [
    {
      id: "profile",
      label: "My Profile",
      icon: User,
      action: () => {
        router.push("/profile");
      },
    },
    {
      id: "membership",
      label: "Membership documents",
      icon: User,
      action: () => router.push("/profile#membership-documents"),
    },
    ...(user?.access ? [{
      id: "handovers", label: "Position handovers", icon: LucideWorkflow,
      action: () => router.push("/dashboard/position"),
    }] : []),
    ...(!user?.access || user.access.mode === "position" ? [{
      id: "workspace",
      label: "My workspace",
      icon: LucideWorkflow,
      action: () => router.push("/dashboard/workspace"),
    }] : []),
    {
      id: "logout",
      label: "Sign Out",
      icon: LogOut,
      action: () => {
        logout();
      },
      danger: true,
    },
  ];

  useEffect(() => {
    const section = pathname.split("/")[2] || "dashboard";
    setFilter("");
    const task = pathname.split("/")[3];
    const taskTab = { "assigned-to-me": "tasks", "assigned-by-me": "assignedBy", new: "assign" }[task];
    const current = section === "projects" && task === "management" ? "projectManagement" : section === "organization" && query.get("tab") === "Registrations" ? "registrations" : section === "workspace" ? query.get("area") || "workspace" : section === "tasks" ? taskTab || "taskDashboard" : section;
    setActiveTab(current);
    setWorkOpen(["projects", "projectManagement", "taskDashboard", "tasks", "assignedBy", "assign", "review"].includes(current));
    onCloseSidebar();
  }, [pathname, query, setActiveTab]);

  // Close profile menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Handle menu item clicks
  const handleProfileMenuClick = (item: any) => {
    item.action();
    onCloseSidebar();
    setProfileMenuOpen(false);
  };

  // Handle navigation item clicks
  const handleNavClick = (itemId: string) => {
    setFilter("");
    setActiveTab(itemId);
    onCloseSidebar();
  };

  return (
    <>
      {/* Sidebar */}
      <aside
        className={`
          fixed print:hidden inset-y-0 left-0 z-50 h-dvh lg:h-full w-72 bg-gradient-to-b from-slate-900 via-slate-800 to-slate-900
          text-white transform transition-all duration-300 ease-in-out shadow-2xl
          lg:translate-x-0 lg:static lg:inset-0
          ${isSidebarOpen ? "translate-x-0" : "-translate-x-full"}
        `}
      >
        <nav className="h-full flex flex-col">
          {/* Header */}
          <div className="flex items-center h-20 px-6 border-b border-slate-700/50 bg-slate-900/50 backdrop-blur-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-r from-yellow-400 via-orange-500 to-red-500 rounded-xl flex items-center justify-center shadow-lg">
                <span className="text-white font-bold text-lg">L</span>
              </div>
              <div>
                <Link
                  href={user?.access?.mode === "special" ? "/dashboard/projects" : user?.fullAdmin ? "/dashboard" : "/dashboard/workspace"}
                  className="text-xl font-bold bg-gradient-to-r from-yellow-400 via-orange-500 to-red-500 bg-clip-text text-transparent"
                >
                  LUNA ADMIN
                </Link>
                <p className="text-xs text-slate-400">Management Portal</p>
              </div>
            </div>
          </div>

          {/* Navigation Items */}
          <div className="flex-1 px-4 py-6 space-y-2 custom-scrollbar overflow-y-auto">
            <div className="mb-6">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3 px-2">
                Navigation
              </p>
              <div className="space-y-3">
                <input type="search" aria-label="Find a section" placeholder="Find a section" value={filter}
                  onChange={e => setFilter(e.target.value)} className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"/>
                {visibleItems.map((item) => {
                  if ("links" in item) {
                    const matchingLinks = matches(item) ? item.links : item.links.filter(matches);
                    if (!matchingLinks.length) return null;
                    return (
                      <div key={item.id}>
                        <button type="button" aria-expanded={expanded} aria-controls="work-navigation"
                          onClick={() => { setFilter(""); setWorkOpen(!expanded); }}
                          className={"w-full flex items-center gap-3 px-4 py-3 text-left text-sm rounded-xl hover:bg-slate-700/50 " +
                            (inWork ? "text-orange-300 bg-orange-500/10" : "text-slate-300")}>
                          <LucideWorkflow size={20} className="shrink-0"/>
                          <span className="font-medium flex-1">{item.label}</span>
                          <ChevronDown size={16} className={"shrink-0 transition-transform " + (expanded ? "rotate-180" : "")}/>
                        </button>
                        <ul id="work-navigation" hidden={!expanded} className="ml-6 pl-3 mt-1 border-l border-slate-600 space-y-1">
                          {matchingLinks.map(link => <li key={link.id}>
                            <Link href={link.href} onClick={() => handleNavClick(link.id)}
                              aria-current={activeTab === link.id ? "page" : undefined}
                              className={"block px-3 py-2.5 rounded-lg text-sm font-medium " + (activeTab === link.id
                                ? "bg-orange-500/15 text-orange-300" : "text-slate-300 hover:bg-slate-700/50 hover:text-white")}>
                              {link.label}
                            </Link>
                          </li>)}
                        </ul>
                      </div>
                    );
                  }
                  if (!matches(item)) return null;
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;

                  return (
                    <Link
                      href={`/dashboard${item.href}`}
                      key={item.id}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => handleNavClick(item.id)}
                      className={`
                        group w-full flex items-center px-4 py-3 text-sm font-medium rounded-xl
                        transition-all duration-200 relative overflow-hidden
                        ${
                          isActive
                            ? "bg-gradient-to-r from-yellow-400/10 via-orange-500/10 to-red-500/10 text-white border-orange-500/30 shadow-lg"
                            : "text-slate-300 hover:text-white hover:bg-slate-700/50"
                        }
                      `}
                    >
                      {/* Active indicator */}
                      {isActive && (
                        <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-yellow-400 via-orange-500 to-red-500 rounded-r" />
                      )}

                      <div
                        className={`
                        p-2 rounded-lg mr-3 transition-colors
                        ${
                          isActive
                            ? "bg-gradient-to-r from-yellow-400/20 to-orange-500/20"
                            : "bg-slate-700/50 group-hover:bg-slate-600/50"
                        }
                      `}
                      >
                        <Icon className="w-5 h-5" />
                      </div>

                      <div className="flex-1 text-left">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">{item.label}</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {item.description}
                        </p>
                      </div>
                    </Link>
                  );
                })}

                {user && (user.access?.mode !== "special" || ["Director", "Shareholder"].includes(user.access.projectRole || "")) && (
                  <Link href="/dashboard/mail" onClick={onCloseSidebar}
                    className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium hover:bg-slate-700/50 ${pathname === "/dashboard/mail" ? "bg-slate-700 text-white" : "text-slate-300"}`}>
                    <Mail size={20}/> Luna Mail
                  </Link>
                )}
                <Link
                  href="/dashboard/notifications" onClick={onCloseSidebar}
                  className={`
                        group w-full flex items-center px-4 py-3 text-sm font-medium rounded-xl
                        transition-all duration-200 relative overflow-hidden text-slate-300 hover:text-white hover:bg-slate-700/50

                      `}
                >
                  <NotificationBell></NotificationBell>

                  <div className="flex-1 text-left">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Notifications</span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5"></p>
                  </div>
                </Link>
              </div>
            </div>
          </div>

          {/* User Profile Section */}
          <div
            className="relative border-t border-slate-700/50 bg-slate-900/80 backdrop-blur-sm"
            ref={profileMenuRef}
          >
            <button
              onClick={() => setProfileMenuOpen(!profileMenuOpen)}
              className="w-full p-4 flex items-center gap-3 hover:bg-slate-800/50 transition-colors"
            >
              {/* Avatar */}
              <div className="relative">
                <div className="w-12 h-12 bg-gradient-to-r overflow-hidden from-yellow-400 to-orange-500 rounded-xl flex items-center justify-center shadow-lg">
                  {user?.avatar ? (
                    <Image
                      src={user.avatar}
                      height={48}
                      width={48}
                      className="w-full h-full object-center object-contain"
                      alt="user avatar"
                    ></Image>
                  ) : (
                    <User className="w-6 h-6 text-white" />
                  )}
                </div>
                <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-green-500 border-2 border-slate-900 rounded-full"></div>
              </div>

              {/* User Info */}
              <div className="flex-1 text-left min-w-0">
                <p className="font-medium text-white capitalize truncate">
                  {user?.name || "User"}
                </p>
                <p className="text-xs text-slate-400 lowercase truncate">
                  {user?.email || ""}
                </p>
                <p className="text-xs text-orange-400 capitalize font-medium">
                  {user?.access?.choices.find(c => c.id === user.access?.selected)?.label ||
                    (user?.role === "normal" ? "User" : user?.role || "")}
                </p>
              </div>

              {/* Dropdown Arrow */}
              <ChevronDown
                className={`w-5 h-5 text-slate-400 transition-transform duration-200 ${
                  profileMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {user?.access && user.access.choices.length > 1 && <Link href="/dashboard/position"
              className="block text-sm text-orange-300 hover:underline px-4 pb-3" onClick={onCloseSidebar}>
              Switch access level
            </Link>}

            {/* Profile Dropdown Menu */}
            {profileMenuOpen && (
              <div className="absolute bottom-full left-4 right-4 mb-2 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-200">
                <div className="py-2">
                  {profileMenuItems.map((item, index) => (
                    <button
                      key={item.id}
                      onClick={() => handleProfileMenuClick(item)}
                      className={`
                        w-full flex items-center gap-3 px-4 py-3 text-sm font-medium
                        transition-colors hover:bg-slate-700/50
                        ${
                          item.danger
                            ? "text-red-400 hover:text-red-300"
                            : "text-slate-300 hover:text-white"
                        }
                        ${
                          index !== profileMenuItems.length - 1
                            ? "border-b border-slate-700/30"
                            : ""
                        }
                      `}
                    >
                      <div
                        className={`
                        p-1.5 rounded-lg
                        ${
                          item.danger
                            ? "bg-red-500/10 text-red-400"
                            : "bg-slate-700/50 text-slate-400"
                        }
                      `}
                      >
                        <item.icon className="w-4 h-4" />
                      </div>
                      <span className="flex-1 text-left">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </nav>
      </aside>

      {/* Mobile Overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden animate-in fade-in duration-200"
          onClick={onCloseSidebar}
        />
      )}
    </>
  );
};

export default Sidebar;
