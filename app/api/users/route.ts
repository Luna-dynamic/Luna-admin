// @/app/api/admin/users/route.ts - Complete User Management with Logging
import { canManageStaff, fullAdmin } from "@/lib/access";
import { ensurePF } from "@/lib/staffNumber";
import { NextRequest } from 'next/server';
import { z } from 'zod';
import User from '@/models/User';
import { returnSuccess, returnError } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { inTerm } from "@/lib/organization";
import { registrationRoles } from "@/lib/registrations";
import Project from "@/models/Project";
import { organizationStore, positionHolder } from "@/lib/organizationStore";
import { withAuth } from '@/lib/api-middleware';
import { Logger } from '@/lib/logger';
import { User as UserType } from '@/lib/types';
import VerificationCode, { VerificationCodeType } from '@/models/VerificationCode';
import { timeFromNow } from '@/utils/date';
import { codeHash, generateVerificationCode, newPassword } from "@/lib/security";
import { sendVerificationEmail } from '@/lib/email';

// Validation schemas
const getUsersSchema = z.object({
  page: z.string().transform(val => parseInt(val, 10)).refine(val => val > 0).default('1'),
  limit: z.string().transform(val => parseInt(val, 10)).refine(val => val > 0 && val <= 100).default('10'),
  search: z.string().trim().max(100).optional(),
  state: z.enum(["unverified", "inactive", "incomplete", "privileged", "withoutTwoStep", "active"]).optional(),
  role: z.enum(['normal', 'admin', 'super_admin', 'corporate', 'partner', 'moderator', 'all']).default('all'),
  sortBy: z.enum(['name', 'email', 'createdAt', 'lastLogin']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  isActive: z.enum(['true', 'false', 'all']).default('all'),
  isEmailVerified: z.enum(['true', 'false', 'all']).default('all'),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(50),
  email: z.string().trim().toLowerCase().email("Invalid email format").max(254),
  password: newPassword,
  role: z.enum(['normal', 'admin', 'super_admin', 'corporate', 'partner', 'moderator']).default('normal'),
  isActive: z.boolean().default(true),
  isEmailVerified: z.boolean().default(false),
  phone: z.string().trim().max(40).optional(),
  reason: z.string().trim().min(3).max(500).optional(),
});

const bulkActionSchema = z.object({
  action: z.enum(['activate', 'deactivate', 'delete']),
  userIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(100).min(1, "At least one user ID is required"),
  reason: z.string().optional(),
});

// Helper function to get client info
function getClientInfo(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for') || 
             request.headers.get('x-real-ip') || 
             
             'unknown';
  const userAgent = request.headers.get('user-agent') || undefined;
  return { ip, userAgent };
}

// GET - Fetch users with filtering and pagination
async function getUsersHandler(request: NextRequest) {
  try {
    await connectDB();
    
    const url = new URL(request.url);
    const queryParams = Object.fromEntries(url.searchParams.entries());
    const validatedParams = getUsersSchema.parse(queryParams);
    
    const {
      page,
      limit,
      search,
      role,
      sortBy,
      sortOrder,
      isActive,
      isEmailVerified
    } = validatedParams;

    // Build filter query
    const filter: any = {};
    const state = validatedParams.state;
    if (state === "unverified") filter.isEmailVerified = { $ne: true };
    if (state === "inactive") filter.isActive = false;
    if (state === "active") filter.isActive = true;
    if (state === "incomplete") Object.assign(filter, { isActive: true, isEmailVerified: true, profileComplete: { $ne: true } });
    if (state === "privileged" || state === "withoutTwoStep") filter.role = { $in: ["admin", "super_admin"] };
    if (state === "withoutTwoStep") Object.assign(filter, { isActive: true, multifactorAuthentication: { $ne: true } });

    // Search filter
    if (search) {
      const literal = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: { $regex: literal, $options: 'i' } },
        { pfNumber: { $regex: literal, $options: "i" } },
        { email: { $regex: literal, $options: 'i' } }
      ];
    }

    // Role filter
    if (role !== 'all') {
      if (filter.role && !filter.role.$in.includes(role)) filter._id = { $in: [] };
      filter.role = role;
    }

    // Active status filter
    if (isActive !== 'all') {
      filter.isActive = isActive === 'true';
    }

    // Email verification filter
    if (isEmailVerified !== 'all') {
      filter.isEmailVerified = isEmailVerified === 'true';
    }

    // Calculate pagination
    const skip = (page - 1) * limit;

    // Build sort object
    const sort: any = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;
    sort._id = -1;

    // Get total count for pagination (with filters applied)
    const total = await User.countDocuments(filter);
    
    // Calculate total pages
    const pages = Math.ceil(total / limit);

    // Get users with pagination and filters
    const users = await User.find(filter)
      .select("name email role isActive isEmailVerified avatar lastLogin createdAt pfNumber profileComplete phone multifactorAuthentication sessionVersion updatedAt") // Exclude password field
      .skip(skip)
      .limit(limit)
      .sort(sort)
      .lean(); // Use lean() for better performance

    

    const { company } = await organizationStore();
    const structure = await company.findOne({ _id: "company" }, { projection: {
      "positions.holder": 1, "positions.rank": 1, "positions.starts": 1, "positions.ends": 1,
      "positions.title": 1, "positions.department": 1, "pending.after.holder": 1, "handovers.to": 1,
    } });
    const protectedUsers = new Set([...(structure?.positions || []).map(p => p.holder),
      ...(structure?.pending || []).map(r => r.after?.holder), ...(structure?.handovers || []).map(h => h.to)]);
    const accountIds = users.map(user => String(user._id));
    const projectAccounts = new Set<string>();
    if (structure) {
      const projects = await Project.find({ $or: [{ "shares.holder": { $in: accountIds } }, { memberPositions: { $in: accountIds } }] })
        .select("shares.holder shares.position shares.role memberPositions").lean<import("@/lib/projectAccess").StoredProject[]>();
      for (const project of projects) {
        for (const share of project.shares || []) if (share.role === "Guest" && share.holder === share.position) projectAccounts.add(share.holder);
        for (const key of project.memberPositions || []) if (accountIds.includes(key)) projectAccounts.add(key);
      }
    }
    return returnSuccess({
      data: {
        users: users.map(user => {
          const holder = String(user._id);
          const positionProtected = protectedUsers.has(holder);
          return { ...user, positionProtected,
            registrationPending: !!structure && !positionProtected && user.isActive && user.isEmailVerified &&
              registrationRoles.includes(user.role),
            companyPositions: (structure?.positions || []).filter(p => p.holder === holder).map(p => ({
              title: p.title, department: p.department, active: inTerm(p),
            })),
            projectAccessOnly: !positionProtected && projectAccounts.has(holder),
          };
        }),
        pagination: {
          page,
          limit,
          total,
          pages,
          hasNext: page < pages,
          hasPrev: page > 1
        },
        filters: {
          search,
          role,
          isActive,
          isEmailVerified,
          sortBy,
          sortOrder
        }
      },
      message: 'Users retrieved successfully'
    });
  } catch (error: any) {
   
    
    if (error.name === 'ZodError') {
      return returnError({
        message: 'Invalid query parameters',
        error: error.errors,
        status: 400,
      });
    }

    return returnError({
      message: 'Failed to fetch users',
      error: error.message,
      status: 500,
    });
  }
}



// POST - Create new user
async function createUserHandler(request: NextRequest) {
  try {
    await connectDB();
    
    const body = await request.json();
    const validatedData = createUserSchema.parse(body);
    const { reason, password, ...userData } = validatedData;
    const actor = (request as any).user;
    if (!canManageStaff(actor) || (!fullAdmin(actor) && userData.role !== "normal")) {
      return returnError({ message: "HR can create User accounts only", status: 403 });
    }
    if (userData.isEmailVerified && actor.role !== "super_admin") {
      return returnError({ message: "Only Super Admin can verify an email during account creation.", status: 403 });
    }
    if (userData.isEmailVerified && !reason) return returnError({ status: 400, message: "Enter a reason for the email override." });
    if (userData.role === "super_admin" || (actor.role !== "super_admin" && userData.role === "admin")) {
      return returnError({ message: "Create a verified account before granting Super Admin access. Only Super Admin can create Admin accounts.", status: 403 });
    }
    // Check if user already exists
    const existingUser = await User.findOne({ email: validatedData.email.toLowerCase() });
    if (existingUser) {
      return returnError({
        message: 'User with this email already exists',
        status: 409,
      });
    }

    // Create user
    const newUser = new User({
      ...userData,
      password,
    });
    await newUser.save();
    let message = "User created with a verified email. No verification email was sent.";
    if (userData.isEmailVerified) {
      // Sign-in also assigns a staff number if allocation is temporarily unavailable.
      await ensurePF(newUser).catch(() => console.error("Staff number allocation deferred until sign-in."));
    } else {
      const code = generateVerificationCode();
      await VerificationCode.create({
        code: codeHash(String(newUser._id), code), userId: newUser._id, type: VerificationCodeType.EmailVerification,
        expiresAt: timeFromNow("d", 1),
      });
      const delivered = await sendVerificationEmail(newUser.email, code).then(() => true, () => false);
      message = delivered ? "User created. Check email for the verification code."
        : "Account created. Request a new code on the verification page.";
    }

    // Log the creation
    const performedBy = String(actor._id);
    const { ip, userAgent } = getClientInfo(request);
    await Logger.logUserCreation(
      newUser._id.toString(),
      performedBy,
      { ...userData, createdBy: performedBy, reason: userData.isEmailVerified ? "Email verified by Super Admin · " + reason : reason, ...(userData.isEmailVerified && { verifiedBy: performedBy }) },
      ip,
      userAgent
    );
    return returnSuccess({ message, status: 201 });
  } catch (error: any) {
    // Log failed creation attempt
    try {

      const performedBy = (request as any).user?.id || (request as any).user?._id;
      const { ip } = getClientInfo(request);
      
      if (performedBy) {
        await Logger.log({
          action: 'create',
          entity: 'User',
          entityId: performedBy, // Using admin's ID since user creation failed
          performedBy,
          metadata: { 
            reason: 'User creation failed', 
            error: error.message,
            
          },
          ip,
          status: 'failed',
          severity: 'medium'
        });
      }
    } catch (logError) {
      console.error('Failed to log error:', logError);
    }

    if (error.name === 'ZodError') {
      return returnError({
        message: 'Invalid input data',
        error: error.errors,
        status: 400,
      });
    }

    if (error.code === 11000) {
      return returnError({
        message: 'User with this email already exists',
        status: 409,
      });
    }

    return returnError({
      message: error.message || 'Failed to create user',
      error: error.message,
      status: 500,
    });
  }
}

// PATCH - Bulk actions (activate/deactivate/delete multiple users)
async function bulkActionHandler(request: NextRequest) {
  try {
    await connectDB();
    
    const body = await request.json();
    const { action, userIds, reason } = bulkActionSchema.parse(body);

    const performedBy = (request as any).user._id;
    const { ip, userAgent } = getClientInfo(request);

    // Get users before action for logging
    const usersBeforeAction:UserType[] = await User.find({ _id: { $in: userIds } }).lean() as any;
    
    if (usersBeforeAction.length === 0) {
      return returnError({
        message: 'No users found with provided IDs',
        status: 404,
      });
    }

    let result;
    let successCount = 0;
    const errors: any[] = [];

    for (const user of usersBeforeAction) {
      if (action !== "activate" && await positionHolder(String(user._id))) {
        errors.push({ id: user._id, message: "This account holds a company position." });
        continue;
      }
      if (user.role === "super_admin" || user.role === "admin") {
        errors.push({ id: user._id, message: "Administrator accounts require individual review" });
        continue;
      }
      try {
        switch (action) {
          case 'activate':
            const activated = await User.updateOne({ _id: user._id, role: user.role, updatedAt: user.updatedAt }, { isActive: true });
            if (!activated.matchedCount) throw new Error("Account changed. Reload and retry.");
            await Logger.log({
              action: 'update',
              entity: 'User',
              entityId: user._id,
              performedBy,
              metadata: {
                old: { isActive: user.isActive },
                new: { isActive: true },
                changes: ['isActive'],
                reason: reason || 'Bulk activation'
              },
              ip,
              userAgent,
              severity: 'medium'
            });
            break;

          case 'deactivate':
            const deactivated = await User.updateOne({ _id: user._id, role: user.role, updatedAt: user.updatedAt }, { isActive: false, $inc: { sessionVersion: 1 } });
            if (!deactivated.matchedCount) throw new Error("Account changed. Reload and retry.");
            await Logger.log({
              action: 'update',
              entity: 'User',
              entityId: user._id,
              performedBy,
              metadata: {
                old: { isActive: user.isActive },
                new: { isActive: false },
                changes: ['isActive'],
                reason: reason || 'Bulk deactivation'
              },
              ip,
              userAgent,
              severity: 'high'
            });
            break;

          case 'delete':
            const deleted = await User.deleteOne({ _id: user._id, role: user.role, updatedAt: user.updatedAt });
            if (!deleted.deletedCount) throw new Error("Account changed. Reload and retry.");
            await Logger.logUserDeletion(
              user._id.toString(),
              performedBy,
              user,
              ip,
              userAgent,
              reason || 'Bulk deletion'
            );
            break;
        }
        successCount++;
      } catch (error:any) {
        errors.push({
          userId: user._id,
          email: user.email,
          error: error.message
        });
      }
    }

    return returnSuccess({
      data: {
        action,
        totalRequested: userIds.length,
        successful: successCount,
        failed: errors.length,
        errors: errors.length > 0 ? errors : undefined
      },
      message: `Bulk ${action} completed. ${successCount} successful, ${errors.length} failed.`,
    });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return returnError({
        message: 'Invalid input data',
        error: error.errors,
        status: 400,
      });
    }

    return returnError({
      message: `Failed to perform bulk action`,
      error: error.message,
      status: 500,
    });
  }
}

// DELETE - Delete single user
async function deleteUserHandler(request: NextRequest) {
  try {
    await connectDB();
    
    const body = await request.json();
    const { userId, reason } = body;
    
    if (typeof userId !== "string" || !/^[a-f0-9]{24}$/i.test(userId)) {
      return returnError({
        message: 'User ID is required',
        status: 400,
      });
    }
    
    // Get user data before deletion for logging
    const userToDelete:UserType = await User.findById(userId).lean() as any;
    if (!userToDelete) {
      return returnError({
        message: 'User not found',
        status: 404,
      });
    }

    // Super Admin accounts require the individual account safeguards.
    if (userToDelete.role === "super_admin" || userToDelete.role === "admin") {
      return returnError({
        message: 'Administrator accounts require individual review',
        status: 403,
      });
    }

    if (await positionHolder(userId)) return returnError({ message: "This account holds a company position.", status: 409 });
    // Delete user
    const deleted = await User.deleteOne({ _id: userId, role: userToDelete.role, updatedAt: userToDelete.updatedAt });
    if (!deleted.deletedCount) return returnError({ status: 409, message: "Account changed. Reload before deleting." });

    // Log the deletion
    const { ip, userAgent } = getClientInfo(request);
    await Logger.logUserDeletion(
      userId,
      (request as any).user._id,
      userToDelete,
      ip,
      userAgent,
      reason
    );

    return returnSuccess({
      data: { 
        deletedUserId: userId,
        deletedUserEmail: userToDelete.email 
      },
      message: 'User deleted successfully',
    });
  } catch (error: any) {
    return returnError({
      message: 'Failed to delete user',
      error: error.message,
      status: 500,
    });
  }
}

// Export handlers with appropriate role restrictions
export const GET = withAuth(getUsersHandler, { roles: ['admin', 'super_admin'] });
export const POST = withAuth(createUserHandler);

export const DELETE = withAuth(deleteUserHandler, { roles: ['super_admin'] }); // Only super_admin can delete
export const PATCH = withAuth(bulkActionHandler, { roles: ['super_admin'] }); // Only super_admin can perform bulk actions
