// @/lib/api-middleware.ts
import { crossOrigin } from "@/lib/security";
import { fullAdmin, navigation } from "@/lib/access";
import { NextRequest } from 'next/server';
import { returnError } from '@/lib/response';
import { verifyAuthToken } from '@/lib/auth';

export function withAuth(handler: Function, options?: { roles?: string[]; setup?: boolean; relations?: boolean }) {
  return async (request: NextRequest, context?: any) => {
    try {
      if (!["GET", "HEAD"].includes(request.method) && crossOrigin(request)) {
        return returnError({ status: 403, message: "Origin denied" });
      }
      const authResult = await verifyAuthToken(request);

      if (!authResult.success) {
        return returnError({
          message: 'Unauthorized',
          status: 401,
        });
      }

      const mode = authResult.user?.organization?.mode;
      const path = request.nextUrl.pathname;
      const systemRoute = ["/api/mail", "/api/notifications", "/api/notifications/unread-count", "/api/notifications/reviews"].includes(path) ||
        /^\/api\/(users|logs|user|sessions|system)(\/|$)/.test(path) ||
        (path === "/api/organization" && request.method === "GET") || path === "/api/organization/registrations" || path === "/api/organization/registrations/delivery";
      const access = authResult.user?.organization;
      const boardMail = path === "/api/mail" && ["Director","Shareholder"].includes(access?.current?.projectRole || access?.projectRole || "");
      const projectOnly = mode === "special" && (access?.current?.projectRole || access?.projectRole) &&
        (boardMail || /^\/api\/projects(\/|$)/.test(path) ||
          /^\/api\/notifications(\/|$)/.test(path));
      const personal = ["/api/user/profile", "/api/user/photo", "/api/user/membership-documents"].includes(path) ||
        ((mode === "waiting" || mode === "special") && path === "/api/user/registration");
      if (path !== "/api/user/handovers" && mode && mode !== "position" && !personal && !projectOnly && !(mode === "system" && systemRoute)) {
        return returnError({ message: "Select an authorized position.", status: 403 });
      }
      if (mode === "position" && (path.startsWith("/api/system") || path.startsWith("/api/access") || path.startsWith("/api/users") ||
          path === "/api/user/pf" || path.startsWith("/api/workspace/assignments"))) {
        return returnError({ message: "System access required.", status: 403 });
      }
      if (!options?.setup && !authResult.user?.profileComplete) {
        return returnError({ message: "Complete your profile first", status: 403 });
      }

      // Check role if specified
      const delegated = options?.relations && navigation(authResult.user!).relations;
      if (!delegated && options?.roles && (!options.roles.includes(authResult.user!.role) || !fullAdmin(authResult.user!))) {
        return returnError({
          message: 'Insufficient permissions',
          status: 403,
        });
      }

      // Add user to request context
      (request as any).user = authResult.user;

      return await handler(request, context);
    } catch (error) {
      return returnError({
        message: 'Authentication failed',
        error,
        status: 500,
      });
    }
  };
}
