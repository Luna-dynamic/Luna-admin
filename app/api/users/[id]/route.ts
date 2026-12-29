// @/app/api/admin/users/[id]/route.ts (Update/Delete user - Admin only)
import { limitAuth } from "@/lib/security";
import { NextRequest } from "next/server";
import { z } from "zod";
import User, { IUser } from "@/models/User";
import { returnSuccess, returnError } from "@/lib/response";
import { connectDB } from "@/lib/db";
import { positionHolder } from "@/lib/organizationStore";
import { withAuth } from "@/lib/api-middleware";
import { User as UserType } from "@/lib/types";
import { Logger } from "@/lib/logger";
import NotificationService from "@/lib/notificationService";

const updateUserSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  currentPassword: z.string().max(1024).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
  role: z
    .enum(["normal", "admin", "super_admin", "corporate", "partner", "moderator"])
    .optional(),
  isActive: z.boolean().optional(),
  phone: z.string().optional(),
  reason: z.string().trim().max(500).optional(),
  isEmailVerified: z.boolean().optional(),
});

// Helper function to get client info
function getClientInfo(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for") ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent") || undefined;
  return { ip, userAgent };
}

async function updateUserHandler(request: NextRequest) {
  try {
    const body = await request.json();
    await connectDB();

    if (body?.password !== undefined) return returnError({ status: 403, message: "Use the account recovery page for password changes." });
    const { ...updateData } = body;

    const userId = request.url.split("/").pop();

    if (!userId) {
      return returnError({
        message: "User ID is required",
        status: 400,
      });
    }

    const validatedData = updateUserSchema.parse(updateData);
    const {
      reason = "Admin requested update",
      currentPassword, expectedUpdatedAt,
      ...userData
    } = validatedData;

    let updatedRole = false;

    // Get current user data for validation and logging
    const currentUser = (await User.findById(
      userId
    ).lean()) as unknown as IUser;
    if (!currentUser) {
      return returnError({
        message: "User not found",
        status: 404,
      });
    }

    if (expectedUpdatedAt && new Date(currentUser.updatedAt).toISOString() !== expectedUpdatedAt) {
      return returnError({ status: 409, message: "Account changed. Refresh and review the latest information." });
    }
    if ((userData.isActive === false || userData.isEmailVerified === false ||
        (userData.email && userData.email !== currentUser.email)) && await positionHolder(userId)) {
      return returnError({ message: "This account holds a company position.", status: 409 });
    }
    const oldRole = currentUser.role


    const performingUser = (request as any).user as IUser;
    if (currentUser.role === "super_admin" && (userData.isActive === false || userData.isEmailVerified === false ||
        (userData.role && userData.role !== "super_admin"))) {
      return returnError({ message: "Super Admin accounts require a separate system transfer.", status: 403 });
    }

    // Security checks
    // 1. Prevent self-modification
    if (String(currentUser._id) === String(performingUser._id)) {
      return returnError({
        message: "You cannot modify your own account",
        status: 403,
      });
    }

    // 2. Only super_admin can modify super_admin accounts
    if (
      currentUser.role === "super_admin" &&
      performingUser.role !== "super_admin"
    ) {
      return returnError({
        message: "Only super admins can modify super admin accounts",
        status: 403,
      });
    }

    // 3. Only super_admin can assign super_admin role
    if (
      userData.role === "super_admin" &&
      performingUser.role !== "super_admin"
    ) {
      return returnError({
        message: "Only super admins can assign super admin role",
        status: 403,
      });
    }

    // 4. Regular admins cannot modify other admin accounts
    if (currentUser.role === "admin" && performingUser.role === "admin") {
      return returnError({
        message: "Admins cannot modify other admin accounts",
        status: 403,
      });
    }

    // 5. Prevent role escalation - regular admins cannot assign admin role
    if (userData.role === "admin" && performingUser.role === "admin") {
      return returnError({
        message: "Admins cannot assign admin role to other users",
        status: 403,
      });
    }

    // 6. Check if trying to demote the last admin
    if (
      currentUser.role === "admin" &&
      userData.role &&
      userData.role !== "admin" && userData.role !== "super_admin"
    ) {
      const adminCount = await User.countDocuments({ role: "admin" });
      if (adminCount <= 1) {
        return returnError({
          message: "Cannot demote the last admin user",
          status: 400,
        });
      }
    }

    // 7. Check if trying to deactivate the last admin
    if (currentUser.role === "admin" && userData.isActive === false) {
      const activeAdminCount = await User.countDocuments({
        role: "admin",
        isActive: true,
        _id: { $ne: userId }, // Exclude current user from count
      });
      if (activeAdminCount < 1) {
        return returnError({
          message: "Cannot deactivate the last active admin user",
          status: 400,
        });
      }
    }

    if (userData.role && userData.role !== currentUser.role && ["super_admin", "admin"].includes(userData.role)) {
      if (!body.reason?.trim() || reason.length < 3) return returnError({ status: 400, message: "Provide a reason for granting access." });
      const blocked = await limitAuth(request, "grant-role", performingUser._id);
      if (blocked) return blocked;
      const account = await User.findOne({ _id: performingUser._id, sessionVersion: performingUser.sessionVersion }).select("+password");
      if (!currentPassword || !account || !await account.comparePassword(currentPassword)) {
        return returnError({ message: "Confirm your current password to grant system access.", status: 403 });
      }
      if (!currentUser.isActive || userData.isActive === false || !currentUser.profileComplete) {
        return returnError({ message: "Activate the user and complete their profile before granting system access.", status: 409 });
      }
    }
    if (userData.role && userData.role !== currentUser.role && !currentUser.isEmailVerified) {
      return returnError({ message: "Verify the email before changing the role", status: 400 });
    }
    if (userData.isEmailVerified === false && currentUser.isEmailVerified) {
      return returnError({ message: "To suspend access, deactivate the account.", status: 400 });
    }
    if (userData.isEmailVerified && !currentUser.isEmailVerified) {
      return returnError({ message: "Use the email verification code to verify this account", status: 400 });
    }
    if (userData.email && userData.email.toLowerCase() !== currentUser.email) {
      return returnError({ message: "Email changes require a new verification", status: 400 });
    }
    // Prepare update data
    const updatePayload: any = { ...userData };
    if (userData.phone !== undefined && userData.phone !== (currentUser.phone || "")) updatePayload.profileComplete = false;
    if (userData.role && userData.role !== currentUser.role) {
      // Users changes account access only. Staff assignments are managed separately.
      if (currentUser.assignments?.length && performingUser.role !== "super_admin") {
        return returnError({ message: "Ask a Super Admin to change the account role or edit assignments in Staff & Access.", status: 409 });
      }
      updatePayload.scoped = userData.role !== "super_admin" && userData.role !== "admin";
    }
    if (userData.isActive === false || userData.isEmailVerified === false || (userData.role && userData.role !== currentUser.role)) {
      updatePayload.$inc = { sessionVersion: 1 };
    }

    if (userData.role && userData.role !== currentUser.role) {
      updatedRole = true;
    }

    // Update user
    const updatedUser:IUser | null = await User.findOneAndUpdate({ _id: userId, role: currentUser.role, sessionVersion: currentUser.sessionVersion, updatedAt: currentUser.updatedAt, isEmailVerified: currentUser.isEmailVerified }, updatePayload, {
      new: true,
      runValidators: true,
    })
      .select("name email role isActive isEmailVerified avatar lastLogin createdAt pfNumber profileComplete phone multifactorAuthentication sessionVersion updatedAt")
      .lean() as any;

    if (!updatedUser) return returnError({ message: "Account changed. Reload and try again", status: 409 });
    // Log the update
    const { ip, userAgent } = getClientInfo(request);



    if ( updatedRole && updatedUser && ["moderator",  'admin', 'super_admin'].includes(updatedUser.role)) {
      // Role change notification
      await NotificationService.createRoleChangedNotification({
        actor: {
          userId: performingUser._id.toString(),  // Convert to string
          name: performingUser.name,
          email: performingUser.email,
        },
        oldRole: oldRole,
        newRole: updatedUser.role,
        changedUser: {
          userId: updatedUser._id,
          name: updatedUser.name,
          email: updatedUser.email,
        },
      }).catch(() => console.error("Role notification failed"));
    }

    await Logger.logUserUpdate(
      userId,
      performingUser._id,
      currentUser,
      updatedUser,
      ip,
      userAgent,
      reason
    );

    return returnSuccess({
      data: { user: updatedUser },
      message: "User updated successfully",
    });
  } catch (error: any) {
    const userId = request.url.split("/").pop()!;
    try {
      const performedBy = (request as any).user?.id;
      const { ip } = getClientInfo(request);

      if (performedBy) {
        await Logger.log({
          action: "update",
          entity: "User",
          entityId: userId,
          performedBy,
          metadata: {
            reason: "Update failed",
            error: error?.message,
          },
          ip,
          status: "failed",
          severity: "medium",
        });
      }
    } catch (logError) {
      console.error("Failed to log error:", logError);
    }

    if (error.name === "ZodError") {
      return returnError({
        message: "Invalid input data",
        error: error.errors,
        status: 400,
      });
    }

    return returnError({
      message: "Failed to update user",
      error: error.message,
      status: 500,
    });
  }
}

async function deleteUserHandler(request: NextRequest) {
  try {
    await connectDB();
    const reason = "Admin requested deletion";

    const userId = request.url.split("/").pop();
    if (!userId) {
      return returnError({
        message: "User ID is required",
        status: 400,
      });
    }

    const userToDelete: UserType = (await User.findById(userId).lean()) as any;
    if (!userToDelete) {
      return returnError({
        message: "User not found",
        status: 404,
      });
    }

    const performingUser = (request as any).user;

    if (await positionHolder(userId)) return returnError({ message: "This account holds a company position.", status: 409 });
    // Security checks
    // 1. Prevent self-deletion
    if (userId === String(performingUser._id)) {
      return returnError({
        message: "You cannot delete yourself",
        status: 403,
      });
    }

    if (userToDelete.role === "super_admin") return returnError({ message: "Cannot delete a Super Admin.", status: 403 });
    // 3. Regular admins cannot delete other admin accounts
    if (userToDelete.role === "admin" && performingUser.role === "admin") {
      return returnError({
        message: "Admins cannot delete other admin accounts",
        status: 403,
      });
    }

    // 4. Don't allow deleting the last admin
    if (userToDelete.role === "admin") {
      const adminCount = await User.countDocuments({ role: "admin" });
      if (adminCount <= 1) {
        return returnError({
          message: "Cannot delete the last admin user",
          status: 400,
        });
      }
    }

    // Delete user
    const deleted = await User.deleteOne({ _id: userId, role: userToDelete.role, updatedAt: userToDelete.updatedAt });
    if (!deleted.deletedCount) return returnError({ status: 409, message: "Account changed. Review before deleting." });

    const { ip, userAgent } = getClientInfo(request);
    await Logger.logUserDeletion(
      userId,
      performingUser._id,
      userToDelete,
      ip,
      userAgent,
      reason
    );

    return returnSuccess({
      data: {
        deletedUserId: userId,
        deletedUserEmail: userToDelete.email,
      },
      message: "User deleted successfully",
    });
  } catch (error: any) {
    const userId = request.url.split("/").pop()!;
    try {
      const performedBy = (request as any).user?.id;
      const { ip } = getClientInfo(request);

      if (performedBy) {
        await Logger.log({
          action: "delete",
          entity: "User",
          entityId: userId,
          performedBy,
          metadata: {
            reason: "Delete failed",
            error: error?.message,
          },
          ip,
          status: "failed",
          severity: "high",
        });
      }
    } catch (logError) {
      console.error("Failed to log error:", logError);
    }

    return returnError({
      message: "Failed to delete user",
      error: error.message,
      status: 500,
    });
  }
}

export const PUT = withAuth(updateUserHandler, {
  roles: ["admin", "super_admin"],
});
export const DELETE = withAuth(deleteUserHandler, {
  roles: ["super_admin"],
});
