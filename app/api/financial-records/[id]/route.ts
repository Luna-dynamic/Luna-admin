import { projectRecordScope, decisionScope, financialScope, financialProject, actorName } from "@/lib/financialAudit";
import { isAdministrator } from "@/lib/projects";
// app/api/financial-records/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { privateAttachments } from "@/lib/privateFiles";
import FinancialRecord, { IFinancialRecord } from '@/models/FinancialRecord';
import { connectDB } from '@/lib/db';
import { IUser } from '@/models/User';
import { withAuth } from '@/lib/api-middleware';

interface RouteParams {
  params: Promise<{
    id: string;
  }>;
}

// GET - Fetch a single financial record
async function getFinancialRecordHandler(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    await connectDB();
    const id = (await params).id;
    const actor = (request as any).user as IUser;
    const record = await FinancialRecord.findOne({ _id: id, ...financialScope(actor), ...await projectRecordScope(actor) }).populate("submittedBy", "name pfNumber _id").populate("approvedBy", "name pfNumber _id");

    if (!record) {
      return NextResponse.json(
        { success: false, error: 'Financial record not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: record,
    });
  } catch (error: any) {
    console.error('Error fetching financial record:', error);
    return NextResponse.json(
      { success: false, error: "Unable to process this record." },
      { status: 500 }
    );
  }
}

// PUT - Update a financial record
async function updateFinancialRecordHandler(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    await connectDB();
    const id = (await params).id;
    const body = await request.json();
    const user = (request as any).user as IUser;
    const userId = user._id;

    if (["approved", "rejected", "paid"].includes(body.status) && (user.organization ? !user.organization.approvals : !isAdministrator(user.role))) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized - Insufficient permissions' },
        { status: 403 }
      );
    }

    // Fetch existing record
    const decision = ["approved", "rejected", "paid"].includes(body.status) &&
      Object.keys(body).every(k => ["status", "keepExistingAttachments", "paymentReference"].includes(k));
    const existingRecord: IFinancialRecord | null = await FinancialRecord.findOne({
      _id: id, ...await projectRecordScope(user), ...(decision ? decisionScope(user, body.status === "paid") : financialScope(user)),
    });
    if (!existingRecord) {
      return NextResponse.json(
        { success: false, error: 'Financial record not found' },
        { status: 404 }
      );
    }

    if (existingRecord.project && !await financialProject(user, existingRecord.project, true)) {
      return NextResponse.json({ error: "This project is closed or unavailable." }, { status: 403 });
    }
    const owner = String(existingRecord.submittedBy?._id) === String(userId) &&
      (!user.organization || existingRecord.positionId === user.organization.selected);
    if (!decision) {
      const draft = owner && ["draft", "rejected"].includes(existingRecord.status || "");
      const systemEdit = !user.organization && user.role === "super_admin" && existingRecord.status === "pending";
      if ((!draft && !systemEdit) || (body.status && !["draft", "pending"].includes(body.status)) ||
          (systemEdit && body.status && body.status !== "pending") || (body.type && body.type !== existingRecord.type)) {
        return NextResponse.json({ error: "Only the submitter can edit a draft or return a rejected record for review." }, { status: 403 });
      }
    }
    // Track status changes
    const originalStatus = existingRecord.status?.toLowerCase();
    const newStatus = body.status?.toLowerCase();
    const statusChanged = newStatus && originalStatus !== newStatus;

    if (decision && (originalStatus !== (newStatus === "paid" ? "approved" : "pending") ||
        (newStatus === "paid" && (typeof body.paymentReference !== "string" || !body.paymentReference.trim() || body.paymentReference.length > 120)))) {
      return NextResponse.json({ error: "Check the current status and payment reference." }, { status: 409 });
    }
    if (statusChanged && ["approved", "paid"].includes(newStatus) &&
        (String(existingRecord.submittedBy?._id) === String(userId) ||
         (newStatus === "paid" && originalStatus !== "approved") ||
         (newStatus === "approved" && originalStatus !== "pending"))) {
      return NextResponse.json({ error: "A different reviewer must approve a pending expense before payment." }, { status: 403 });
    }
    if (existingRecord.generatorId && !decision) {
      return NextResponse.json({ error: "Edit this document in its generator." }, { status: 403 });
    }
    if (["approved", "paid"].includes(originalStatus || "") && (!decision || newStatus !== "paid")) {
      return NextResponse.json({ error: "Approved or paid records cannot be reopened." }, { status: 403 });
    }
    // Build update data
    const updateData: any = {
      title: body.title ?? existingRecord.title,
      description: body.description ?? existingRecord.description,
      amount: body.amount !== undefined ? Number(body.amount) : existingRecord.amount,
      currency: body.currency ?? existingRecord.currency,
      category: body.category ?? existingRecord.category,
      date: body.date ? new Date(body.date) : existingRecord.date,
      notes: body.notes ?? existingRecord.notes,
      type: body.type ?? existingRecord.type,
      status: body.status ?? existingRecord.status,
    };

    if (!decision && (!Number.isFinite(updateData.amount) || updateData.amount <= 0 || updateData.amount > 1e12 ||
        !/^[A-Z]{3}$/.test(updateData.currency) || typeof updateData.title !== "string" || !updateData.title.trim() ||
        updateData.title.length > 200 || typeof updateData.description !== "string" || updateData.description.length > 4000)) {
      return NextResponse.json({ error: "Check the record details." }, { status: 400 });
    }
    if (statusChanged && (newStatus === "pending" || newStatus === "draft")) {
      if (newStatus === "pending") updateData.dateSubmitted = new Date();
      updateData.$unset = { reviewerName: 1, reviewedAt: 1 };
    }
    if (["approved", "paid"].includes(newStatus || originalStatus || "") &&
        (updateData.amount !== existingRecord.amount || updateData.type !== existingRecord.type ||
         updateData.currency !== existingRecord.currency)) {
      return NextResponse.json({ error: "Review financial changes before approval." }, { status: 403 });
    }

    if (statusChanged && ["approved", "rejected"].includes(newStatus)) {
      updateData.reviewerName = actorName(user);
      updateData.reviewedAt = new Date();
    }
    // Track approval
    if (statusChanged && newStatus === 'approved') {
      updateData.approvedBy = userId;
      updateData.dateApproved = new Date();
    }

    // Track payment
    if (statusChanged && newStatus === 'paid') {
      updateData.datePaid = new Date();
      updateData.paidBy = userId;
      updateData.paymentReference = body.paymentReference?.trim();
      updateData.paidByName = actorName(user);
      // If not already approved, set approval info
      if (originalStatus !== 'approved' && !existingRecord.approvedBy) {
        updateData.approvedBy = userId;
        updateData.dateApproved = new Date();
      }
    }

    if (!decision && body.attachments) {
      if (!Array.isArray(body.attachments)) return NextResponse.json({ error: "Check attachments." }, { status: 400 });
      const previous = existingRecord.attachments || [];
      const files = privateAttachments(body.attachments.filter((file: { url: string }) => !previous.some(p => p.url === file?.url)));
      if (!files || previous.length + files.attachments.length > 5) {
        return NextResponse.json({ error: "Check the files and attachment limit." }, { status: 400 });
      }
      updateData.attachments = [...previous, ...files.attachments];
      if (files.privateFiles.length) updateData.$push = { privateFiles: { $each: files.privateFiles } };
    }

    // Update the record
    const record = await FinancialRecord.findOneAndUpdate(
      { _id: id, status: existingRecord.status, updatedAt: existingRecord.updatedAt },
      updateData,
      { new: true, runValidators: true }
    );

    if (!record) return NextResponse.json({ error: "Record changed. Reload before saving." }, { status: 409 });
    return NextResponse.json({
      success: true,
      data: record,
      message: 'Financial record updated successfully',
    });
  } catch (error: any) {
    console.error('Error updating financial record:', error);
    return NextResponse.json(
      { success: false, error: "Unable to process this record." },
      { status: 500 }
    );
  }
}

// DELETE - Delete a financial record
async function deleteFinancialRecordHandler(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    await connectDB();
    const id = (await params).id;
    const user = (request as any).user as IUser;

    // Check authorization - only super_admin can delete
    if (!user.organization && user.role !== "super_admin") {
      return NextResponse.json(
        { success: false, error: 'Unauthorized - Only super admins can delete records' },
        { status: 403 }
      );
    }

    const record = await FinancialRecord.findOne({ _id: id, ...financialScope(user, !!user.organization), ...await projectRecordScope(user) });

    if (!record) {
      return NextResponse.json(
        { success: false, error: 'Financial record not found' },
        { status: 404 }
      );
    }

    if (record.project && !await financialProject(user, record.project, true)) return NextResponse.json({ error: "Project unavailable." }, { status: 403 });
    if (record.status !== "draft" || record.generatorId) return NextResponse.json({ error: "Only drafts can be deleted." }, { status: 409 });
    const removed = await FinancialRecord.deleteOne({ _id: id, status: "draft", updatedAt: record.updatedAt });
    if (!removed.deletedCount) return NextResponse.json({ error: "Record changed. Reload first." }, { status: 409 });

    return NextResponse.json({
      success: true,
      message: 'Financial record deleted successfully',
    });
  } catch (error: any) {
    console.error('Error deleting financial record:', error);
    return NextResponse.json(
      { success: false, error: "Unable to process this record." },
      { status: 500 }
    );
  }
}

// Export with middleware
export const GET = withAuth(getFinancialRecordHandler);
export const PUT = withAuth(updateFinancialRecordHandler);
export const DELETE = withAuth(deleteFinancialRecordHandler);
