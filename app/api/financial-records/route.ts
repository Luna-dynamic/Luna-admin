import { projectRecordScope, decisionScope, financialScope, financialProject, actorName } from "@/lib/financialAudit";
// app/api/financial-records/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { privateAttachments } from "@/lib/privateFiles";
import FinancialRecord from '@/models/FinancialRecord';
import { connectDB } from '@/lib/db';
import { IUser } from '@/models/User';
import { withAuth } from '@/lib/api-middleware';

// GET - List all financial records with optional filters
async function getFinancialRecordsHandler(request: NextRequest) {
  try {
    await connectDB();

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');
    const category = searchParams.get('category');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const status = searchParams.get('status')
    const page = Math.max(parseInt(searchParams.get("page") || "1") || 1, 1);
    const limit = Math.min(Math.max(parseInt(searchParams.get("limit") || "50") || 50, 1), 200);

    // Build query
    const actor = (request as any).user as IUser;
    const query: any = { ...financialScope(actor), ...await projectRecordScope(actor) };
    if (searchParams.get("review") === "true") query.$and = [decisionScope(actor, status === "approved")];
    const project = searchParams.get("project");
    if (project) {
      if (!await financialProject(actor, project)) return NextResponse.json({ error: "Project unavailable." }, { status: 403 });
      query.project = project;
    }
    if (type) query.type = type;
    if (category) query.category = category;
    if (status) query.status = status;
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) query.date.$lte = new Date(endDate);
    }

    // Execute query with pagination
    const skip = (page - 1) * limit;
    const [records, total] = await Promise.all([
      FinancialRecord.find(query).populate("submittedBy", "name pfNumber").populate("approvedBy", "name pfNumber")
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      FinancialRecord.countDocuments(query),
    ]);

    return NextResponse.json({
      success: true,
      data: records,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    console.error('Error fetching financial records:', error);
    return NextResponse.json(
      { success: false, error: "Unable to load records." },
      { status: 500 }
    );
  }
}

// POST - Create a new financial record
async function createFinancialRecordHandler(request: NextRequest) {
  try {
    await connectDB();

    const body = await request.json();
    const user = (request as any).user as IUser;
    const userId = user._id;

    if (body.project && (typeof body.project !== "string" || !await financialProject(user, body.project, true))) {
      return NextResponse.json({ error: "Choose an open project you can access." }, { status: 403 });
    }
    const files = privateAttachments(body.attachments, !!body.project);
    if (!files || typeof body.title !== "string" || !body.title.trim() || body.title.length > 200 ||
        !["income", "expenditure"].includes(body.type) || !Number.isFinite(Number(body.amount)) ||
        Number(body.amount) <= 0 || Number(body.amount) > 1e12 || !/^[A-Z]{3}$/.test(body.currency || "USD") ||
        !Number.isFinite(new Date(body.date).getTime()) || typeof body.category !== "string" ||
        typeof body.description !== "string" || body.description.length > 4000) {
      return NextResponse.json({ error: "Check the amount, date, category and attachments." }, { status: 400 });
    }
    // Extract record data
    const recordData = {
      title: body.title,
      description: body.description,
      amount: Number(body.amount),
      currency: body.currency || 'USD',
      category: body.category,
      date: new Date(body.date),
      notes: body.notes || '',
      type: body.type,
      status: body.status === 'draft' ? 'draft' : 'pending',
      ...files,
      // Track creation
      submittedBy: userId,
      positionId: user.organization?.selected,
      creatorName: actorName(user),
      project: body.project || undefined,
      ...(body.status === "draft" ? {} : { dateSubmitted: new Date() }),
    };

    // Create the record
    const record = await FinancialRecord.create(recordData);

    return NextResponse.json(
      {
        success: true,
        data: { ...record.toObject(), privateFiles: undefined },
        message: 'Financial record created successfully',
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error('Error creating financial record:', error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to create financial record"
      },
      { status: 500 }
    );
  }
}

// Export with middleware
export const GET = withAuth(getFinancialRecordsHandler);
export const POST = withAuth(createFinancialRecordHandler);
