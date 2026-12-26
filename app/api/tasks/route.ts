// app/api/tasks/route.ts - Updated with HTML content handling
import { NextRequest, NextResponse } from "next/server";
import Task from "@/models/Task";
import User from "@/models/User";
import { activeAssignments, external } from "@/lib/access";
import { withAuth } from "@/lib/api-middleware";
import { returnError, returnSuccess } from "@/lib/response";
import { connectDB } from "@/lib/db";
import {
  BAD_REQUEST,
  FORBIDDEN,
  INTERNAL_SERVER_ERROR,
  UNAUTHORIZED,
} from "@/constants/http";
import mongoose from "mongoose";
import { NOtifyAdminuser, notifyMultipleUsers, stripHtmlTags } from "@/lib/email";
import NotificationService from "@/lib/notificationService";

import { taskList } from "@/lib/taskList";
import { canDelegate, taskTargets } from "@/lib/taskAccess";
import { assignTask } from "@/lib/taskActions";
import { deadline } from "@/lib/projects";
import { z } from "zod";

const positionAssignment = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  category: z.enum(["user_management", "system_config", "content_review", "security_audit",
    "data_analysis", "maintenance", "support", "other"]),
  dueDate: z.union([z.string().date(), z.string().datetime({ offset: true })]).optional(),
  assignedTo: z.object({ _id: z.string().uuid() }),
});

const createTask = async (request: NextRequest) => {
  try {
    await connectDB();

    const user = (request as any).user;
    if (!user) {
      return returnError({
        message: "Not authorized",
        status: UNAUTHORIZED,
      });
    }

    if (!canDelegate(user)) return returnError({ status: 403, message: "You cannot assign tasks." });
    const body = await request.json().catch(() => null);
    if (user.organization) {
      const parsed = positionAssignment.safeParse(body);
      if (!parsed.success || !stripHtmlTags(parsed.data.description).trim()) {
        return returnError({ status: 400, message: "Check the assignee, title, description and deadline." });
      }
      const { assignedTo, dueDate, ...details } = parsed.data;
      const target = taskTargets(user).find(p => p.id === assignedTo._id);
      if (!target) return returnError({ status: 403, message: "Select a position under your supervision." });
      const recipient = await User.findOne({ _id: target.holder, isActive: true, isEmailVerified: true });
      if (!recipient) return returnError({ status: 403, message: "This position is unavailable." });
      const due = dueDate?.includes("T") ? new Date(dueDate) : deadline(dueDate);
      if (due && due < new Date()) return returnError({ status: 400, message: "Choose a future deadline." });
      const task = await assignTask(user, recipient, {
        ...details, positionId: target.id, department: target.department, project: "", dueDate: due,
      });
      return returnSuccess({ data: { task }, status: 201 });
    }
    if (!body) return returnError({ status: 400, message: "Check task details." });
    const {
      title,
      description,
      priority = "medium",
      dueDate,
      assignedTo,
      assignedToUserId, // For backward compatibility
      category,
      attachments = [],
    } = body;

    // Validation
    if (!title || title.trim().length === 0) {
      return returnError({
        message: "Task title is required",
        status: BAD_REQUEST,
      });
    }

    if (!description || description.trim().length === 0) {
      return returnError({
        message: "Task description is required",
        status: BAD_REQUEST,
      });
    }

    // Validate description length (check plain text length for HTML content)
    const plainTextDescription = stripHtmlTags(description);
    if (plainTextDescription.length > 5000) {
      return returnError({
        message: "Task description is too long (max 5000 characters)",
        status: BAD_REQUEST,
      });
    }

    if (plainTextDescription.trim().length === 0) {
      return returnError({
        message: "Task description cannot be empty",
        status: BAD_REQUEST,
      });
    }

    if (!assignedTo && !assignedToUserId) {
      return returnError({
        message: "Assigned user information is required",
        status: BAD_REQUEST,
      });
    }

    if (!category) {
      return returnError({
        message: "Task category is required",
        status: BAD_REQUEST,
      });
    }

    // Handle both old and new assignment formats
    let assignedUser;
    if (assignedTo) {
      assignedUser = assignedTo;
    } else if (assignedToUserId) {
      // For backward compatibility - would need to fetch user data
      return returnError({
        message: "Please provide complete assignedTo user object",
        status: BAD_REQUEST,
      });
    }

    if (!mongoose.isValidObjectId(assignedUser._id)) return returnError({ message: "Select a valid assignee", status: BAD_REQUEST });
    const recipient = await User.findOne({ _id: assignedUser._id, isActive: true, isEmailVerified: true });
    if (!recipient || external(recipient.role)) return returnError({ message: "Choose an active internal staff member", status: FORBIDDEN });
    assignedUser = recipient;
    const {
      _id: assignedToUserId_,
      name: assignedToName,
      email: assignedToEmail,
      role: assignedToRole,
    } = assignedUser;

    if (
      !assignedToUserId_ ||
      !assignedToName ||
      !assignedToEmail ||
      !assignedToRole
    ) {
      return returnError({
        message: "Complete assigned user information is required",
        status: BAD_REQUEST,
      });
    }

    // Check if user can assign tasks to the specified role
    const canAssignTask = (
      assignerRole: string,
      assigneeRole: string
    ): boolean => {
      if (assignerRole === "super_admin") return true;
      if (assignerRole === "admin" && assigneeRole !== "super_admin") return true;
      return false;
    };

    if (!canAssignTask(user.role, assignedToRole)) {
      return returnError({
        message: "You do not have permission to assign tasks to this user role",
        status: FORBIDDEN,
      });
    }

    // Prevent self-assignment
    if (String(assignedToUserId_) === String(user._id)) {
      return returnError({
        message: "Cannot assign task to yourself",
        status: BAD_REQUEST,
      });
    }

    const teams = activeAssignments(recipient);
    if (recipient.assignments?.length && !teams.length) return returnError({ message: "This staff assignment has expired", status: FORBIDDEN });
    // Create task - store HTML content as-is
    const task = new Task({
      title: title.trim(),
      ...(teams.length === 1 ? { department: teams[0].department, project: teams[0].project } : {}),
      description: description.trim(), // Keep HTML content
      assignedBy: {
        userId: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      assignedTo: {
        userId: assignedToUserId_,
        name: assignedToName,
        email: assignedToEmail,
        role: assignedToRole,
      },
      priority,
      dueDate: dueDate ? new Date(dueDate) : undefined,
      category,
      attachments: attachments.filter((att: string) => att.trim().length > 0),
    });

    await task.save();

    // Create notification for task assignment
    try {
      await NotificationService.createTaskAssignedNotification({
        taskId: (task._id as any).toString(),
        title: task.title,
        assignedBy: {
          userId: user._id,
          name: user.name,
          email: user.email
        },
        assignedTo: {
          userId: assignedToUserId_,
          name: assignedToName,
          email: assignedToEmail
        }
      });
    } catch (notificationError) {
      console.error("Failed to create notification:", notificationError);
      // Don't fail task creation if notification fails
    }

    // Send email notification - the email function will handle HTML content processing
    try {
      await NOtifyAdminuser({
        description: description, // Pass original HTML content - email function will process it
        email: assignedToEmail,
        name: user.name,
        title,
        username: assignedToName
      });

      console.log(`Task notification email sent to ${assignedToEmail}`);
    } catch (emailError) {
      console.error("Failed to send email notification:", emailError);
      // Don't fail the task creation if email fails
    }

    return returnSuccess({
      message: "Task created successfully",
      data: { task },
      status: 201,
    });
  } catch (error: any) {
    console.log('Task creation error:', error.message);
    return returnError({
      message: error.message || "Could not create task",
      error,
      status: error.status || INTERNAL_SERVER_ERROR,
    });
  }
};

// Additional endpoint for creating multiple tasks with HTML content support
const createMultipleTasks = async (request: NextRequest) => {
  try {
    await connectDB();

    const user = (request as any).user;
    if (!user) {
      return returnError({
        message: "Not authorized",
        status: UNAUTHORIZED,
      });
    }

    const body = await request.json();
    const {
      title,
      description,
      priority = "medium",
      dueDate,
      category,
      attachments = [],
      assignedToUsers = []
    } = body;

    // Validation (same as single task)
    if (!title || title.trim().length === 0) {
      return returnError({
        message: "Task title is required",
        status: BAD_REQUEST,
      });
    }

    if (!description || description.trim().length === 0) {
      return returnError({
        message: "Task description is required",
        status: BAD_REQUEST,
      });
    }

    // Validate description length
    const plainTextDescription = stripHtmlTags(description);
    if (plainTextDescription.length > 5000) {
      return returnError({
        message: "Task description is too long (max 5000 characters)",
        status: BAD_REQUEST,
      });
    }

    if (!assignedToUsers || assignedToUsers.length === 0) {
      return returnError({
        message: "At least one user must be assigned",
        status: BAD_REQUEST,
      });
    }

    if (!category) {
      return returnError({
        message: "Task category is required",
        status: BAD_REQUEST,
      });
    }

    const createdTasks = [];
    const emailNotifications = [];
    let successful = 0;
    let failed = 0;

    // Create tasks for each assigned user
    for (const assignedUser of assignedToUsers) {
      try {
        const task = new Task({
          title: title.trim(),
          description: description.trim(), // Keep HTML content
          assignedBy: {
            userId: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
          },
          assignedTo: {
            userId: assignedUser._id,
            name: assignedUser.name,
            email: assignedUser.email,
            role: assignedUser.role,
          },
          priority,
          dueDate: dueDate ? new Date(dueDate) : undefined,
          category,
          attachments: attachments.filter((att: string) => att.trim().length > 0),
        });

        await task.save();
        createdTasks.push(task);

        // Create notification for task assignment
        try {
          await NotificationService.createTaskAssignedNotification({
            taskId: (task._id as any).toString(),
            title: task.title,
            assignedBy: {
              userId: user._id,
              name: user.name,
              email: user.email
            },
            assignedTo: {
              userId: assignedUser._id,
              name: assignedUser.name,
              email: assignedUser.email
            }
          });
        } catch (notificationError) {
          console.error(`Failed to create notification for ${assignedUser.name}:`, notificationError);
        }

        // Prepare email notification
        emailNotifications.push({
          email: assignedUser.email,
          username: assignedUser.name,
          title,
          description, // HTML content will be processed by email function
          sender: user.name
        });

        successful++;
      } catch (error) {
        console.error(`Failed to create task for ${assignedUser.name}:`, error);
        failed++;
      }
    }

    // Send email notifications
    if (emailNotifications.length > 0) {
      try {
        const emailResults = await notifyMultipleUsers(emailNotifications);
        console.log(`Email notifications: ${emailResults.successful} successful, ${emailResults.failed} failed`);
      } catch (emailError) {
        console.error("Failed to send email notifications:", emailError);
      }
    }

    return returnSuccess({
      message: `Tasks created successfully. ${successful} successful, ${failed} failed.`,
      data: {
        tasks: createdTasks,
        successful,
        failed,
        total: assignedToUsers.length
      },
      status: 201,
    });

  } catch (error: any) {
    console.log('Multiple task creation error:', error.message);
    return returnError({
      message: error.message || "Could not create tasks",
      error,
      status: error.status || INTERNAL_SERVER_ERROR,
    });
  }
};

export const GET = taskList("all");
export const POST = withAuth(createTask);
