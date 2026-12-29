// middleware.ts
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Types for better type safety
interface AuthResult {
  success: boolean;
  user?: {
    id: string;
    role: "admin" | "user" | "normal" | "partner" | "moderator" | "corporate" | "super_admin";
    access?: Pick<import("@/lib/organization").Access, "mode" | "projectRole" | "choices" | "selected" | "approvals" | "peopleDirectory">;
    fullAdmin: boolean;
    profileComplete: boolean;
    canManageStaff: boolean;
    navigation: import("@/lib/access").WorkspaceNavigation;
  };
  error?: string;
}

// Route configuration
const PROTECTED_ROUTES = {
  admin: ["/admin"],
  dashboard: ["/dashboard"],
} as const;

const REDIRECT_ROUTES = {
  login: "/auth",
  home: "/",
  dashboard: "/dashboard",
  unauthorized: "/unauthorized",
} as const;




export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get("auth-token")?.value || "";




  if (!token) {
    console.log("[Middleware] No auth token found, redirecting to login");

    return createRedirectResponse(request, REDIRECT_ROUTES.login);
  }

  try {
    // Verify token with timeout and proper error handling
    const authResult = await verifyAuthToken(request, token);

    if (!authResult.success) {
      console.log("[Middleware] Token verification failed:", authResult.error);
      return createRedirectResponse(request, REDIRECT_ROUTES.login);
    }

    if (/^\/projects(\/|$)/.test(pathname)) {
      return createRedirectResponse(request, "/dashboard" + pathname + request.nextUrl.search);
    }
    const mode = authResult.user?.access?.mode;
    if (pathname === "/profile") return NextResponse.next();
    if (mode === "special" && authResult.user?.access?.projectRole) {
      if (pathname === "/dashboard/position") return NextResponse.next();
      if (!authResult.user.profileComplete) return createRedirectResponse(request, "/profile");
      if ((pathname === "/dashboard/mail" && ["Director", "Shareholder"].includes(authResult.user.access.projectRole)) || pathname === "/invoice-generator/assets/logo.png" || /^\/dashboard\/projects(\/|$)/.test(pathname) ||
          pathname === "/dashboard/notifications") return NextResponse.next();
      return createRedirectResponse(request, "/dashboard/projects");
    }
    if (mode && ["special", "choose", "waiting"].includes(mode)) {
      return pathname === "/dashboard/position" ? NextResponse.next() : createRedirectResponse(request, "/dashboard/position");
    }
    if (mode === "system" && pathname !== "/profile" && !/^\/dashboard(?:\/(users|logs|position|organization|system|notifications|mail)(\/.*)?)?$/.test(pathname)) {
      return createRedirectResponse(request, "/dashboard/system");
    }
    if (mode === "system" && pathname === "/dashboard") return createRedirectResponse(request, "/dashboard/system");
    if (!authResult.user?.profileComplete && pathname !== "/profile") {
      return createRedirectResponse(request, "/profile");
    }
    if (/^\/dashboard\/company-documents(\/|$)/.test(pathname)) {
      return authResult.user?.navigation?.companyDocuments
        ? NextResponse.next()
        : createRedirectResponse(request, "/dashboard");
    }
    if (!authResult.user?.fullAdmin) {
      // Role-based access control
      const accessResult = checkRouteAccess(pathname, authResult.user);
      if (!accessResult.allowed) {
        console.log(
          `[Middleware] Access denied for ${authResult.user?.role} to ${pathname}`
        );
        return createRedirectResponse(request, accessResult.redirectTo || "/");
      }

      if (pathname.startsWith("/auth")) {
        return createRedirectResponse(request, REDIRECT_ROUTES.dashboard);
      }
    }

    return NextResponse.next();
  } catch (error) {
    console.error("[Middleware] Authentication error:", error);

    // Different handling based on error type
    if (error instanceof TypeError && error.message.includes("fetch")) {
      console.error("[Middleware] Network error - auth service unavailable");
    }

    return createRedirectResponse(request, REDIRECT_ROUTES.login);
  }
}

async function verifyAuthToken(
  request: NextRequest,
  token: string
): Promise<AuthResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s timeout

  try {
    const verifyResponse = await fetch(
      `${request.nextUrl.origin}/api/auth/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: request.headers.get("cookie") || "",
          "User-Agent": request.headers.get("user-agent") || "",
          "X-Forwarded-For": request.headers.get("x-forwarded-for") || "",
        },
        body: JSON.stringify({ token }),
        signal: controller.signal,
      }
    );

    clearTimeout(timeoutId);

    if (!verifyResponse.ok) {
      return {
        success: false,
        error: `HTTP ${verifyResponse.status}: ${verifyResponse.statusText}`,
      };
    }

    return await verifyResponse.json();
  } catch (error) {
    clearTimeout(timeoutId);

    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Authentication request timed out");
    }
    throw error;
  }
}

function checkRouteAccess(pathname: string, user?: AuthResult["user"]) {
  if (!user) {
    return { allowed: false, redirectTo: REDIRECT_ROUTES.login };
  }


  if (pathname.startsWith("/uploads/receipts")) {
    return { allowed: false, redirectTo: "/dashboard/workspace" };
  }

  // Admin route access
  if (pathname.startsWith("/admin")) {
    if (!user.fullAdmin) {
      return { allowed: false, redirectTo: REDIRECT_ROUTES.unauthorized };
    }
    return { allowed: true };
  }

  // Restricted accounts use the scoped workspace and delegated staff tools.
  if (pathname.startsWith("/dashboard")) {
    if (/^\/dashboard\/(partners|subscribers)(\/|$)/.test(pathname) && user.navigation?.relations) return { allowed: true };
    if (pathname === "/dashboard/people" && user.access?.peopleDirectory) return { allowed: true };
    if (pathname === "/dashboard/organization" && user.access?.mode === "position") return { allowed: true };
    if (pathname === "/dashboard/position" && user.access) return { allowed: true };
    if (pathname === "/dashboard/expenditure/approval" && !user.navigation?.approvals) {
      return { allowed: false, redirectTo: "/dashboard/expenditure" };
    }
    if (pathname === "/dashboard/access" && user.access) return { allowed: false, redirectTo: "/dashboard/organization" };
    if (pathname === "/dashboard/mail" || pathname === "/dashboard/workspace" || pathname === "/dashboard/notifications" ||
        pathname.startsWith("/dashboard/projects") || pathname.startsWith("/dashboard/expenditure") || (user.canManageStaff &&
        ["/dashboard/access", "/dashboard/users/new"].includes(pathname))) {
      return { allowed: true };
    }
    const nav = user.navigation;
    if (pathname.startsWith("/dashboard/tasks") && nav?.tasks) {
      const task = pathname.split("/")[3];
      if (user.access?.mode === "position") {
        if (!task || task === "assigned-to-me" || /^[a-f0-9]{24}$/i.test(task) ||
            (nav.assign && ["new", "assigned-by-me"].includes(task))) return { allowed: true };
        return { allowed: false, redirectTo: "/dashboard/tasks" };
      }
      const area = task === "new" && nav.assign ? "assign" : "tasks";
      const item = /^[a-f0-9]{24}$/i.test(task) ? "&item=" + task : "";
      return { allowed: false, redirectTo: "/dashboard/workspace?area=" + area + item };
    }

    return { allowed: false, redirectTo: "/dashboard/workspace" };
  }

  return { allowed: true };
}

function createRedirectResponse(request: NextRequest, redirectPath: string) {
  const response = NextResponse.redirect(new URL(redirectPath, request.url));

  // Add security headers
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");

  return response;
}

// Enhanced matcher configuration
export const config = {
  matcher: [
    "/admin/:path*",
    "/dashboard/:path*",
    "/projects/:path*",
    "/profile",
    "/invoice-generator/:path*",
    "/expense-claim/:path*",
    "/uploads/receipts/:path*",
    // Add other protected routes as needed
  ],
  // Exclude static files and API routes from middleware
  unstable_allowDynamic: [
    "/api/**",
    "/_next/**",
    "/favicon.ico",
    "/robots.txt",
  ],
};


// // Simple empty middleware function used to bypass middleware processing
// export default function middleware() {
//   // Do nothing
//   return null
// }
