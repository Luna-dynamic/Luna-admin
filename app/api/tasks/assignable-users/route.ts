// app/api/tasks/assignable-users/route.ts
import { canDelegate, taskTargets } from "@/lib/taskAccess";
import { activeAssignments } from "@/lib/access";
import { NextRequest, NextResponse } from 'next/server';
import User from '@/models/User'; // Assuming you have a User model
import { withAuth } from '@/lib/api-middleware';
import { returnError, returnSuccess } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { UNAUTHORIZED, INTERNAL_SERVER_ERROR } from '@/constants/http';

// GET /api/tasks/assignable-users - Get users that can be assigned tasks
const getAssignableUsers = async (request: NextRequest) => {
  try {
    await connectDB();

    const user = (request as any).user;
    if (!user) {
      return returnError({
        message: "Not authorized",
        status: UNAUTHORIZED,
      });
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search');

    if (!canDelegate(user)) return returnError({ status: 403, message: "You cannot assign tasks." });
    if (user.organization) {
      const targets = taskTargets(user);
      const people = await User.find({
        _id: { $in: targets.map(p => p.holder) }, isActive: true, isEmailVerified: true,
      }).select("name email role").lean<import("@/models/User").IUser[]>();
      const holders = new Map(people.map(person => [String(person._id), person]));
      const users = targets.flatMap(p => {
        const person = holders.get(p.holder);
        if (!person) return [];
        const name = person.name + " · " + p.title;
        if (search && !(name + " " + person.email).toLowerCase().includes(search.toLowerCase())) return [];
        return [{ _id: p.id, name, email: person.email, role: person.role, canAssignTo: true }];
      });
      return returnSuccess({ data: { users, totalCount: users.length } });
    }
    let query: any = {
      _id: { $ne: user._id }, // Exclude current user
      role: { $in: ['normal', 'admin', 'super_admin', 'moderator'] },
      isActive: true, // Only active users
      isEmailVerified:true
    };

    // If current user is admin (not super_admin), they can only assign to other admins
    if (user.role === 'admin') {
      query.role = { $in: ['normal', 'admin', 'moderator'] };
    }

    // Add search functionality
    if (search && search.trim().length > 0) {
      query.$or = [
        { name: { $regex: search.trim(), $options: 'i' } },
        { email: { $regex: search.trim(), $options: 'i' } }
      ];
    }

    // Get users with minimal information needed for task assignment
    const assignableUsers = await User.find(query)
      .select('name email role avatar createdAt assignments')
      .sort({ name: 1 })
      .limit(50) // Limit results to prevent performance issues
      .lean<import("@/models/User").IUser[]>();

    // Format response with additional helpful information
    const formattedUsers = assignableUsers.filter(person => !person.assignments?.length || activeAssignments(person).length > 0).map(assignableUser => ({
      _id: assignableUser._id,
      name: assignableUser.name,
      email: assignableUser.email,
      role: assignableUser.role,
      avatar: assignableUser.avatar || null,
      canAssignTo: true, // All returned users can be assigned to
      joinedAt: assignableUser.createdAt
    }));

    return returnSuccess({
      message: 'Assignable users retrieved successfully',
      data: {
        users: formattedUsers,
        totalCount: formattedUsers.length,
        canAssignTo: user.role === 'super_admin' ? ['normal', 'moderator', 'admin', 'super_admin'] : ['normal', 'moderator', 'admin']
      },
      status: 200
    });

  } catch (error: any) {
    return returnError({
      message: error.message || "Could not retrieve assignable users",
      error,
      status: error.status || INTERNAL_SERVER_ERROR
    });
  }
};

export const GET = withAuth(getAssignableUsers);