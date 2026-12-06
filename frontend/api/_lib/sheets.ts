import { google } from "googleapis";

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

export type SheetPrimitive = string | number | boolean | null | undefined;
export type SheetRowObject = Record<string, SheetPrimitive>;
type SheetMatrix = SheetPrimitive[][];

function getCreds() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing GOOGLE_SERVICE_ACCOUNT_JSON env var");
  return JSON.parse(raw);
}

function getSheetIds(forSheet?: string) {
  const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
  if (!spreadsheetId) throw new Error("Missing GOOGLE_SHEETS_ID env var");
  const defaultSheet = process.env.GOOGLE_SHEETS_TAB || "Transactions";
  const sheetName = forSheet || defaultSheet;
  return { spreadsheetId, sheetName };
}

export async function getSheetsClient() {
  const creds = getCreds();
  const auth = new google.auth.JWT(creds.client_email, undefined, creds.private_key, SCOPES);
  const sheets = google.sheets({ version: "v4", auth });
  const ids = getSheetIds();
  return { sheets, ...ids };
}

/** read the header row for a given sheet name */
async function readHeadersFor(
  sheets: ReturnType<typeof google.sheets>["spreadsheets"]["values"],
  spreadsheetId: string,
  sheetName: string,
) {
  const headerRes = await sheets.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  return (headerRes.data.values?.[0] || []).map((h) => String(h).trim());
}

/** core reader: returns array of objects using row 1 as headers */
async function readTableCore(sheetName: string) {
  const { sheets, spreadsheetId } = await getSheetsClient();
  const headers = await readHeadersFor(sheets.spreadsheets.values, spreadsheetId, sheetName);
  const dataRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    // generous range in case you add columns later
    range: `${sheetName}!A2:ZZZ`,
  });
  const rows = dataRes.data.values || [];
  return rows.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => (obj[h] = r[i] ?? ""));
    return obj;
  });
}

/** Existing behavior: reads from the default tab (Transactions) */
export async function readTable() {
  const { sheetName } = getSheetIds();
  return readTableCore(sheetName);
}

/** NEW: read any worksheet by its tab name (e.g., "Categories") */
export async function readTableByName(sheetName: string) {
  return readTableCore(sheetName);
}

async function appendRowInternal(sheetName: string, row: SheetRowObject) {
  const { sheets, spreadsheetId } = await getSheetsClient();
  // Read headers
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  const headers = (headerRes.data.values?.[0] || []).map((h) => String(h ?? "").trim());
  const values = headers.map((h) => row[h] ?? "");
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${sheetName}!A:ZZZ`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [values] },
  });
}

export async function appendRow(row: SheetRowObject) {
  const { sheetName } = getSheetIds();
  return appendRowInternal(sheetName, row);
}

export async function appendRowToSheet(sheetName: string, row: SheetRowObject) {
  return appendRowInternal(sheetName, row);
}

type RowLookupResult = {
  headers: string[];
  rows: SheetMatrix;
  foundIndex: number;
  existing: SheetRowObject | null;
};

async function readRowsForUpdate(sheetName: string, id: string): Promise<RowLookupResult> {
  const { sheets, spreadsheetId } = await getSheetsClient();
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  const headers: string[] = (headerRes.data.values?.[0] || []).map((h) => String(h ?? "").trim());
  // Read all rows to find the row index
  const dataRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A2:ZZZ`,
  });
  const rows = (dataRes.data.values ?? []) as SheetMatrix;
  let foundIndex = -1;
  let existing: SheetRowObject | null = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    // Assume the first column is ID; also map by headers for resilience
    const obj: SheetRowObject = {};
    headers.forEach((h, idx) => {
      obj[h] = (r[idx] ?? "") as SheetPrimitive;
    });
    const curId = String(obj["ID"] ?? obj["id"] ?? "").trim();
    if (curId === id) {
      foundIndex = i; // zero-based from A2
      existing = obj;
      break;
    }
  }
  return { headers, rows, foundIndex, existing };
}

type RowPatch = SheetRowObject | ((existing: SheetRowObject) => SheetRowObject);

async function updateRowByIdInternal(sheetName: string, id: string, patch: RowPatch, extraHeader?: string) {
  const { sheets, spreadsheetId } = await getSheetsClient();
  const { headers, foundIndex, existing } = await readRowsForUpdate(sheetName, id);
  if (foundIndex === -1 || !existing) throw new Error("not_found");
  const changes = typeof patch === "function" ? patch(existing) : patch;
  if (typeof patch === "function" && Object.keys(changes).length === 0) return existing;
  const now = new Date();
  const updated: SheetRowObject = { ...existing, ...changes };
  // Ensure ID preserved and timestamps handled
  updated["ID"] = id;
  updated["Updated At"] = now.toLocaleString();
  // Keep Created At from existing if not provided
  if (!updated["Created At"]) updated["Created At"] = existing["Created At"] || now.toLocaleString();

  // Map to header order for the update
  const addHeader = extraHeader && extraHeader in changes && !headers.includes(extraHeader);
  if (addHeader) headers.push(extraHeader);
  const values = headers.map((h) => updated[h] ?? "");
  const rowNumber = foundIndex + 2; // +2 because header is row 1 and we started at A2
  const range = `${sheetName}!A${rowNumber}`;
  if (addHeader) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: "USER_ENTERED",
        data: [
          { range: `${sheetName}!A1`, values: [headers] },
          { range, values: [values] },
        ],
      },
    });
  } else {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [values] },
    });
  }

  return updated;
}

/** Update a row in the default Transactions sheet by `ID`. */
export async function updateRowById(id: string, patch: Partial<SheetRowObject>) {
  const { sheetName } = getSheetIds();
  return updateRowByIdInternal(sheetName, id, patch);
}

export async function updateRowByIdInSheet(
  sheetName: string,
  id: string,
  patch: RowPatch,
  extraHeader?: string,
) {
  return updateRowByIdInternal(sheetName, id, patch, extraHeader);
}

/** Delete a row from the Transactions sheet by `ID`. */
export async function deleteRowById(id: string) {
  const { sheets, spreadsheetId, sheetName } = await getSheetsClient();

  // Fetch headers to map ID column correctly
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  const headers: string[] = (headerRes.data.values?.[0] || []).map((h) => String(h ?? "").trim());

  // Read all rows and locate the row index for the requested ID
  const dataRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A2:ZZZ`,
  });
  const rows = (dataRes.data.values ?? []) as SheetMatrix;
  let foundIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const obj: SheetRowObject = {};
    headers.forEach((h, idx) => {
      obj[h] = (r[idx] ?? "") as SheetPrimitive;
    });
    const curId = String(obj["ID"] ?? obj["id"] ?? "").trim();
    if (curId === id) {
      foundIndex = i;
      break;
    }
  }
  if (foundIndex === -1) throw new Error("not_found");

  // Lookup sheetId so we can issue a deleteDimension request
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const sheet = meta.data.sheets?.find((s) => s.properties?.title === sheetName);
  const sheetId = sheet?.properties?.sheetId;
  if (sheetId === undefined) throw new Error("sheet_not_found");

  const startIndex = foundIndex + 1; // +1 to skip header row
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: "ROWS",
              startIndex,
              endIndex: startIndex + 1,
            },
          },
        },
      ],
    },
  });
}

/** Delete a row from any sheet by `ID`. */
export async function deleteRowByIdInSheet(sheetName: string, id: string) {
  const { sheets, spreadsheetId } = await getSheetsClient();

  // Fetch headers to map ID column correctly
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  const headers: string[] = (headerRes.data.values?.[0] || []).map((h) => String(h).trim());

  // Read all rows and locate the row index for the requested ID
  const dataRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A2:ZZZ`,
  });
  const rows = (dataRes.data.values ?? []) as SheetMatrix;
  let foundIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const obj: SheetRowObject = {};
    headers.forEach((h, idx) => {
      obj[h] = (r[idx] ?? "") as SheetPrimitive;
    });
    const curId = String(obj["ID"] ?? obj["id"] ?? "").trim();
    if (curId === id) {
      foundIndex = i;
      break;
    }
  }
  if (foundIndex === -1) throw new Error("not_found");

  // Lookup sheetId so we can issue a deleteDimension request
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const sheet = meta.data.sheets?.find((s) => s.properties?.title === sheetName);
  const sheetId = sheet?.properties?.sheetId;
  if (sheetId === undefined) throw new Error("sheet_not_found");

  const startIndex = foundIndex + 1; // +1 to skip header row
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: "ROWS",
              startIndex,
              endIndex: startIndex + 1,
            },
          },
        },
      ],
    },
  });
}

/** Read any sheet into array of objects (header row determines keys). */
export async function readSheetAsObjects(sheetName: string) {
  const { sheets, spreadsheetId } = await getSheetsClient();

  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!1:1`,
  });
  const headers = (headerRes.data.values?.[0] || []).map((h) => String(h ?? "").trim());

  const dataRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A2:Z`,
  });
  const rows = (dataRes.data.values ?? []) as SheetMatrix;
  return rows.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => (obj[h] = String(r[i] ?? "")));
    return obj;
  });
}

/** Budgets helpers (one TOTAL override row per month; notes optional). */
export async function readBudgets() {
  try {
    return await readSheetAsObjects("Budgets");
  } catch {
    // If Budgets tab doesn't exist yet, behave as empty
    return [] as Array<Record<string, string>>;
  }
}

export async function appendBudgetOverride(month: string, amount: number, notes?: string) {
  await appendRowToSheet("Budgets", {
    "Month (YYYY-MM)": month,
    Category: "TOTAL",
    Amount: amount,
    Notes: notes ?? "",
  });
}
