// app/api/tasks/[id]/comments/route.ts - Updated with notification integration
import { NextRequest, NextResponse } from 'next/server';
import Task from '@/models/Task';
import { taskAccess, taskScope } from "@/lib/taskAccess";
import { withAuth } from '@/lib/api-middleware';
import { returnError, returnSuccess } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { UNAUTHORIZED, NOT_FOUND, FORBIDDEN, BAD_REQUEST, INTERNAL_SERVER_ERROR } from '@/constants/http';
import mongoose from 'mongoose';
import NotificationService from '@/lib/notificationService';

// GET /api/tasks/[id]/comments - Get all comments for a task
const getTaskComments = async (request: NextRequest, { params }: { params: { id: string } }) => {
  try {
    await connectDB();

    const user = (request as any).user;
    if (!user) {
      return returnError({
        message: "Not authorized",
        status: UNAUTHORIZED,
      });
    }

    const { id } = await params;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return returnError({
        message: "Invalid task ID",
        status: BAD_REQUEST
      });
    }

    if (!taskAccess(user)) return returnError({ status: 403, message: "Access denied" });
    const task = await Task.findOne({ _id: id, ...taskScope(user) }).select('comments assignedTo assignedBy').lean();
    if (!task) {
      return returnError({
        message: "Task not found",
        status: NOT_FOUND
      });
    }

    // Get comments with pagination
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');

    // Sort comments by creation date (newest first)
    const sortedComments = [...task.comments].sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    // Apply pagination
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;
    const paginatedComments = sortedComments.slice(startIndex, endIndex);

    const totalComments = task.comments.length;
    const totalPages = Math.ceil(totalComments / limit);

    return returnSuccess({
      message: 'Comments retrieved successfully',
      data: {
        comments: paginatedComments,
        pagination: {
          currentPage: page,
          totalPages,
          totalComments,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1
        }
      },
      status: 200
    });

  } catch (error: any) {
    return returnError({
      message: error.message || "Could not retrieve comments",
      error,
      status: error.status || INTERNAL_SERVER_ERROR
    });
  }
};

// POST /api/tasks/[id]/comments - Add comment to task with notification support
const addCommentsToTask = async (request: NextRequest, { params }: { params: { id: string } }) => {
  try {
    await connectDB();

    const user = (request as any).user;
    if (!user) {
      return returnError({
        message: "Not authorized",
        status: UNAUTHORIZED,
      });
    }

    const { id } = await params;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return returnError({
        message: "Invalid task ID",
        status: BAD_REQUEST
      });
    }

    const { message } = await request.json();

    if (typeof message !== "string" || !message.trim() || message.length > 1000) {
      return returnError({
        message: 'Comment message is required',
        status: BAD_REQUEST
      });
    }

    if (!taskAccess(user)) return returnError({ status: 403, message: "Access denied" });
    const task = await Task.findOne({ _id: id, ...taskScope(user) });
    if (!task) {
      return returnError({
        message: "Task not found",
        status: NOT_FOUND
      });
    }

    if (user.organization) {
      const comment = { userId: user._id, userName: user.name, message: message.trim(), createdAt: new Date() };
      const result = await Task.updateOne({ _id: id, ...taskScope(user) }, { $push: { comments: comment } });
      if (!result.modifiedCount) return returnError({ status: 403, message: "Access denied" });
      return returnSuccess({ data: comment, status: 201 });
    }

    // Get existing commenters before adding the new comment
    const existingCommenters = NotificationService.getUniqueCommenters(task.comments);

    // Add comment using the instance method
    await task.addComment(user._id, user.name, message.trim());

    // Create notifications for comment
    try {
      await NotificationService.createTaskCommentNotifications(
        {
          taskId: (task._id as any).toString(),
          title: task.title,
          assignedBy: {
            userId: task.assignedBy.userId.toString(),
            name: task.assignedBy.name,
            email: task.assignedBy.email
          },
          assignedTo: {
            userId: task.assignedTo.userId.toString(),
            name: task.assignedTo.name,
            email: task.assignedTo.email
          }
        },
        {
          userId: user._id,
          name: user.name,
          email: user.email
        },
        message.trim(),
        existingCommenters
      );
    } catch (notificationError) {
      console.error("Failed to create comment notifications:", notificationError);
      // Don't fail the comment creation if notification fails
    }

    return returnSuccess({
      message: 'Comment added successfully',
      data: task.toObject().comments[task.comments.length - 1],
      status: 201
    });

  } catch (error: any) {
    console.error(error)
    return returnError({
      message: error.message || "Could not add comment to task",
      error,
      status: error.status || INTERNAL_SERVER_ERROR
    });
  }
};

export const GET = withAuth(getTaskComments);
export const POST = withAuth(addCommentsToTask);
