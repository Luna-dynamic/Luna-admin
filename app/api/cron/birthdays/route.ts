import { NextRequest, NextResponse } from "next/server";
import { sendBirthdays } from "@/lib/birthdays";

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET) {
    return new NextResponse(null, { status: 401 });
  }
  return NextResponse.json(await sendBirthdays());
}
