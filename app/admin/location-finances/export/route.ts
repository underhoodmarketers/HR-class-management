import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { getLocationLedgers, studioYear } from "@/lib/financeLedger";
import { toCsv } from "@/lib/csv";
import { formatDay } from "@/lib/utils";

const COLUMNS = ["Studio", "Date", "Type", "Description", "Amount", "Counted"];

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const ledgers = await getLocationLedgers();
  // ?year=2027 exports one year; without it, everything.
  const year = Number(req.nextUrl.searchParams.get("year")) || null;

  const rows = ledgers.flatMap((l) =>
    l.ledger.filter((row) => !year || studioYear(row.date) === year).map((row) => ({
      Studio: l.location.name,
      Date: formatDay(row.date),
      Type: row.type,
      Description: row.description,
      Amount: (row.amountCents / 100).toFixed(2),
      Counted: row.carryOver ? "No — carried in from the previous year" : "Yes",
    }))
  );

  const csv = toCsv(rows, COLUMNS);
  const dateStamp = new Date().toISOString().slice(0, 10);

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="finances-${year ?? "all"}-${dateStamp}.csv"`,
    },
  });
}
