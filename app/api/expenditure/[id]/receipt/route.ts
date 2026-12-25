import { NextRequest, NextResponse } from "next/server";
import { POST as save } from "@/app/api/workspace/receipt/route";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  request.nextUrl.searchParams.set("id", (await params).id);
  return save(request);
}

export function DELETE() {
  return NextResponse.json({ message: "Replace a draft receipt from the workspace." }, { status: 405 });
}
