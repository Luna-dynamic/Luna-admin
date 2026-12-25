

// @/app/api/logs/route.ts - Improved Logs API
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { returnSuccess, returnError } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { withAuth } from '@/lib/api-middleware';
import Log from '@/models/Log';
import mongoose from 'mongoose';
import User from '@/models/User';
import Subscriber from '@/models/Subscriber';
import Partner from '@/models/Partner';

const entityModels: Record<string, mongoose.Model<any>> = {
  User,
  Subscriber,
  Partner,
};

// Validation schema for query parameters
const getLogsSchema = z.object({
  page: z.string().transform(Number).pipe(z.number().min(1)).optional().default('1'),
  limit: z.string().transform(Number).pipe(z.number().min(1).max(100)).optional().default('20'),
  action: z.string().optional(),
  entity: z.string().optional(),
  performedBy: z.string().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
});

async function getLogsHandler(request: NextRequest) {
  try {
    await connectDB();
    
    const url = new URL(request.url);
    const queryParams = Object.fromEntries(url.searchParams.entries());
    const validatedParams = getLogsSchema.parse(queryParams);
    
    const {
      page,
      limit,
      action,
      entity,
      performedBy,
      severity,
      dateFrom,
      dateTo
    } = validatedParams;

    // Build filter query
    const filter: any = {};
    if (action) filter.action = action;
    if (entity) filter.entity = entity;
    if (performedBy) filter.performedBy = new mongoose.Types.ObjectId(performedBy);
    if (severity) filter.severity = severity;
    
    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
      if (dateTo) filter.createdAt.$lte = new Date(dateTo);
    }

    const skip = (page - 1) * limit;
    
    // Get total count for pagination
    const total = await Log.countDocuments(filter);
    
    // Get logs with populated data
    const logs = await Log.find(filter)
      .select("-metadata.old -metadata.new -metadata.error")
      .populate("performedBy", "name email role _id")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const populatedLogs = logs.map(log => ({ ...log, metadata: { changes: log.metadata?.changes, reason: log.metadata?.reason } }));
    return returnSuccess({
      data: {
        logs: populatedLogs,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
          hasNext: page < Math.ceil(total / limit),
          hasPrev: page > 1
        }
      },
      message: 'Logs retrieved successfully',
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
      message: 'Failed to retrieve logs',
      error: error.message,
      status: 500,
    });
  }
}

export const GET = withAuth(getLogsHandler, { roles: ["admin", "super_admin"] });
